import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import type { Session } from "next-auth";
import { authOptions } from "@/lib/auth";
import { fetchEmailsSince } from "@/lib/gmail";
import { classifyEmailsBatch } from "@/lib/gemini";
import { supabaseAdmin } from "@/lib/supabase";
import type { SyncRange } from "@/lib/types";

export async function POST(req: NextRequest) {
  const syncId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const session = (await getServerSession(authOptions)) as Session | null;

  if (!session?.user?.email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsedBody = (await req.json().catch(() => ({}))) as {
    range?: SyncRange;
    maxEmails?: number;
  };
  const range = parsedBody.range || "week";
  const userEmail = session.user.email;
  const defaultMax = Number.parseInt(process.env.MAX_EMAILS_PER_SYNC || "30", 10);
  const maxEmails = Math.max(1, Math.min(200, parsedBody.maxEmails ?? defaultMax));

  console.info("[SYNC] Started", { syncId, userEmail, range, maxEmails });

  try {
    const rawEmails = await fetchEmailsSince(userEmail, range);
    console.info("[SYNC] Raw emails fetched", { syncId, count: rawEmails.length });

    const uniqueEmails = Array.from(
      new Map(rawEmails.map((email) => [email.gmail_id, email])).values()
    );
    const duplicatesDropped = rawEmails.length - uniqueEmails.length;
    if (duplicatesDropped > 0) {
      console.info("[SYNC] Duplicate Gmail IDs removed", { syncId, duplicatesDropped });
    }

    if (uniqueEmails.length === 0) {
      console.info("[SYNC] No raw emails", { syncId });
      return NextResponse.json({ synced: 0, message: "No new emails found" });
    }

    const { data: user, error: userError } = await supabaseAdmin
      .from("users")
      .select("id")
      .eq("email", userEmail)
      .single();

    if (userError) {
      throw new Error(`Failed to load user row: ${userError.message}`);
    }

    if (!user) {
      throw new Error("User not found in database");
    }

    const { data: existing, error: existingError } = await supabaseAdmin
      .from("email_records")
      .select("gmail_id")
      .eq("user_id", user.id)
      .in("gmail_id", uniqueEmails.map((email) => email.gmail_id));

    if (existingError) {
      throw new Error(`Failed to check existing records: ${existingError.message}`);
    }

    const existingIds = new Set((existing || []).map((item) => item.gmail_id));
    const newEmails = uniqueEmails.filter((email) => !existingIds.has(email.gmail_id));
    const emailsToAnalyze = newEmails.slice(0, maxEmails);
    const capped = newEmails.length > emailsToAnalyze.length;

    console.info("[SYNC] Candidate emails", {
      syncId,
      raw: rawEmails.length,
      unique: uniqueEmails.length,
      existing: existingIds.size,
      new: newEmails.length,
      analyzingNow: emailsToAnalyze.length,
      capped,
    });

    if (emailsToAnalyze.length === 0) {
      console.info("[SYNC] Nothing new to analyze", { syncId });
      return NextResponse.json({ synced: 0, message: "All emails already processed" });
    }

    const classifications = await classifyEmailsBatch(emailsToAnalyze, (done, total) => {
      console.info("[SYNC] Classification progress", { syncId, done, total });
    });

    const categoryCounts = new Map<string, number>();
    for (const cls of classifications.values()) {
      categoryCounts.set(cls.category, (categoryCounts.get(cls.category) || 0) + 1);
    }
    console.info("[SYNC] Classification summary", {
      syncId,
      categories: Object.fromEntries(categoryCounts),
    });

    const records = emailsToAnalyze
      .map((email) => {
        const cls = classifications.get(email.gmail_id);
        if (!cls || cls.category === "OTHER") {
          return null;
        }

        return {
          user_id: user.id,
          gmail_id: email.gmail_id,
          category: cls.category,
          subject: email.subject,
          sender_email: email.sender,
          sender_name: email.senderName,
          recipient_email: email.recipient,
          company_name: cls.company_name,
          position_title: cls.position_title,
          email_date: email.date.toISOString(),
          snippet: email.snippet,
          gemini_confidence: cls.confidence,
          raw_classification: cls,
        };
      })
      .filter((record): record is NonNullable<typeof record> => record !== null);

    console.info("[SYNC] Records prepared for insert", {
      syncId,
      insertable: records.length,
      skippedOther: emailsToAnalyze.length - records.length,
    });

    if (records.length > 0) {
      const { error: upsertError } = await supabaseAdmin.from("email_records").upsert(records, {
        onConflict: "user_id,gmail_id",
      });

      if (upsertError) {
        throw new Error(`Failed to upsert email records: ${upsertError.message}`);
      }
    }

    const { error: updateSyncError } = await supabaseAdmin
      .from("users")
      .update({ last_sync_at: new Date().toISOString() })
      .eq("email", userEmail);

    if (updateSyncError) {
      throw new Error(`Failed to update last_sync_at: ${updateSyncError.message}`);
    }

    const messageBase = `Synced ${records.length} job-related emails (${emailsToAnalyze.length} analyzed)`;
    const message = capped
      ? `${messageBase}. More emails are pending; click sync again to continue.`
      : messageBase;

    console.info("[SYNC] Completed", {
      syncId,
      synced: records.length,
      analyzed: emailsToAnalyze.length,
      capped,
    });

    return NextResponse.json({
      synced: records.length,
      rawFetched: rawEmails.length,
      uniqueFetched: uniqueEmails.length,
      processed: emailsToAnalyze.length,
      skipped: emailsToAnalyze.length - records.length,
      pending: Math.max(0, newEmails.length - emailsToAnalyze.length),
      capped,
      message,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error("[SYNC] Failed", { syncId, message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

