"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Briefcase,
  Calendar,
  LogOut,
  Mail,
  RefreshCw,
  Star,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import type { DashboardStats, StatsRange, SyncRange } from "@/lib/types";

const CATEGORY_LABELS: Record<string, string> = {
  JOB_APPLICATION_SENT: "Applications",
  REJECTION: "Rejections",
  INTERVIEW_INVITE: "Interviews",
  COLD_OUTREACH_SENT: "Cold Sent",
  COLD_OUTREACH_REPLY: "Cold Replies",
  RECRUITER_INBOUND: "Recruiter Msgs",
  OFFER_LETTER: "Offers",
};

const CATEGORY_COLORS: Record<string, string> = {
  JOB_APPLICATION_SENT: "#10b981",
  REJECTION: "#ef4444",
  INTERVIEW_INVITE: "#3b82f6",
  COLD_OUTREACH_SENT: "#f59e0b",
  COLD_OUTREACH_REPLY: "#8b5cf6",
  RECRUITER_INBOUND: "#06b6d4",
  OFFER_LETTER: "#ec4899",
};

const STAT_VALUE_STYLES: Record<string, string> = {
  Applications: "text-emerald-400",
  Rejections: "text-red-400",
  Interviews: "text-blue-400",
  "Cold Sent": "text-amber-400",
  "Cold Replies": "text-violet-400",
  "Recruiter Msgs": "text-cyan-400",
  Offers: "text-pink-400",
  "Reply Rate": "text-indigo-400",
};

