import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

interface VercelReq {
  method?: string;
  body?: { base64Data?: string; mimeType?: string };
}

interface VercelRes {
  status: (code: number) => VercelRes;
  json: (data: unknown) => void;
}

const VALID_VISITOR_TYPES = new Set([
  'Personal Guest',
  'Official Visitor',
  'Delivery',
  'Cab / Taxi',
  'Domestic Help',
  'Service / Vendor',
]);

function normalizeIndianMobile(raw: unknown): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length >= 10) {
    const tail = digits.slice(-10);
    if (/^[6-9]\d{9}$/.test(tail)) return tail;
  }
  return '';
}

function sanitizeMaskedIdProof(raw: unknown): string {
  const text = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!text) return '';
  const masked = text.replace(/\b[A-Z0-9]{5,}(?:[\s-][A-Z0-9]{2,}){0,3}\b/gi, (match) => {
    const compact = match.replace(/[\s-]/g, '');
    if (compact.length >= 6 && /\d/.test(compact)) {
      return `•••• ${compact.slice(-4)}`;
    }
    return match;
  });
  return masked.slice(0, 60);
}

function isTransientOverloadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /503|429|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded|try again later/i.test(msg);
}

function formatGeminiError(err: unknown, fallback: string): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err || '');
  let code = 500;
  let parsedMsg = raw;

  if (raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { error?: { code?: number; message?: string; status?: string } };
      if (parsed?.error?.code) code = parsed.error.code;
      if (parsed?.error?.message) parsedMsg = parsed.error.message;
    } catch {
      // ignore non-JSON
    }
  }

  if (code === 503 || /503|UNAVAILABLE|high demand|overloaded/i.test(raw)) {
    return {
      status: 503,
      message: 'AI Scanner is temporarily busy due to high demand. Please tap AI Scan again in a few seconds.',
    };
  }
  if (code === 429 || /429|RESOURCE_EXHAUSTED/i.test(raw)) {
    return {
      status: 429,
      message: 'AI Scanner rate limit reached right now. Please wait a moment and try again.',
    };
  }
  return { status: 500, message: parsedMsg || fallback };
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
    const { base64Data, mimeType } = req.body || {};
    if (!base64Data) {
      res.status(400).json({ error: 'Missing image payload.' });
      return;
    }
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const contents = {
      parts: [
        {
          inlineData: {
            mimeType: mimeType || 'image/jpeg',
            data: base64Data,
          },
        },
        {
          text:
            'Analyze this gate visitor photo (Indian ID card, corporate badge, visiting card, delivery uniform/bag, or vehicle number plate) and extract: ' +
            '(1) name: visitor full name if readable, else empty string. ' +
            '(2) phone: 10-digit Indian mobile number if printed (e.g. on a visiting/business card or badge), else empty string. ' +
            '(3) vehicle: Indian vehicle registration plate if visible, else empty string. ' +
            '(4) visitorType: one of "Personal Guest", "Official Visitor", "Delivery", "Cab / Taxi", "Domestic Help", or "Service / Vendor" ONLY when clearly indicated by a uniform, delivery bag, cab plate/sticker, or company badge; else empty string. ' +
            '(5) idProof: short masked summary if an ID card or company badge is shown, such as "Aadhaar •••• 1234", "PAN •••• 567F", "DL •••• 8910", "Voter ID •••• 4321", "Passport •••• 7890", or "Company ID · <Company>". NEVER output full Aadhaar/PAN/DL/Passport numbers—mask all digits/characters except the last 4. Return empty string if no ID card is visible.',
        },
      ],
    };

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: 'Visitor full name if visible, else empty string' },
        phone: { type: Type.STRING, description: '10-digit Indian mobile number if printed, else empty string' },
        vehicle: { type: Type.STRING, description: 'Vehicle registration plate if visible, else empty string' },
        visitorType: { type: Type.STRING, description: 'Suggested visitor category if clearly indicated, else empty string' },
        idProof: { type: Type.STRING, description: 'Masked ID summary with last 4 chars only, else empty string' },
      },
    };

    const attempts: Array<{ model: string; delayMs: number; useLowThinking: boolean }> = [
      { model: 'gemini-4-hydrogen', delayMs: 0, useLowThinking: true },
      { model: 'gemini-4-hydrogen', delayMs: 600, useLowThinking: true },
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
          config: {
            responseMimeType: 'application/json',
            responseSchema,
            ...(attempt.useLowThinking
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
          },
        });
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        if (!isTransientOverloadError(err)) throw err;
      }
    }
    if (!response && lastErr) throw lastErr;

    const parsed = JSON.parse((response?.text ?? '{}').trim());
    const rawType = String(parsed.visitorType || '').trim();
    res.status(200).json({
      name: String(parsed.name || '').trim().slice(0, 100),
      phone: normalizeIndianMobile(parsed.phone),
      vehicle: String(parsed.vehicle || '').trim().toUpperCase().slice(0, 30),
      visitorType: VALID_VISITOR_TYPES.has(rawType) ? rawType : '',
      idProof: sanitizeMaskedIdProof(parsed.idProof),
    });
  } catch (err) {
    const formatted = formatGeminiError(err, 'Failed to analyze image with Gemini AI.');
    res.status(formatted.status).json({ error: formatted.message });
  }
}
