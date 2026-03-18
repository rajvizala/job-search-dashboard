export type EmailCategory =
  | "JOB_APPLICATION_SENT"
  | "REJECTION"
  | "INTERVIEW_INVITE"
  | "COLD_OUTREACH_SENT"
  | "COLD_OUTREACH_REPLY"
  | "RECRUITER_INBOUND"
  | "OFFER_LETTER"
  | "OTHER";

export interface GeminiClassification {
  category: EmailCategory;
  confidence: number;
  company_name: string | null;
  position_title: string | null;
  reasoning: string;
}

export interface EmailRecord {
  id: string;
  user_id: string;
  gmail_id: string;
  category: EmailCategory;
  subject: string | null;
  sender_email: string | null;
  sender_name: string | null;
  recipient_email: string | null;
  company_name: string | null;
  position_title: string | null;
  email_date: string;
  snippet: string | null;
  gemini_confidence: number | null;
  raw_classification: GeminiClassification | null;
  created_at: string;
}

export type SyncRange = "today" | "week" | "month" | "3months" | "6months" | "year" | "all";
export type StatsRange = "week" | "month" | "3months" | "year";

export interface ChartDataPoint {
  date: string;
  applications: number;
  rejections: number;
  interviews: number;
  cold_sent: number;
}

export interface TodayStats {
  applicationsToday: number;
  rejectionsToday: number;
  interviewsToday: number;
  coldEmailsToday: number;
}

export interface DashboardStats {
  totalApplications: number;
  totalRejections: number;
  totalInterviewInvites: number;
  totalColdOutreachSent: number;
  totalColdOutreachReplies: number;
  totalRecruiterInbounds: number;
  totalOfferLetters: number;
  coldOutreachReplyRate: number;
  chartData: ChartDataPoint[];
  recentActivity: EmailRecord[];
  todayStats: TodayStats;
  lastSyncAt?: string | null;
}
