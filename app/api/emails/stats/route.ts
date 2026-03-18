import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import type { Session } from "next-auth";
import { subDays, subMonths, subYears, format, eachDayOfInterval } from "date-fns";
import { authOptions } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase";
import type { DashboardStats, StatsRange } from "@/lib/types";

function getStartDate(range: StatsRange): Date {
  const now = new Date();
  switch (range) {
    case "week":
      return subDays(now, 7);
    case "month":
      return subDays(now, 30);
    case "3months":
      return subMonths(now, 3);
    case "year":
      return subYears(now, 1);
    default:
      return subDays(now, 30);
  }
}

export async function GET(req: NextRequest) {
  const session = (await getServerSession(authOptions)) as Session | null;

  if (!session?.user?.email) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const range = (searchParams.get("range") || "month") as StatsRange;
  const startDate = getStartDate(range);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const { data: user } = await supabaseAdmin
    .from("users")
    .select("id, last_sync_at")
    .eq("email", session.user.email)
    .single();

  if (!user) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const { data: emails } = await supabaseAdmin
    .from("email_records")
    .select("*")
    .eq("user_id", user.id)
    .gte("email_date", startDate.toISOString())
    .order("email_date", { ascending: true });

  const records = emails || [];
  const count = (category: string) =>
    records.filter((record) => record.category === category).length;

  const coldSent = count("COLD_OUTREACH_SENT");
  const coldReplies = count("COLD_OUTREACH_REPLY");
  const todayRecords = records.filter((record) => new Date(record.email_date) >= today);

  const days = eachDayOfInterval({ start: startDate, end: new Date() });
  const chartData = days.map((day) => {
    const dayStr = format(day, "yyyy-MM-dd");
    const dayRecords = records.filter(
      (record) => format(new Date(record.email_date), "yyyy-MM-dd") === dayStr
    );

    return {
      date: format(day, range === "week" ? "EEE" : "MMM d"),
      applications: dayRecords.filter((record) => record.category === "JOB_APPLICATION_SENT")
        .length,
      rejections: dayRecords.filter((record) => record.category === "REJECTION").length,
      interviews: dayRecords.filter((record) => record.category === "INTERVIEW_INVITE")
        .length,
      cold_sent: dayRecords.filter((record) => record.category === "COLD_OUTREACH_SENT")
        .length,
    };
  });

  const finalChartData =
    range === "year" ? chartData.filter((_, index) => index % 7 === 0) : chartData;

  const stats: DashboardStats = {
    totalApplications: count("JOB_APPLICATION_SENT"),
    totalRejections: count("REJECTION"),
    totalInterviewInvites: count("INTERVIEW_INVITE"),
    totalColdOutreachSent: coldSent,
    totalColdOutreachReplies: coldReplies,
    totalRecruiterInbounds: count("RECRUITER_INBOUND"),
    totalOfferLetters: count("OFFER_LETTER"),
    coldOutreachReplyRate: coldSent > 0 ? Math.round((coldReplies / coldSent) * 100) : 0,
    chartData: finalChartData,
    recentActivity: records.slice(-10).reverse(),
    todayStats: {
      applicationsToday: todayRecords.filter(
        (record) => record.category === "JOB_APPLICATION_SENT"
      ).length,
      rejectionsToday: todayRecords.filter((record) => record.category === "REJECTION").length,
      interviewsToday: todayRecords.filter(
        (record) => record.category === "INTERVIEW_INVITE"
      ).length,
      coldEmailsToday: todayRecords.filter(
        (record) => record.category === "COLD_OUTREACH_SENT"
      ).length,
    },
    lastSyncAt: user.last_sync_at,
  };

  return NextResponse.json(stats);
}
