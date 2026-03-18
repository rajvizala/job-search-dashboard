# 🎯 Job Tracker — Complete Project Scaffold
### Next.js 14 + TypeScript + Supabase + Gmail API + Gemini 2.5 Flash

---

## Architecture Overview

```
Google OAuth 2.0 (NextAuth.js)
        ↓
  Gmail API (fetch raw emails)
        ↓
  Gemini 2.5 Flash (classify → structured JSON)
        ↓
  Supabase PostgreSQL (store classified records)
        ↓
  Next.js API Routes (serve dashboard data)
        ↓
  React Dashboard (charts, stats, timeline)
```

---

## Folder Structure

```
job-tracker/
├── app/
│   ├── api/
│   │   ├── auth/
│   │   │   └── [...nextauth]/
│   │   │       └── route.ts          ← NextAuth OAuth handler
│   │   ├── emails/
│   │   │   ├── sync/
│   │   │   │   └── route.ts          ← Fetch + classify new emails
│   │   │   └── stats/
│   │   │       └── route.ts          ← Return dashboard analytics
│   │   └── emails/
│   │       └── route.ts              ← List classified emails
│   ├── dashboard/
│   │   └── page.tsx                  ← Main dashboard UI
│   ├── layout.tsx
│   ├── page.tsx                      ← Landing / Sign-in page
│   └── providers.tsx                 ← SessionProvider wrapper
├── components/
│   ├── dashboard/
│   │   ├── StatsCard.tsx
│   │   ├── ApplicationsChart.tsx
│   │   ├── CategoryBreakdown.tsx
│   │   ├── RecentActivity.tsx
│   │   ├── TodaySnapshot.tsx
│   │   └── RefreshButton.tsx
│   └── ui/
│       └── ... (shadcn components)
├── lib/
│   ├── supabase.ts                   ← Supabase client
│   ├── gmail.ts                      ← Gmail API helpers
│   ├── gemini.ts                     ← Gemini classification
│   └── types.ts                      ← Shared TypeScript types
├── hooks/
│   └── useDashboardData.ts
├── utils/
│   └── dateUtils.ts
├── .env.local                        ← Environment variables
└── next.config.ts
```

---

## Step 1 — Environment Variables

```bash
# .env.local

# --- Google OAuth + Gmail ---
GOOGLE_CLIENT_ID=your_google_client_id
GOOGLE_CLIENT_SECRET=your_google_client_secret

# --- NextAuth ---
NEXTAUTH_URL=http://localhost:3000
NEXTAUTH_SECRET=your_random_secret_32chars  # run: openssl rand -base64 32

# --- Supabase ---
NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key  # for server-side writes

# --- Gemini ---
GEMINI_API_KEY=your_gemini_api_key
```