export default function DashboardPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [range, setRange] = useState<StatsRange>("month");
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState("");

  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/");
    }
  }, [router, status]);

  const fetchStats = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/emails/stats?range=${range}`);
      if (!response.ok) {
        throw new Error(`Stats fetch failed: ${response.status}`);
      }
      const payload = (await response.json()) as DashboardStats;
      setStats(payload);
      console.info("[DASHBOARD] Stats refreshed", {
        range,
        applications: payload.totalApplications,
        interviews: payload.totalInterviewInvites,
      });
    } catch (error) {
      console.error("[DASHBOARD] Failed to load stats", error);
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    if (session) {
      void fetchStats();
    }
  }, [session, fetchStats]);

  async function handleSync(syncRange: SyncRange) {
    const maxEmailsByRange: Record<SyncRange, number> = {
      today: 50,
      week: 100,
      month: 150,
      "3months": 200,
      "6months": 200,
      year: 200,
      all: 200,
    };
    const maxEmails = maxEmailsByRange[syncRange];

    setSyncing(true);
    setSyncMessage(
      `Syncing ${syncRange}... analyzing up to ${maxEmails} emails in this run.`
    );
    const controller = new AbortController();
    const timeoutMs = 900000;
    const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

    try {
      console.info("[DASHBOARD] Sync triggered", { syncRange, maxEmails, timeoutMs });
      const response = await fetch("/api/emails/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ range: syncRange, maxEmails }),
        signal: controller.signal,
      });
      const payload = (await response.json()) as {
        message?: string;
        error?: string;
        synced?: number;
        processed?: number;
        pending?: number;
      };

      if (!response.ok) {
        throw new Error(payload.error || `Sync failed with status ${response.status}`);
      }

      console.info("[DASHBOARD] Sync response", payload);
      setSyncMessage(payload.message || "Sync completed");
      await fetchStats();
    } catch (error) {
      const message =
        error instanceof Error && error.name === "AbortError"
          ? "Sync timed out after 15 minutes. Try a smaller range or rerun sync to continue pending emails."
          : error instanceof Error
            ? `Sync failed: ${error.message}`
            : "Sync failed. Please try again.";

      console.error("[DASHBOARD] Sync failed", error);
      setSyncMessage(message);
    } finally {
      window.clearTimeout(timeoutId);
      setSyncing(false);
    }
  }

  if (loading || !stats) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-400 flex items-center justify-center">
        Loading your dashboard...
      </div>
    );
  }

  const statCards = [
    { label: "Applications", value: stats.totalApplications, icon: Briefcase },
    { label: "Rejections", value: stats.totalRejections, icon: X },
    { label: "Interviews", value: stats.totalInterviewInvites, icon: Calendar },
    { label: "Cold Sent", value: stats.totalColdOutreachSent, icon: Mail },
    { label: "Cold Replies", value: stats.totalColdOutreachReplies, icon: TrendingUp },
    { label: "Recruiter Msgs", value: stats.totalRecruiterInbounds, icon: Users },
    { label: "Offers", value: stats.totalOfferLetters, icon: Star },
    { label: "Reply Rate", value: `${stats.coldOutreachReplyRate}%`, icon: TrendingUp },
  ];

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <header className="border-b border-zinc-800 px-6 py-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 flex-wrap">
          <Briefcase className="h-6 w-6 text-emerald-400" />
          <span className="font-semibold text-lg">JobTracker</span>
          {stats.lastSyncAt && (
            <span className="text-xs text-zinc-500">
              Last sync {formatDistanceToNow(new Date(stats.lastSyncAt), { addSuffix: true })}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          <span className="text-sm text-zinc-400 hidden sm:inline">{session?.user?.email}</span>
          <button
            onClick={() => signOut()}
            className="p-2 text-zinc-500 hover:text-zinc-100 transition-colors"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-6 py-8 space-y-8">
        <section className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5">
          <h2 className="text-sm font-medium text-zinc-400 mb-4">Today&apos;s Activity</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              {
                label: "Applications",
                value: stats.todayStats.applicationsToday,
                color: "text-emerald-400",
              },
              { label: "Rejections", value: stats.todayStats.rejectionsToday, color: "text-red-400" },
              { label: "Interviews", value: stats.todayStats.interviewsToday, color: "text-blue-400" },
              { label: "Cold Emails", value: stats.todayStats.coldEmailsToday, color: "text-amber-400" },
            ].map((item) => (
              <div key={item.label} className="text-center">
                <div className={`text-3xl font-bold ${item.color}`}>{item.value}</div>
                <div className="text-xs text-zinc-500 mt-1">{item.label}</div>
              </div>
            ))}
          </div>
        </section>

        <section className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex gap-2 flex-wrap">
            {(["week", "month", "3months", "year"] as StatsRange[]).map((item) => (
              <button
                key={item}
                onClick={() => setRange(item)}
                className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                  range === item
                    ? "bg-emerald-500 text-zinc-950"
                    : "bg-zinc-800 text-zinc-400 hover:text-zinc-100"
                }`}
              >
                {item === "3months" ? "3 Months" : item.charAt(0).toUpperCase() + item.slice(1)}
              </button>
            ))}
          </div>

          <div className="flex gap-2 flex-wrap">
            {(["today", "week", "month", "3months", "6months"] as SyncRange[]).map((item) => (
              <button
                key={item}
                onClick={() => handleSync(item)}
                disabled={syncing}
                className="inline-flex items-center gap-2 px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-sm rounded-lg transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
                Sync {item === "3months" ? "3 Months" : item === "6months" ? "6 Months" : item.charAt(0).toUpperCase() + item.slice(1)}
              </button>
            ))}
          </div>
        </section>

        {syncMessage && (
          <div className="text-sm text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-4 py-2">
            {syncMessage}
          </div>
        )}

        <section className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {statCards.map((card) => (
            <div key={card.label} className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 space-y-2">
              <div className="text-xs text-zinc-500 font-medium">{card.label}</div>
              <div className={`text-3xl font-bold ${STAT_VALUE_STYLES[card.label]}`}>{card.value}</div>
            </div>
          ))}
        </section>

        <section className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6">
          <h2 className="text-sm font-medium text-zinc-400 mb-6">Activity Over Time</h2>
          <ResponsiveContainer width="100%" height={280}>
            <AreaChart data={stats.chartData}>
              <defs>
                <linearGradient id="gApps" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="gRej" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#ef4444" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#ef4444" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
              <XAxis dataKey="date" stroke="#52525b" tick={{ fontSize: 12 }} />
              <YAxis stroke="#52525b" tick={{ fontSize: 12 }} />
              <Tooltip
                contentStyle={{
                  background: "#18181b",
                  border: "1px solid #27272a",
                  borderRadius: "8px",
                }}
                labelStyle={{ color: "#a1a1aa" }}
              />
              <Area type="monotone" dataKey="applications" stroke="#10b981" fill="url(#gApps)" />
              <Area type="monotone" dataKey="rejections" stroke="#ef4444" fill="url(#gRej)" />
              <Area type="monotone" dataKey="interviews" stroke="#3b82f6" fill="transparent" />
              <Area type="monotone" dataKey="cold_sent" stroke="#f59e0b" fill="transparent" />
            </AreaChart>
          </ResponsiveContainer>
        </section>

        <section className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6">
          <h2 className="text-sm font-medium text-zinc-400 mb-4">Recent Activity</h2>
          <div className="space-y-3">
            {stats.recentActivity.map((email) => (
              <div key={email.id} className="flex items-start gap-4 py-3 border-b border-zinc-800 last:border-0">
                <div
                  className="w-2 h-2 rounded-full mt-2 shrink-0"
                  style={{ backgroundColor: CATEGORY_COLORS[email.category] || "#71717a" }}
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300">
                      {CATEGORY_LABELS[email.category]}
                    </span>
                    {email.company_name && (
                      <span className="text-sm font-medium text-zinc-100">{email.company_name}</span>
                    )}
                    {email.position_title && (
                      <span className="text-sm text-zinc-400">{email.position_title}</span>
                    )}
                  </div>
                  <div className="text-xs text-zinc-500 mt-1 truncate">{email.subject}</div>
                </div>
                <div className="text-xs text-zinc-600 shrink-0">
                  {formatDistanceToNow(new Date(email.email_date), { addSuffix: true })}
                </div>
              </div>
            ))}

            {stats.recentActivity.length === 0 && (
              <p className="text-sm text-zinc-500 text-center py-4">
                No activity yet. Use Sync to import your recent emails.
              </p>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
