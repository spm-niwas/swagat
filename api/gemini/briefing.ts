import { GoogleGenAI, ThinkingLevel } from '@google/genai';

interface VercelReq {
  method?: string;
  body?: { totalLogs?: number; officeInside?: number; resInside?: number; pendingCount?: number };
}

interface VercelRes {
  status: (code: number) => VercelRes;
  json: (data: unknown) => void;
}

function isTransientOverloadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded|try again later/i.test(msg);
}

function formatGeminiError(err: unknown, fallback: string): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err || '');
  if (/503|UNAVAILABLE|high demand|overloaded/i.test(raw)) {
    return { status: 503, message: 'AI Briefing is temporarily busy. Please try again in a few seconds.' };
  }
  if (/429|RESOURCE_EXHAUSTED/i.test(raw)) {
    return { status: 429, message: 'AI rate limit reached right now. Please wait a moment and try again.' };
  }
  return { status: 500, message: raw || fallback };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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
    const { totalLogs = 0, officeInside = 0, resInside = 0, pendingCount = 0 } = req.body || {};
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    const contents = `Provide a concise 3-bullet executive security briefing for SPM NIWAS campus based on today's live metrics: Total logs today: ${totalLogs}, Corporate Office inside: ${officeInside}, Residential Wing inside: ${resInside}, Pending gate approvals: ${pendingCount}. Keep each bullet sharp and actionable.`;

    const attempts = [
      { model: 'gemini-4-hydrogen', delayMs: 0, useLowThinking: true },
      { model: 'gemini-4-hydrogen', delayMs: 500, useLowThinking: true },
      { model: 'gemini-3.1-flash-lite', delayMs: 250, useLowThinking: false },
    ];

    let response;
    let lastErr: unknown = null;
    for (const attempt of attempts) {
      if (attempt.delayMs > 0) await sleep(attempt.delayMs);
      try {
        response = await ai.models.generateContent({
          model: attempt.model,
          contents,
          ...(attempt.useLowThinking
            ? { config: { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } }
            : {}),
        });
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        if (!isTransientOverloadError(err)) throw err;
      }
    }
    if (!response && lastErr) throw lastErr;

    res.status(200).json({ text: (response?.text ?? '').trim() });
  } catch (err) {
    const formatted = formatGeminiError(err, 'Failed to generate security briefing.');
    res.status(formatted.status).json({ error: formatted.message });
  }
}