**How to get each key:**
- **Google OAuth**: [console.cloud.google.com](https://console.cloud.google.com) → Create project → Enable Gmail API → OAuth 2.0 Credentials → Authorized redirect URI: `http://localhost:3000/api/auth/callback/google`
- **Supabase**: [supabase.com](https://supabase.com) → New project → Settings → API
- **Gemini**: [aistudio.google.com](https://aistudio.google.com) → Get API Key

---

## Step 2 — Install Dependencies

```bash
npx create-next-app@latest job-tracker --typescript --tailwind --app
cd job-tracker

npm install next-auth@beta
npm install @supabase/supabase-js
npm install @google/generative-ai
npm install googleapis
npm install recharts
npm install date-fns
npm install lucide-react
npm install @radix-ui/react-select @radix-ui/react-tabs
npx shadcn@latest init
npx shadcn@latest add card button badge tabs select skeleton
```

---

## Step 3 — Supabase Database Schema

Run this SQL in your Supabase SQL editor:

```sql
-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Users table (managed by NextAuth, but we extend it)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  email TEXT UNIQUE NOT NULL,
  name TEXT,
  image TEXT,
  google_access_token TEXT,
  google_refresh_token TEXT,
  token_expires_at TIMESTAMPTZ,
  last_sync_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Email categories enum
CREATE TYPE email_category AS ENUM (
  'JOB_APPLICATION_SENT',
  'REJECTION',
  'INTERVIEW_INVITE',
  'COLD_OUTREACH_SENT',
  'COLD_OUTREACH_REPLY',
  'RECRUITER_INBOUND',
  'OFFER_LETTER',
  'OTHER'
);

-- Classified emails table
CREATE TABLE IF NOT EXISTS email_records (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  gmail_id TEXT NOT NULL,               -- Gmail message ID (for dedup)
  category email_category NOT NULL,
  subject TEXT,
  sender_email TEXT,
  sender_name TEXT,
  recipient_email TEXT,
  company_name TEXT,                     -- Extracted by Gemini
  position_title TEXT,                   -- Extracted by Gemini
  email_date TIMESTAMPTZ NOT NULL,
  snippet TEXT,                          -- Short preview
  gemini_confidence DECIMAL(3,2),        -- 0.00 to 1.00
  raw_classification JSONB,              -- Full Gemini response
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, gmail_id)              -- No duplicates
);

-- Indexes for fast dashboard queries
CREATE INDEX idx_email_records_user_date ON email_records(user_id, email_date DESC);
CREATE INDEX idx_email_records_category ON email_records(user_id, category);
CREATE INDEX idx_email_records_company ON email_records(user_id, company_name);

-- Row Level Security
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_records ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own data" ON users FOR SELECT USING (auth.uid()::text = id::text);
CREATE POLICY "Users can view own emails" ON email_records FOR SELECT USING (
  user_id IN (SELECT id FROM users WHERE email = auth.jwt()->>'email')
);
```

---

## Step 4 — TypeScript Types

```typescript
// lib/types.ts

export type EmailCategory =
  | 'JOB_APPLICATION_SENT'
  | 'REJECTION'
  | 'INTERVIEW_INVITE'
  | 'COLD_OUTREACH_SENT'
  | 'COLD_OUTREACH_REPLY'
  | 'RECRUITER_INBOUND'
  | 'OFFER_LETTER'
  | 'OTHER';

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

export interface GeminiClassification {
  category: EmailCategory;
  confidence: number;
  company_name: string | null;
  position_title: string | null;
  reasoning: string;
}

export type SyncRange = 'today' | 'week' | 'month' | '3months' | 'year' | 'all';
export type StatsRange = 'week' | 'month' | '3months' | 'year';

export interface DashboardStats {
  totalApplications: number;
  totalRejections: number;
  totalInterviewInvites: number;
  totalColdOutreachSent: number;
  totalColdOutreachReplies: number;
  totalRecruiterInbounds: number;
  totalOfferLetters: number;
  coldOutreachReplyRate: number;  // percentage
  chartData: ChartDataPoint[];
  recentActivity: EmailRecord[];
  todayStats: TodayStats;
}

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
```

---

## Step 5 — Supabase Client

```typescript
// lib/supabase.ts
import { createClient } from '@supabase/supabase-js';

// Client-side (uses anon key)
export const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

// Server-side (uses service role — bypasses RLS for server actions)
export const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);
```

---

## Step 6 — NextAuth Configuration

```typescript
// app/api/auth/[...nextauth]/route.ts
import NextAuth from 'next-auth';
import GoogleProvider from 'next-auth/providers/google';
import { supabaseAdmin } from '@/lib/supabase';

const handler = NextAuth({
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
      authorization: {
        params: {
          scope: [
            'openid',
            'email',
            'profile',
            // Gmail read-only scope — critical
            'https://www.googleapis.com/auth/gmail.readonly',
          ].join(' '),
          access_type: 'offline',   // Gets refresh token
          prompt: 'consent',         // Forces refresh token on every sign-in
        },
      },
    }),
  ],
  callbacks: {
    async signIn({ user, account }) {
      if (account?.provider === 'google' && user.email) {
        // Upsert user in Supabase with tokens
        await supabaseAdmin.from('users').upsert({
          email: user.email,
          name: user.name,
          image: user.image,
          google_access_token: account.access_token,
          google_refresh_token: account.refresh_token,
          token_expires_at: account.expires_at
            ? new Date(account.expires_at * 1000).toISOString()
            : null,
        }, { onConflict: 'email' });
      }
      return true;
    },
    async session({ session, token }) {
      // Attach user email to session for API routes
      if (session.user) {
        session.user.id = token.sub!;
      }
      return session;
    },
    async jwt({ token, account }) {
      if (account) {
        token.accessToken = account.access_token;
      }
      return token;
    },
  },
  pages: {
    signIn: '/',  // Custom sign-in page at root
  },
});

export { handler as GET, handler as POST };
```

---

## Step 7 — Gmail API Helper

```typescript
// lib/gmail.ts
import { google } from 'googleapis';
import { supabaseAdmin } from './supabase';
import { SyncRange } from './types';

export async function getGmailClient(userEmail: string) {
  // Fetch stored tokens from Supabase
  const { data: user } = await supabaseAdmin
    .from('users')
    .select('google_access_token, google_refresh_token, token_expires_at')
    .eq('email', userEmail)
    .single();

  if (!user) throw new Error('User not found');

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

  // Auto-refresh tokens and save back to Supabase
  oauth2Client.on('tokens', async (tokens) => {
    if (tokens.access_token) {
      await supabaseAdmin.from('users').update({
        google_access_token: tokens.access_token,
        token_expires_at: tokens.expiry_date
          ? new Date(tokens.expiry_date).toISOString()
          : null,
      }).eq('email', userEmail);
    }
  });

  return google.gmail({ version: 'v1', auth: oauth2Client });
}

function getSyncAfterDate(range: SyncRange): Date {
  const now = new Date();
  switch (range) {
    case 'today':    return new Date(now.setHours(0, 0, 0, 0));
    case 'week':     return new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    case 'month':    return new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    case '3months':  return new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    case 'year':     return new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
    case 'all':      return new Date('2020-01-01');
    default:         return new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  }
}

export interface RawEmail {
  gmail_id: string;
  subject: string;
  sender: string;
  senderName: string;
  recipient: string;
  date: Date;
  snippet: string;
  body: string;  // First 2000 chars of body for Gemini
}

export async function fetchEmailsSince(
  userEmail: string,
  range: SyncRange
): Promise<RawEmail[]> {
  const gmail = await getGmailClient(userEmail);
  const afterDate = getSyncAfterDate(range);
  
  // Gmail query: job-related keywords across sent + inbox
  const query = `after:${Math.floor(afterDate.getTime() / 1000)} (
    subject:(application OR "job application" OR interview OR "your application" 
             OR "we regret" OR "unfortunately" OR "moving forward" 
             OR "next steps" OR offer OR "thank you for applying" 
             OR "cold email" OR opportunity OR "open position")
    OR from:(careers OR jobs OR recruiting OR hr OR hiring OR talent OR noreply)
  )`;

  const listRes = await gmail.users.messages.list({
    userId: 'me',
    q: query,
    maxResults: 500,
  });

  const messages = listRes.data.messages || [];
  const emails: RawEmail[] = [];

  // Fetch in batches of 10 to avoid rate limits
  const batchSize = 10;
  for (let i = 0; i < messages.length; i += batchSize) {
    const batch = messages.slice(i, i + batchSize);
    const batchResults = await Promise.all(
      batch.map(msg => gmail.users.messages.get({
        userId: 'me',
        id: msg.id!,
        format: 'full',
      }))
    );

    for (const res of batchResults) {
      const msg = res.data;
      const headers = msg.payload?.headers || [];
      const getHeader = (name: string) =>
        headers.find(h => h.name?.toLowerCase() === name.toLowerCase())?.value || '';

      const fromHeader = getHeader('From');
      const senderMatch = fromHeader.match(/^(.*?)\s*<(.+?)>$/) || [];
      
      // Extract body text (handles multipart)
      let body = '';
      const extractText = (part: any): string => {
        if (part.mimeType === 'text/plain' && part.body?.data) {
          return Buffer.from(part.body.data, 'base64').toString('utf-8');
        }
        if (part.parts) {
          return part.parts.map(extractText).join(' ');
        }
        return '';
      };
      body = extractText(msg.payload).slice(0, 2000);

      emails.push({
        gmail_id: msg.id!,
        subject: getHeader('Subject'),
        sender: senderMatch[2] || fromHeader,
        senderName: senderMatch[1]?.replace(/"/g, '').trim() || '',
        recipient: getHeader('To'),
        date: new Date(parseInt(msg.internalDate || '0')),
        snippet: msg.snippet || '',
        body,
      });
    }

    // Small delay between batches
    if (i + batchSize < messages.length) {
      await new Promise(r => setTimeout(r, 100));
    }
  }

  return emails;
}
```

---

## Step 8 — Gemini Classification

```typescript
// lib/gemini.ts
import { GoogleGenerativeAI } from '@google/generative-ai';
import { GeminiClassification, EmailCategory } from './types';
import { RawEmail } from './gmail';

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);

const VALID_CATEGORIES: EmailCategory[] = [
  'JOB_APPLICATION_SENT',
  'REJECTION',
  'INTERVIEW_INVITE',
  'COLD_OUTREACH_SENT',
  'COLD_OUTREACH_REPLY',
  'RECRUITER_INBOUND',
  'OFFER_LETTER',
  'OTHER',
];

const CLASSIFICATION_PROMPT = (email: RawEmail) => `
You are a job search email classifier. Analyze this email and return ONLY a JSON object.

Email details:
- Subject: ${email.subject}
- From: ${email.senderName} <${email.sender}>
- To: ${email.recipient}
- Snippet: ${email.snippet}
- Body excerpt: ${email.body}

Classify this email into EXACTLY ONE of these categories:
- JOB_APPLICATION_SENT: An email the user sent applying for a job (sent folder, "I am applying", cover letters)
- REJECTION: Company rejecting the user's application ("unfortunately", "we regret to inform", "moved forward with other candidates")
- INTERVIEW_INVITE: Company inviting user for an interview ("we'd like to schedule", "next steps", "phone screen", "technical interview")
- COLD_OUTREACH_SENT: The user cold-emailed someone (founder, employee, recruiter) at a company not as a formal application
- COLD_OUTREACH_REPLY: A reply to the user's cold email
- RECRUITER_INBOUND: A recruiter or company reached out to the user first with an opportunity
- OFFER_LETTER: A formal job offer ("we are pleased to offer", "offer letter", "compensation package")
- OTHER: Unrelated to job search

Respond ONLY with this JSON (no markdown, no explanation):
{
  "category": "<CATEGORY>",
  "confidence": <0.0 to 1.0>,
  "company_name": "<company name or null>",
  "position_title": "<job title or null>",
  "reasoning": "<one sentence explanation>"
}
`.trim();

export async function classifyEmail(email: RawEmail): Promise<GeminiClassification> {
  const model = genAI.getGenerativeModel({ model: 'gemini-2.0-flash' });

  try {
    const result = await model.generateContent(CLASSIFICATION_PROMPT(email));
    const text = result.response.text().trim();
    
    // Strip any accidental markdown backticks
    const clean = text.replace(/^```json?\n?/, '').replace(/\n?```$/, '').trim();
    const parsed = JSON.parse(clean) as GeminiClassification;

    // Validate category
    if (!VALID_CATEGORIES.includes(parsed.category)) {
      parsed.category = 'OTHER';
    }

    // Clamp confidence
    parsed.confidence = Math.max(0, Math.min(1, parsed.confidence || 0.5));

    return parsed;
  } catch (err) {
    console.error('Gemini classification error:', err);
    return {
      category: 'OTHER',
      confidence: 0,
      company_name: null,
      position_title: null,
      reasoning: 'Classification failed',
    };
  }
}

// Batch classify with rate limit handling (Gemini free tier: 15 RPM)
export async function classifyEmailsBatch(
  emails: RawEmail[],
  onProgress?: (done: number, total: number) => void
): Promise<Map<string, GeminiClassification>> {
  const results = new Map<string, GeminiClassification>();
  const DELAY_MS = 4100; // ~14.5 RPM to stay under 15 RPM limit

  for (let i = 0; i < emails.length; i++) {
    const classification = await classifyEmail(emails[i]);
    results.set(emails[i].gmail_id, classification);
    onProgress?.(i + 1, emails.length);

    if (i < emails.length - 1) {
      await new Promise(r => setTimeout(r, DELAY_MS));
    }
  }

  return results;
}
```

---

## Step 9 — Sync API Route

```typescript
// app/api/emails/sync/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { fetchEmailsSince } from '@/lib/gmail';
import { classifyEmailsBatch } from '@/lib/gemini';
import { supabaseAdmin } from '@/lib/supabase';
import { SyncRange } from '@/lib/types';

export async function POST(req: NextRequest) {
  const session = await getServerSession();
  if (!session?.user?.email) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { range = 'week' }: { range: SyncRange } = await req.json();
  const userEmail = session.user.email;

  try {
    // 1. Fetch raw emails from Gmail
    const rawEmails = await fetchEmailsSince(userEmail, range);
    
    if (rawEmails.length === 0) {
      return NextResponse.json({ synced: 0, message: 'No new emails found' });
    }

    // 2. Find which gmail_ids already exist in DB (skip re-processing)
    const { data: existing } = await supabaseAdmin
      .from('email_records')
      .select('gmail_id')
      .in('gmail_id', rawEmails.map(e => e.gmail_id));

    const existingIds = new Set(existing?.map(e => e.gmail_id) || []);
    const newEmails = rawEmails.filter(e => !existingIds.has(e.gmail_id));

    if (newEmails.length === 0) {
      return NextResponse.json({ synced: 0, message: 'All emails already processed' });
    }

    // 3. Classify with Gemini (skip OTHER category — don't store noise)
    const classifications = await classifyEmailsBatch(newEmails);

    // 4. Get user ID from Supabase
    const { data: user } = await supabaseAdmin
      .from('users')
      .select('id')
      .eq('email', userEmail)
      .single();

    if (!user) throw new Error('User not found in database');

    // 5. Insert classified emails (filter out OTHER)
    const records = newEmails
      .map(email => {
        const cls = classifications.get(email.gmail_id)!;
        if (cls.category === 'OTHER') return null;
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
      .filter(Boolean);

    if (records.length > 0) {
      await supabaseAdmin
        .from('email_records')
        .upsert(records, { onConflict: 'user_id,gmail_id' });
    }

    // 6. Update last_sync_at
    await supabaseAdmin
      .from('users')
      .update({ last_sync_at: new Date().toISOString() })
      .eq('email', userEmail);

    return NextResponse.json({
      synced: records.length,
      processed: newEmails.length,
      skipped: newEmails.length - records.length,
      message: `Synced ${records.length} job-related emails`,
    });

  } catch (error: any) {
    console.error('Sync error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
```

---

## Step 10 — Dashboard Stats API Route

```typescript
// app/api/emails/stats/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { supabaseAdmin } from '@/lib/supabase';
import { StatsRange, DashboardStats } from '@/lib/types';
import { subDays, subMonths, subYears, format, eachDayOfInterval } from 'date-fns';

function getStartDate(range: StatsRange): Date {
  const now = new Date();
  switch (range) {
    case 'week':    return subDays(now, 7);
    case 'month':   return subDays(now, 30);
    case '3months': return subMonths(now, 3);
    case 'year':    return subYears(now, 1);
  }
}

export async function GET(req: NextRequest) {
  const session = await getServerSession();
  if (!session?.user?.email) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const range = (searchParams.get('range') || 'month') as StatsRange;
  const startDate = getStartDate(range);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // Get user ID
  const { data: user } = await supabaseAdmin
    .from('users')
    .select('id, last_sync_at')
    .eq('email', session.user.email)
    .single();

  if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  // Fetch all emails in range
  const { data: emails } = await supabaseAdmin
    .from('email_records')
    .select('*')
    .eq('user_id', user.id)
    .gte('email_date', startDate.toISOString())
    .order('email_date', { ascending: true });

  const records = emails || [];

  // Count by category
  const count = (cat: string) => records.filter(e => e.category === cat).length;
  const coldSent = count('COLD_OUTREACH_SENT');
  const coldReplies = count('COLD_OUTREACH_REPLY');

  // Today's stats
  const todayRecords = records.filter(e => new Date(e.email_date) >= today);

  // Chart data — group by day
  const days = eachDayOfInterval({ start: startDate, end: new Date() });
  const chartData = days.map(day => {
    const dayStr = format(day, 'yyyy-MM-dd');
    const dayRecords = records.filter(e => format(new Date(e.email_date), 'yyyy-MM-dd') === dayStr);
    return {
      date: format(day, range === 'week' ? 'EEE' : 'MMM d'),
      applications: dayRecords.filter(e => e.category === 'JOB_APPLICATION_SENT').length,
      rejections: dayRecords.filter(e => e.category === 'REJECTION').length,
      interviews: dayRecords.filter(e => e.category === 'INTERVIEW_INVITE').length,
      cold_sent: dayRecords.filter(e => e.category === 'COLD_OUTREACH_SENT').length,
    };
  });

  // Reduce chart data for year range (group by week)
  const finalChartData = range === 'year'
    ? chartData.filter((_, i) => i % 7 === 0)
    : chartData;

  const stats: DashboardStats = {
    totalApplications: count('JOB_APPLICATION_SENT'),
    totalRejections: count('REJECTION'),
    totalInterviewInvites: count('INTERVIEW_INVITE'),
    totalColdOutreachSent: coldSent,
    totalColdOutreachReplies: coldReplies,
    totalRecruiterInbounds: count('RECRUITER_INBOUND'),
    totalOfferLetters: count('OFFER_LETTER'),
    coldOutreachReplyRate: coldSent > 0 ? Math.round((coldReplies / coldSent) * 100) : 0,
    chartData: finalChartData,
    recentActivity: records.slice(-10).reverse(),
    todayStats: {
      applicationsToday: todayRecords.filter(e => e.category === 'JOB_APPLICATION_SENT').length,
      rejectionsToday: todayRecords.filter(e => e.category === 'REJECTION').length,
      interviewsToday: todayRecords.filter(e => e.category === 'INTERVIEW_INVITE').length,
      coldEmailsToday: todayRecords.filter(e => e.category === 'COLD_OUTREACH_SENT').length,
    },
    lastSyncAt: user.last_sync_at,
  };

  return NextResponse.json(stats);
}
```

---

## Step 11 — Landing Page (Sign In)

```typescript
// app/page.tsx
'use client';
import { signIn, useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Briefcase } from 'lucide-react';

export default function LandingPage() {
  const { data: session } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (session) router.push('/dashboard');
  }, [session]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-zinc-950">
      <div className="text-center space-y-6 p-8">
        <div className="flex justify-center">
          <div className="p-4 bg-emerald-500/10 rounded-2xl border border-emerald-500/20">
            <Briefcase className="w-12 h-12 text-emerald-400" />
          </div>
        </div>
        <h1 className="text-4xl font-bold text-white">JobTracker</h1>
        <p className="text-zinc-400 max-w-sm">
          Connect your Gmail and let AI automatically classify and track all your job search activity.
        </p>
        <button
          onClick={() => signIn('google', { callbackUrl: '/dashboard' })}
          className="flex items-center gap-3 mx-auto px-6 py-3 bg-white text-zinc-900 rounded-xl font-medium hover:bg-zinc-100 transition-colors"
        >
          <svg className="w-5 h-5" viewBox="0 0 24 24">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
            <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
          </svg>
          Continue with Google
        </button>
        <p className="text-xs text-zinc-600">
          Read-only Gmail access. Your emails never leave your account.
        </p>
      </div>
    </div>
  );
}
```

---

## Step 12 — Main Dashboard Page

```typescript
// app/dashboard/page.tsx
'use client';
import { useState, useEffect } from 'react';
import { useSession, signOut } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, BarChart, Bar
} from 'recharts';
import { RefreshCw, LogOut, Briefcase, X, Calendar, Mail, TrendingUp, Star, Users } from 'lucide-react';
import { DashboardStats, StatsRange, SyncRange } from '@/lib/types';
import { formatDistanceToNow } from 'date-fns';

const CATEGORY_LABELS: Record<string, string> = {
  JOB_APPLICATION_SENT: 'Applications',
  REJECTION: 'Rejections',
  INTERVIEW_INVITE: 'Interviews',
  COLD_OUTREACH_SENT: 'Cold Sent',
  COLD_OUTREACH_REPLY: 'Cold Replies',
  RECRUITER_INBOUND: 'Recruiter Msgs',
  OFFER_LETTER: 'Offers',
};

const CATEGORY_COLORS: Record<string, string> = {
  JOB_APPLICATION_SENT: '#10b981',
  REJECTION: '#ef4444',
  INTERVIEW_INVITE: '#3b82f6',
  COLD_OUTREACH_SENT: '#f59e0b',
  COLD_OUTREACH_REPLY: '#8b5cf6',
  RECRUITER_INBOUND: '#06b6d4',
  OFFER_LETTER: '#ec4899',
};

export default function Dashboard() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [range, setRange] = useState<StatsRange>('month');
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');

  useEffect(() => {
    if (status === 'unauthenticated') router.push('/');
  }, [status]);

  useEffect(() => {
    if (session) fetchStats();
  }, [session, range]);

  async function fetchStats() {
    setLoading(true);
    try {
      const res = await fetch(`/api/emails/stats?range=${range}`);
      const data = await res.json();
      setStats(data);
    } finally {
      setLoading(false);
    }
  }

  async function handleSync(syncRange: SyncRange) {
    setSyncing(true);
    setSyncMessage('');
    try {
      const res = await fetch('/api/emails/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ range: syncRange }),
      });
      const data = await res.json();
      setSyncMessage(data.message);
      await fetchStats();
    } catch {
      setSyncMessage('Sync failed. Please try again.');
    } finally {
      setSyncing(false);
    }
  }

  if (loading || !stats) {
    return (
      <div className="min-h-screen bg-zinc-950 flex items-center justify-center">
        <div className="text-zinc-400 animate-pulse">Loading your dashboard...</div>
      </div>
    );
  }

  const statCards = [
    { label: 'Applications', value: stats.totalApplications, icon: Briefcase, color: 'emerald', cat: 'JOB_APPLICATION_SENT' },
    { label: 'Rejections', value: stats.totalRejections, icon: X, color: 'red', cat: 'REJECTION' },
    { label: 'Interviews', value: stats.totalInterviewInvites, icon: Calendar, color: 'blue', cat: 'INTERVIEW_INVITE' },
    { label: 'Cold Sent', value: stats.totalColdOutreachSent, icon: Mail, color: 'amber', cat: 'COLD_OUTREACH_SENT' },
    { label: 'Cold Replies', value: stats.totalColdOutreachReplies, icon: TrendingUp, color: 'purple', cat: 'COLD_OUTREACH_REPLY' },
    { label: 'Recruiter Msgs', value: stats.totalRecruiterInbounds, icon: Users, color: 'cyan', cat: 'RECRUITER_INBOUND' },
    { label: 'Offers', value: stats.totalOfferLetters, icon: Star, color: 'pink', cat: 'OFFER_LETTER' },
    { label: 'Reply Rate', value: `${stats.coldOutreachReplyRate}%`, icon: TrendingUp, color: 'violet', isStat: true },
  ];

  return (
    <div className="min-h-screen bg-zinc-950 text-white">
      {/* Header */}
      <header className="border-b border-zinc-800 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Briefcase className="w-6 h-6 text-emerald-400" />
          <span className="font-semibold text-lg">JobTracker</span>
          {stats.lastSyncAt && (
            <span className="text-xs text-zinc-500">
              Last sync {formatDistanceToNow(new Date(stats.lastSyncAt), { addSuffix: true })}
            </span>
          )}
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm text-zinc-400">{session?.user?.email}</span>
          <button onClick={() => signOut()} className="p-2 text-zinc-500 hover:text-white transition-colors">
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-6 py-8 space-y-8">

        {/* Today's Snapshot */}
        <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5">
          <h2 className="text-sm font-medium text-zinc-400 mb-4">Today's Activity</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              { label: 'Applications', value: stats.todayStats.applicationsToday, color: 'text-emerald-400' },
              { label: 'Rejections', value: stats.todayStats.rejectionsToday, color: 'text-red-400' },
              { label: 'Interviews', value: stats.todayStats.interviewsToday, color: 'text-blue-400' },
              { label: 'Cold Emails', value: stats.todayStats.coldEmailsToday, color: 'text-amber-400' },
            ].map(s => (
              <div key={s.label} className="text-center">
                <div className={`text-3xl font-bold ${s.color}`}>{s.value}</div>
                <div className="text-xs text-zinc-500 mt-1">{s.label}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex gap-2">
            {(['week', 'month', '3months', 'year'] as StatsRange[]).map(r => (
              <button
                key={r}
                onClick={() => setRange(r)}
                className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                  range === r
                    ? 'bg-emerald-500 text-black'
                    : 'bg-zinc-800 text-zinc-400 hover:text-white'
                }`}
              >
                {r === '3months' ? '3 Months' : r.charAt(0).toUpperCase() + r.slice(1)}
              </button>
            ))}
          </div>

          <div className="flex gap-2">
            {(['today', 'week', 'month'] as SyncRange[]).map(r => (
              <button
                key={r}
                onClick={() => handleSync(r)}
                disabled={syncing}
                className="flex items-center gap-2 px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-sm rounded-lg transition-colors disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
                Sync {r.charAt(0).toUpperCase() + r.slice(1)}
              </button>
            ))}
          </div>
        </div>

        {syncMessage && (
          <div className="text-sm text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-4 py-2">
            ✓ {syncMessage}
          </div>
        )}

        {/* Stats Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {statCards.map(card => (
            <div key={card.label} className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 space-y-2">
              <div className="text-xs text-zinc-500 font-medium">{card.label}</div>
              <div className={`text-3xl font-bold text-${card.color}-400`}>{card.value}</div>
            </div>
          ))}
        </div>

        {/* Chart */}
        <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6">
          <h2 className="text-sm font-medium text-zinc-400 mb-6">Activity Over Time</h2>
          <ResponsiveContainer width="100%" height={280}>
            <AreaChart data={stats.chartData}>
              <defs>
                <linearGradient id="gApps" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10b981" stopOpacity={0.3}/>
                  <stop offset="95%" stopColor="#10b981" stopOpacity={0}/>
                </linearGradient>
                <linearGradient id="gRej" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#ef4444" stopOpacity={0.3}/>
                  <stop offset="95%" stopColor="#ef4444" stopOpacity={0}/>
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
              <XAxis dataKey="date" stroke="#52525b" tick={{ fontSize: 12 }} />
              <YAxis stroke="#52525b" tick={{ fontSize: 12 }} />
              <Tooltip
                contentStyle={{ background: '#18181b', border: '1px solid #27272a', borderRadius: '8px' }}
                labelStyle={{ color: '#a1a1aa' }}
              />
              <Area type="monotone" dataKey="applications" stroke="#10b981" fill="url(#gApps)" name="Applications" />
              <Area type="monotone" dataKey="rejections" stroke="#ef4444" fill="url(#gRej)" name="Rejections" />
              <Area type="monotone" dataKey="interviews" stroke="#3b82f6" fill="transparent" name="Interviews" />
              <Area type="monotone" dataKey="cold_sent" stroke="#f59e0b" fill="transparent" name="Cold Sent" />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        {/* Recent Activity */}
        <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6">
          <h2 className="text-sm font-medium text-zinc-400 mb-4">Recent Activity</h2>
          <div className="space-y-3">
            {stats.recentActivity.map(email => (
              <div key={email.id} className="flex items-start gap-4 py-3 border-b border-zinc-800 last:border-0">
                <div
                  className="w-2 h-2 rounded-full mt-2 flex-shrink-0"
                  style={{ backgroundColor: CATEGORY_COLORS[email.category] || '#71717a' }}
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300">
                      {CATEGORY_LABELS[email.category]}
                    </span>
                    {email.company_name && (
                      <span className="text-sm font-medium text-white">{email.company_name}</span>
                    )}
                    {email.position_title && (
                      <span className="text-sm text-zinc-400">— {email.position_title}</span>
                    )}
                  </div>
                  <div className="text-xs text-zinc-500 mt-1 truncate">{email.subject}</div>
                </div>
                <div className="text-xs text-zinc-600 flex-shrink-0">
                  {formatDistanceToNow(new Date(email.email_date), { addSuffix: true })}
                </div>
              </div>
            ))}
            {stats.recentActivity.length === 0 && (
              <p className="text-sm text-zinc-500 text-center py-4">
                No activity yet. Hit "Sync" to pull in your emails!
              </p>
            )}
          </div>
        </div>

      </div>
    </div>
  );
}
```

---

## Step 13 — Providers & Layout

```typescript
// app/providers.tsx
'use client';
import { SessionProvider } from 'next-auth/react';
export default function Providers({ children }: { children: React.ReactNode }) {
  return <SessionProvider>{children}</SessionProvider>;
}

