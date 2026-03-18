import { google } from "googleapis";
import { supabaseAdmin } from "@/lib/supabase";
import type { SyncRange } from "@/lib/types";

function getSyncAfterDate(range: SyncRange): Date {
  const now = new Date();
  switch (range) {
    case "today":
      return new Date(now.setHours(0, 0, 0, 0));
    case "week":
      return new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    case "month":
      return new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    case "3months":
      return new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    case "6months":
      return new Date(Date.now() - 180 * 24 * 60 * 60 * 1000);
    case "year":
      return new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
    case "all":
      return new Date("2020-01-01T00:00:00Z");
    default:
      return new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  }
}

function decodeBase64Url(input: string): string {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalized, "base64").toString("utf-8");
}

export interface RawEmail {
  gmail_id: string;
  subject: string;
  sender: string;
  senderName: string;
  recipient: string;
  date: Date;
  snippet: string;
  body: string;
}

export async function getGmailClient(userEmail: string) {
  const { data: user, error } = await supabaseAdmin
    .from("users")
    .select("google_access_token, google_refresh_token, token_expires_at")
    .eq("email", userEmail)
    .single();

  if (error) {
    console.error("[GMAIL] Failed to fetch user tokens", {
      email: userEmail,
      code: error.code,
      message: error.message,
    });
    throw new Error(`Failed to load user tokens: ${error.message}`);
  }

  if (!user) {
    throw new Error("User not found");
  }

  if (!user.google_access_token || !user.google_refresh_token) {
    throw new Error("Google tokens are missing. Please sign out and sign in again.");
  }

  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET
  );

  oauth2Client.setCredentials({
    access_token: user.google_access_token,
    refresh_token: user.google_refresh_token,
    expiry_date: user.token_expires_at
      ? new Date(user.token_expires_at).getTime()
      : undefined,
  });

  oauth2Client.on("tokens", async (tokens) => {
    if (tokens.access_token) {
      const { error: tokenUpdateError } = await supabaseAdmin
        .from("users")
        .update({
          google_access_token: tokens.access_token,
          token_expires_at: tokens.expiry_date
            ? new Date(tokens.expiry_date).toISOString()
            : null,
        })
        .eq("email", userEmail);

      if (tokenUpdateError) {
        console.error("[GMAIL] Failed to persist refreshed token", {
          email: userEmail,
          message: tokenUpdateError.message,
        });
      } else {
        console.info("[GMAIL] Refreshed token persisted", { email: userEmail });
      }
    }
  });

  return google.gmail({ version: "v1", auth: oauth2Client });
}

export async function fetchEmailsSince(
  userEmail: string,
  range: SyncRange
): Promise<RawEmail[]> {
  console.info("[GMAIL] Fetch start", { userEmail, range });
  const gmail = await getGmailClient(userEmail);
  const afterDate = getSyncAfterDate(range);
  const query = `after:${Math.floor(afterDate.getTime() / 1000)} (subject:(application OR "job application" OR interview OR "your application" OR "we regret" OR "unfortunately" OR "moving forward" OR "next steps" OR offer OR "thank you for applying" OR "cold email" OR opportunity OR "open position") OR from:(careers OR jobs OR recruiting OR hr OR hiring OR talent OR noreply))`;

  const listRes = await gmail.users.messages.list({
    userId: "me",
    q: query,
    maxResults: 500,
  });

  const messages = listRes.data.messages || [];
  console.info("[GMAIL] Message IDs matched query", { count: messages.length, range });
  const emails: RawEmail[] = [];

  const batchSize = 10;
  for (let i = 0; i < messages.length; i += batchSize) {
    const batch = messages.slice(i, i + batchSize);
    const batchResults = await Promise.all(
      batch.map((msg) =>
        gmail.users.messages.get({
          userId: "me",
          id: msg.id || "",
          format: "full",
        })
      )
    );

    for (const res of batchResults) {
      const msg = res.data;
      const headers = msg.payload?.headers || [];
      const getHeader = (name: string) =>
        headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())
          ?.value || "";

      const fromHeader = getHeader("From");
      const senderMatch = fromHeader.match(/^(.*?)\s*<(.+?)>$/) || [];

      const extractText = (part: unknown): string => {
        const typedPart = part as {
          mimeType?: string;
          body?: { data?: string };
          parts?: unknown[];
        };

        if (typedPart.mimeType === "text/plain" && typedPart.body?.data) {
          return decodeBase64Url(typedPart.body.data);
        }

        if (typedPart.parts?.length) {
          return typedPart.parts.map(extractText).join(" ");
        }

        return "";
      };

      const body = extractText(msg.payload).slice(0, 2000);

      emails.push({
        gmail_id: msg.id || "",
        subject: getHeader("Subject"),
        sender: senderMatch[2] || fromHeader,
        senderName: senderMatch[1]?.replace(/\"/g, "").trim() || "",
        recipient: getHeader("To"),
        date: new Date(Number(msg.internalDate || "0")),
        snippet: msg.snippet || "",
        body,
      });
    }

    const fetched = Math.min(i + batchSize, messages.length);
    console.info("[GMAIL] Message details fetched", {
      fetched,
      total: messages.length,
    });

    if (i + batchSize < messages.length) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  const filtered = emails.filter((email) => email.gmail_id);
  console.info("[GMAIL] Fetch complete", {
    totalWithPayload: emails.length,
    usable: filtered.length,
  });
  return filtered;
}
