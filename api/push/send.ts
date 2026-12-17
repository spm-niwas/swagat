import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import webpush from 'web-push';

const { sendNotification, setVapidDetails } = webpush;

interface VercelReq {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?:
    | string
    | {
        subscriptions?: Array<{
          endpoint?: string;
          p256dh?: string;
          auth?: string;
        }>;
        title?: string;
        body?: string;
        url?: string;
        tag?: string;
        appName?: string;
      };
}

interface VercelRes {
  status: (code: number) => VercelRes;
  json: (data: unknown) => void;
}

const FALLBACK_FIREBASE_PROJECT_ID = 'gen-lang-client-0633855879';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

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

function getFirebaseProjectId(): string {
  try {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    if (parsed.projectId) return parsed.projectId.trim();
  } catch {
    // fallback to env or configured projectId
  }
  return (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    FALLBACK_FIREBASE_PROJECT_ID
  ).trim();
}

async function getGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && cachedCerts.expiresAt > now) {
    return cachedCerts.certs;
  }
  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase auth certificates (${res.status}).`);
  }
  const certs = (await res.json()) as Record<string, string>;
  const cc = res.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = {
    certs,
    expiresAt: now + Math.max(60, maxAgeSec) * 1000,
  };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const jsonStr = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(jsonStr) as T;
}

async function verifyFirebaseIdToken(
  token: string,
  projectId: string
): Promise<{ uid: string; email_verified?: boolean }> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Invalid JWT header.');
  }

  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email_verified?: boolean;
  }>(payloadB64);

  const nowSec = Math.floor(Date.now() / 1000);
  if (
    payload.aud !== projectId ||
    payload.iss !== `https://securetoken.google.com/${projectId}` ||
    !payload.sub ||
    payload.sub.length > 128 ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec ||
    typeof payload.iat !== 'number' ||
    payload.iat > nowSec + 300 ||
    (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300)
  ) {
    throw new Error('Invalid or expired Firebase ID token claims.');
  }

  let certs = await getGooglePublicCerts(false);
  let cert = certs[header.kid];
  if (!cert) {
    certs = await getGooglePublicCerts(true);
    cert = certs[header.kid];
  }
  if (!cert) {
    throw new Error('Signing certificate not found.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signature = Buffer.from(sigB64, 'base64url');
  if (!verifier.verify(cert, signature)) {
    throw new Error('Invalid Firebase ID token signature.');
  }

  return {
    uid: payload.sub,
    email_verified: payload.email_verified,
  };
}

function isTrustedPushEndpoint(endpoint: string): boolean {
  if (!endpoint || endpoint.length < 20 || endpoint.length > 1000) return false;
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'fcm.googleapis.com' ||
      host === 'updates.push.services.mozilla.com' ||
      host === 'web.push.apple.com' ||
      /^[a-z0-9-]+\.notify\.windows\.com$/i.test(host)
    );
  } catch {
    return false;
  }
}

export default async function handler(req: VercelReq, res: VercelRes) {
  try {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }

    const rawAuth = req.headers?.authorization || req.headers?.Authorization;
    const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match?.[1]) {
      res.status(401).json({ error: 'Missing Authorization Bearer token.' });
      return;
    }

    try {
      const decoded = await verifyFirebaseIdToken(match[1].trim(), getFirebaseProjectId());
      if (decoded.email_verified === false) {
        res.status(403).json({ error: 'Verified Google email required.' });
        return;
      }
    } catch {
      res.status(401).json({ error: 'Invalid or expired authentication token.' });
      return;
    }

    const publicKey = normalizeVapidKey(process.env.VAPID_PUBLIC_KEY);
    const privateKey = normalizeVapidKey(process.env.VAPID_PRIVATE_KEY);
    const subject = normalizeVapidSubject(process.env.VAPID_SUBJECT);

    if (!publicKey || !privateKey) {
      res.status(200).json({
        ok: false,
        configured: false,
        sent: 0,
        failed: 0,
        staleEndpoints: [],
      });
      return;
    }

    let body: Exclude<NonNullable<VercelReq['body']>, string> = {};
    if (typeof req.body === 'string') {
      try {
        body = JSON.parse(req.body) as Exclude<NonNullable<VercelReq['body']>, string>;
      } catch {
        body = {};
      }
    } else if (req.body && typeof req.body === 'object') {
      body = req.body;
    }

    const rawSubs = Array.isArray(body.subscriptions) ? body.subscriptions.slice(0, 50) : [];
    const validSubs = rawSubs.filter(
      (s) =>
        s &&
        typeof s.endpoint === 'string' &&
        isTrustedPushEndpoint(s.endpoint) &&
        typeof s.p256dh === 'string' &&
        s.p256dh.length >= 10 &&
        s.p256dh.length <= 300 &&
        typeof s.auth === 'string' &&
        s.auth.length >= 8 &&
        s.auth.length <= 200
    );

    if (validSubs.length === 0) {
      res.status(200).json({
        ok: true,
        configured: true,
        sent: 0,
        failed: 0,
        staleEndpoints: [],
      });
      return;
    }

    try {
      setVapidDetails(subject, publicKey, privateKey);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Invalid VAPID key format.';
      res.status(400).json({
        ok: false,
        configured: false,
        sent: 0,
        failed: validSubs.length,
        staleEndpoints: [],
        error: `Invalid VAPID setup: ${msg}`,
      });
      return;
    }

    const safeAppName = String(body.appName || 'Swagat').trim().slice(0, 60) || 'Swagat';
    const safeTitle = String(body.title || `${safeAppName} Gate Alert`).trim().slice(0, 100);
    const safeBody = String(body.body || 'New activity at SPM NIWAS Main Gate.')
      .trim()
      .slice(0, 240);
    const safeUrl =
      typeof body.url === 'string' && body.url.startsWith('/') && !body.url.startsWith('//')
        ? body.url.slice(0, 120)
        : '/';
    const safeTag =
      String(body.tag || 'swagat-gate-alert')
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 64) || 'swagat-gate-alert';

    const payloadJson = JSON.stringify({
      appName: safeAppName,
      title: safeTitle,
      body: safeBody,
      url: safeUrl,
      tag: safeTag,
      requireInteraction: true,
      timestamp: Date.now(),
    });

    let sent = 0;
    let failed = 0;
    let lastError = '';
    const staleEndpoints: string[] = [];

    await Promise.allSettled(
      validSubs.map(async (sub) => {
        try {
          await sendNotification(
            {
              endpoint: sub.endpoint!,
              keys: {
                p256dh: sub.p256dh!,
                auth: sub.auth!,
              },
            },
            payloadJson,
            {
              TTL: 300,
              urgency: 'high',
              vapidDetails: { subject, publicKey, privateKey },
            }
          );
          sent++;
        } catch (err: unknown) {
          failed++;
          const pushErr = err as { statusCode?: number; body?: string; message?: string };
          const statusCode = pushErr?.statusCode;
          if (statusCode === 404 || statusCode === 410) {
            staleEndpoints.push(sub.endpoint!);
          }
          const detail = String(pushErr?.body || pushErr?.message || '').trim().slice(0, 140);
          lastError = statusCode
            ? `Push ${statusCode}${detail ? `: ${detail}` : ''}`
            : detail || 'Push failed';
        }
      })
    );

    res.status(200).json({
      ok: sent > 0,
      configured: true,
      sent,
      failed,
      staleEndpoints,
      ...(sent === 0 && lastError ? { error: lastError } : {}),
    });
  } catch (err: unknown) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Unexpected push server error.',
    });
  }
}