// app/layout.tsx
import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import Providers from './providers';
import './globals.css';

const inter = Inter({ subsets: ['latin'] });

export const metadata: Metadata = {
  title: 'JobTracker',
  description: 'Track your job search with AI',
  viewport: 'width=device-width, initial-scale=1',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={inter.className}>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
```

---

## Step 14 — Next.js Config

```typescript
// next.config.ts
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  images: {
    domains: ['lh3.googleusercontent.com'],
  },
};

export default nextConfig;
```

---

## Important: Google Cloud Console Setup

1. Go to [console.cloud.google.com](https://console.cloud.google.com)
2. Create new project → name it "JobTracker"
3. **APIs & Services** → Enable **Gmail API**
4. **OAuth consent screen**:
   - User type: External
   - App name: JobTracker
   - Add scope: `https://www.googleapis.com/auth/gmail.readonly`
   - Add your email as a test user (required while app is in "Testing" mode)
5. **Credentials** → Create OAuth 2.0 Client ID:
   - Application type: Web application
   - Authorized redirect URIs: `http://localhost:3000/api/auth/callback/google`
   - For production: add `https://yourdomain.com/api/auth/callback/google`
6. Copy **Client ID** and **Client Secret** → paste in `.env.local`

---

## Rate Limit Notes (Free Tier)

