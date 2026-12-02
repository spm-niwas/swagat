import { GoogleGenAI, ThinkingLevel } from '@google/genai';

interface VercelReq {
  method?: string;
  body?: {
    totalLogs?: number;
    todayLogs?: number;
    officeInside?: number;
    resInside?: number;
    pendingCount?: number;
    preApprovedCount?: number;
  };
}

interface VercelRes {
  status: (code: number) => VercelRes;
  json: (data: unknown) => void;
}

function isTransientOrTimeoutError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /503|429|504|408|UNAVAILABLE|RESOURCE_EXHAUSTED|DEADLINE_EXCEEDED|high demand|overloaded|timed out|try again later/i.test(
    msg
  );
}

function formatGeminiError(err: unknown, fallback: string): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err || '');
  if (/timed out|DEADLINE_EXCEEDED|504|408/i.test(raw)) {
    return { status: 504, message: 'AI Briefing took too long to respond. Please try again.' };
  }
  if (/503|UNAVAILABLE|high demand|overloaded/i.test(raw)) {
    return { status: 503, message: 'AI Briefing is temporarily busy. Please try again in a few seconds.' };
  }
  if (/429|RESOURCE_EXHAUSTED/i.test(raw)) {
    return { status: 429, message: 'AI rate limit reached right now. Please wait a moment and try again.' };
  }
  return { status: 500, message: raw || fallback };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function cleanPlainBriefing(raw: string): string {
  return raw
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export default async function handler(req: VercelReq, res: VercelRes) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(500).json({ error: 'GEMINI_API_KEY is not configured.' });
      return;
    }
    const {
      totalLogs = 0,
      todayLogs,
      officeInside = 0,
      resInside = 0,
      pendingCount = 0,
      preApprovedCount = 0,
    } = req.body || {};
    const effectiveTodayLogs = typeof todayLogs === 'number' ? todayLogs : totalLogs;
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    const contents = `Provide a concise 3-bullet executive security briefing for SPM NIWAS campus using these live metrics: Today's gate entries: ${effectiveTodayLogs} (${totalLogs} total records), Corporate Office visitors inside now: ${officeInside}, Residential Wing visitors inside now: ${resInside}, Pending walk-in approvals: ${pendingCount}, Upcoming pre-approved passes: ${preApprovedCount}. Rules: plain text only (no Markdown, no ** bold, no * bullets, no intro line). Start each of the 3 lines with "• " and keep total length under 70 words.`;

    const attempts = [
      { model: 'gemini-4-hydrogen', delayMs: 0, timeoutMs: 4200, useLowThinking: true },
      { model: 'gemini-3.1-flash-lite', delayMs: 100, timeoutMs: 3800, useLowThinking: false },
    ];

    let response;
    let lastErr: unknown = null;
    for (const attempt of attempts) {
      if (attempt.delayMs > 0) await sleep(attempt.delayMs);
      try {
        response = await withTimeout(
          ai.models.generateContent({
            model: attempt.model,
            contents,
            ...(attempt.useLowThinking
              ? { config: { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } }
              : {}),
          }),
          attempt.timeoutMs,
          attempt.model
        );
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        if (!isTransientOrTimeoutError(err)) throw err;
      }
    }
    if (!response && lastErr) throw lastErr;

    res.status(200).json({ text: cleanPlainBriefing(response?.text ?? '') });
  } catch (err) {
    const formatted = formatGeminiError(err, 'Failed to generate security briefing.');
    res.status(formatted.status).json({ error: formatted.message });
  }
}
