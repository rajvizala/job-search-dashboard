import { GoogleGenerativeAI } from "@google/generative-ai";
import type { GeminiClassification, EmailCategory } from "@/lib/types";
import type { RawEmail } from "@/lib/gmail";

const geminiApiKey = process.env.GEMINI_API_KEY;
const hasGeminiKey = Boolean(geminiApiKey && !geminiApiKey.startsWith("your_"));
const genAI = new GoogleGenerativeAI(geminiApiKey || "");

const PRIMARY_MODEL = process.env.GEMINI_PRIMARY_MODEL || "gemini-3.1-flash-lite-preview";
const FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL || "gemma-3-27b-it";
const PRIMARY_MODEL_RPM = Number.parseInt(process.env.GEMINI_PRIMARY_RPM || "15", 10);
const FALLBACK_MODEL_RPM = Number.parseInt(process.env.GEMINI_FALLBACK_RPM || "30", 10);
const RATE_WINDOW_MS = 60_000;
const MAX_RATE_LIMIT_RETRIES = Number.parseInt(process.env.GEMINI_RATE_RETRIES || "4", 10);
const RETRY_BASE_DELAY_MS = Number.parseInt(process.env.GEMINI_RETRY_BASE_DELAY_MS || "1500", 10);

const modelRequestTimestamps = new Map<string, number[]>();

const VALID_CATEGORIES: EmailCategory[] = [
  "JOB_APPLICATION_SENT",
  "REJECTION",
  "INTERVIEW_INVITE",
  "COLD_OUTREACH_SENT",
  "COLD_OUTREACH_REPLY",
  "RECRUITER_INBOUND",
  "OFFER_LETTER",
  "OTHER",
];

const FOLLOWUP_COLD_PATTERNS = ["FOLLOW", "FOLLOWUP", "FOLLOW-UP", "COLD"];

type ModelQuota = {
  name: string;
  rpm: number;
};

function getModelQuotas(): ModelQuota[] {
  const quotas: ModelQuota[] = [
    { name: PRIMARY_MODEL, rpm: Math.max(1, PRIMARY_MODEL_RPM) },
    { name: FALLBACK_MODEL, rpm: Math.max(1, FALLBACK_MODEL_RPM) },
  ];

  // Keep order, remove duplicates
  const seen = new Set<string>();
  return quotas.filter((q) => {
    if (seen.has(q.name)) return false;
    seen.add(q.name);
    return true;
  });
}

function normalizeCategory(value: string | null | undefined): EmailCategory {
  const raw = String(value || "").trim();
  if (!raw) return "OTHER";

  if (VALID_CATEGORIES.includes(raw as EmailCategory)) {
    return raw as EmailCategory;
  }

  const upper = raw.toUpperCase().replace(/[^A-Z0-9]+/g, "_");

  if (upper.includes("COLD_OUTREACH_SENT")) return "COLD_OUTREACH_SENT";
  if (upper.includes("COLD_OUTREACH_REPLY")) return "COLD_OUTREACH_REPLY";
  if (upper.includes("JOB_APPLICATION_SENT")) return "JOB_APPLICATION_SENT";
  if (upper.includes("REJECTION")) return "REJECTION";
  if (upper.includes("INTERVIEW_INVITE")) return "INTERVIEW_INVITE";
  if (upper.includes("RECRUITER_INBOUND")) return "RECRUITER_INBOUND";
  if (upper.includes("OFFER_LETTER")) return "OFFER_LETTER";

  const hasFollowupCold = FOLLOWUP_COLD_PATTERNS.every((token) => upper.includes(token));
  if (hasFollowupCold) return "COLD_OUTREACH_SENT";

  return "OTHER";
}

function isRateLimitError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error || "");
  const upper = message.toUpperCase();
  return (
    upper.includes("429") ||
    upper.includes("RATE LIMIT") ||
    upper.includes("RESOURCE_EXHAUSTED") ||
    upper.includes("QUOTA")
  );
}

function cleanupOldRequests(modelName: string, now: number): void {
  const requests = modelRequestTimestamps.get(modelName) || [];
  const filtered = requests.filter((ts) => now - ts < RATE_WINDOW_MS);
  modelRequestTimestamps.set(modelName, filtered);
}

function reserveRequestSlot(modelName: string, now: number): void {
  const requests = modelRequestTimestamps.get(modelName) || [];
  requests.push(now);
  modelRequestTimestamps.set(modelName, requests);
}

async function acquireModelSlot(): Promise<ModelQuota> {
  const quotas = getModelQuotas();

  while (true) {
    const now = Date.now();
    let smallestWait = Number.POSITIVE_INFINITY;

    for (const quota of quotas) {
      cleanupOldRequests(quota.name, now);
      const requests = modelRequestTimestamps.get(quota.name) || [];

      if (requests.length < quota.rpm) {
        reserveRequestSlot(quota.name, now);
        return quota;
      }

      const oldest = requests[0];
      const waitMs = Math.max(0, RATE_WINDOW_MS - (now - oldest) + 5);
      if (waitMs < smallestWait) {
        smallestWait = waitMs;
      }
    }

    await new Promise((resolve) => setTimeout(resolve, smallestWait));
  }
}

