interface VercelReq {
  method?: string;
}

interface VercelRes {
  status: (code: number) => VercelRes;
  json: (data: unknown) => void;
}

function cleanEnv(v?: string): string {
  return (v || '').trim().replace(/^["']|["']$/g, '').trim();
}

function normalizeVapidKey(v?: string): string {
  return cleanEnv(v).replace(/\s+/g, '').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function normalizeVapidSubject(v?: string): string {
  const raw = cleanEnv(v);
  if (!raw) return 'mailto:director@spmniwas.in';
  if (/^(mailto:|https?:\/\/)/i.test(raw)) return raw;
  if (raw.includes('@')) return `mailto:${raw}`;
  return `https://${raw}`;
}

function validateVapidInputs(
  subject: string,
  publicKey: string,
  privateKey: string
): string | null {
  try {
    const parsed = new URL(subject);
    if (parsed.protocol !== 'mailto:' && parsed.protocol !== 'https:') {
      return 'VAPID_SUBJECT must start with mailto: or https://';
    }
  } catch {
    return 'VAPID_SUBJECT must be a valid mailto: or https:// URL';
  }
  const base64UrlRe = /^[A-Za-z0-9_-]+$/;
  if (!base64UrlRe.test(publicKey) || Buffer.from(publicKey, 'base64url').length !== 65) {
    return 'VAPID_PUBLIC_KEY must decode to 65 bytes (URL-safe base64 without "=").';
  }
  if (!base64UrlRe.test(privateKey) || Buffer.from(privateKey, 'base64url').length !== 32) {
    return 'VAPID_PRIVATE_KEY must decode to 32 bytes (URL-safe base64 without "=").';
  }
  return null;
}

export default function handler(req: VercelReq, res: VercelRes) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const publicKey = normalizeVapidKey(process.env.VAPID_PUBLIC_KEY);
  const privateKey = normalizeVapidKey(process.env.VAPID_PRIVATE_KEY);
  const subject = normalizeVapidSubject(process.env.VAPID_SUBJECT);

  if (!publicKey || !privateKey) {
    res.status(200).json({
      configured: false,
      publicKey: '',
    });
    return;
  }

  const validationError = validateVapidInputs(subject, publicKey, privateKey);
  if (validationError) {
    res.status(200).json({
      configured: false,
      publicKey: '',
      error: validationError,
    });
    return;
  }

  res.status(200).json({
    configured: true,
    publicKey,
  });
}
