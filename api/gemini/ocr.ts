import { GoogleGenAI, Type } from '@google/genai';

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
  // Safeguard: mask any long alphanumeric/digit sequence so full Aadhaar/PAN/DL/Passport numbers are never stored
  const masked = text.replace(/\b[A-Z0-9]{5,}(?:[\s-][A-Z0-9]{2,}){0,3}\b/gi, (match) => {
    const compact = match.replace(/[\s-]/g, '');
    if (compact.length >= 6 && /\d/.test(compact)) {
      return `•••• ${compact.slice(-4)}`;
    }
    return match;
  });
  return masked.slice(0, 60);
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
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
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
      },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING, description: 'Visitor full name if visible, else empty string' },
            phone: { type: Type.STRING, description: '10-digit Indian mobile number if printed, else empty string' },
            vehicle: { type: Type.STRING, description: 'Vehicle registration plate if visible, else empty string' },
            visitorType: { type: Type.STRING, description: 'Suggested visitor category if clearly indicated, else empty string' },
            idProof: { type: Type.STRING, description: 'Masked ID summary with last 4 chars only, else empty string' },
          },
        },
      },
    });
    const parsed = JSON.parse((response.text ?? '{}').trim());
    const rawType = String(parsed.visitorType || '').trim();
    res.status(200).json({
      name: String(parsed.name || '').trim().slice(0, 100),
      phone: normalizeIndianMobile(parsed.phone),
      vehicle: String(parsed.vehicle || '').trim().toUpperCase().slice(0, 30),
      visitorType: VALID_VISITOR_TYPES.has(rawType) ? rawType : '',
      idProof: sanitizeMaskedIdProof(parsed.idProof),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to analyze image with Gemini AI.';
    res.status(500).json({ error: message });
  }
}