const CLASSIFICATION_PROMPT = (email: RawEmail) => `
You are a job search email classifier. Analyze this email and return ONLY a JSON object.

Email details:
- Subject: ${email.subject}
- From: ${email.senderName} <${email.sender}>
- To: ${email.recipient}
- Snippet: ${email.snippet}
- Body excerpt: ${email.body}

Classify this email into EXACTLY ONE of these categories:
- JOB_APPLICATION_SENT: An email the user sent applying for a job
- REJECTION: Company rejecting the user's application
- INTERVIEW_INVITE: Company inviting user for an interview
- COLD_OUTREACH_SENT: The user cold-emailed someone, including follow-up cold emails
- COLD_OUTREACH_REPLY: A reply to the user's cold email
- RECRUITER_INBOUND: A recruiter or company reached out first
- OFFER_LETTER: A formal job offer
- OTHER: Unrelated to job search

Important rule: Do NOT create any follow-up category. Any cold outreach follow-up must be COLD_OUTREACH_SENT.

Respond ONLY with this JSON:
{
  "category": "<CATEGORY>",
  "confidence": <0.0 to 1.0>,
  "company_name": "<company name or null>",
  "position_title": "<job title or null>",
  "reasoning": "<one sentence explanation>"
}
`.trim();

export async function classifyEmail(email: RawEmail): Promise<GeminiClassification> {
  if (!hasGeminiKey) {
    throw new Error("GEMINI_API_KEY is missing or placeholder. Update .env.local before syncing.");
  }

  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_RATE_LIMIT_RETRIES + 1; attempt += 1) {
    const selectedModel = await acquireModelSlot();

    try {
      const model = genAI.getGenerativeModel({ model: selectedModel.name });
      const result = await model.generateContent(CLASSIFICATION_PROMPT(email));
      const text = result.response.text().trim();
      const clean = text.replace(/^```json?\n?/, "").replace(/\n?```$/, "").trim();
      const parsed = JSON.parse(clean) as GeminiClassification;

      parsed.category = normalizeCategory(parsed.category);
      parsed.confidence = Math.max(0, Math.min(1, parsed.confidence || 0.5));
      parsed.company_name = parsed.company_name || null;
      parsed.position_title = parsed.position_title || null;
      parsed.reasoning = parsed.reasoning || "Classified by model";

      return parsed;
    } catch (error) {
      lastError = error;

      if (!isRateLimitError(error) || attempt === MAX_RATE_LIMIT_RETRIES + 1) {
        break;
      }

      const backoffMs = RETRY_BASE_DELAY_MS * Math.pow(2, attempt - 1);
      console.warn("[GEMINI] Rate-limited classification request, retrying", {
        gmailId: email.gmail_id,
        attempt,
        maxAttempts: MAX_RATE_LIMIT_RETRIES + 1,
        backoffMs,
      });
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }

  console.error("[GEMINI] Classification failed", {
    gmailId: email.gmail_id,
    subject: email.subject,
    error: lastError instanceof Error ? lastError.message : "Unknown error",
  });

  return {
    category: "OTHER",
    confidence: 0,
    company_name: null,
    position_title: null,
    reasoning: "Classification failed",
  };
}

export async function classifyEmailsBatch(
  emails: RawEmail[],
  onProgress?: (done: number, total: number) => void
): Promise<Map<string, GeminiClassification>> {
  const results = new Map<string, GeminiClassification>();
  const delayMs = Math.max(0, Number.parseInt(process.env.GEMINI_DELAY_MS || "0", 10));
  const categoryCounter = new Map<EmailCategory, number>();

  console.info("[GEMINI] Batch classification started", {
    total: emails.length,
    primaryModel: PRIMARY_MODEL,
    primaryModelRpm: PRIMARY_MODEL_RPM,
    fallbackModel: FALLBACK_MODEL,
    fallbackModelRpm: FALLBACK_MODEL_RPM,
    delayMs,
  });

  for (let i = 0; i < emails.length; i += 1) {
    const classification = await classifyEmail(emails[i]);
    results.set(emails[i].gmail_id, classification);
    categoryCounter.set(
      classification.category,
      (categoryCounter.get(classification.category) || 0) + 1
    );

    if ((i + 1) % 5 === 0 || i + 1 === emails.length) {
      console.info("[GEMINI] Batch progress", {
        done: i + 1,
        total: emails.length,
        latestCategory: classification.category,
      });
    }

    onProgress?.(i + 1, emails.length);

    if (delayMs > 0 && i < emails.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  console.info("[GEMINI] Batch classification completed", {
    total: emails.length,
    categories: Object.fromEntries(categoryCounter),
  });

  return results;
}