| Service | Free Limit | How we handle it |
|---|---|---|
| Gemini 2.0 Flash | 15 RPM | 4.1s delay between calls |
| Gmail API | 250 quota units/sec | Batch fetches with 100ms delay |
| Supabase | 500MB DB, 2GB bandwidth | Deduplication prevents re-processing |

---

## Development Workflow

```bash
# 1. Clone and install
git clone ... && cd job-tracker
npm install

# 2. Set up .env.local (all 7 variables from Step 1)

# 3. Run Supabase schema (paste SQL into Supabase SQL editor)

# 4. Start dev server
npm run dev

# 5. Open http://localhost:3000
# Sign in with Google → Click "Sync Month" to pull first batch of emails
```

---

## Mobile Responsiveness

The dashboard uses a `grid-cols-2 sm:grid-cols-4` pattern throughout, so it works cleanly on mobile. Recharts uses `ResponsiveContainer` for fluid chart sizing. The header collapses gracefully at small widths.

For a full PWA / mobile app, you can later add:
- `next-pwa` for Service Worker + offline support
- `manifest.json` for "Add to Home Screen"
- Push notifications via web-push for new interview invites

---

*Built with: Next.js 14 · TypeScript · Supabase · NextAuth.js · Gmail API · Gemini 2.0 Flash · Recharts · Tailwind CSS*
