import fs from 'fs';
import path from 'path';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { sendNotification, setVapidDetails } from 'web-push';

interface VercelReq {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: {
    subscriptions?: Array<{
      endpoint?: string;
      p256dh?: string;
      auth?: string;
    }>;
    title?: string;
    body?: string;
    url?: string;
    tag?: string;
  };
}

interface VercelRes {
  status: (code: number) => VercelRes;
  json: (data: unknown) => void;
}

const FALLBACK_FIREBASE_PROJECT_ID = 'gen-lang-client-0633855879';

function getFirebaseProjectId(): string {
  try {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    if (parsed.projectId) return parsed.projectId;
  } catch {
    // fallback to env or configured projectId
  }
  return (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    FALLBACK_FIREBASE_PROJECT_ID
  ).trim();
}

function getAdminAuth() {
  const projectId = getFirebaseProjectId();
  if (!projectId) {
    throw new Error('Firebase projectId is not configured.');
  }
  const app = getApps().length > 0 ? getApp() : initializeApp({ projectId });
  return getAuth(app);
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
    const decoded = await getAdminAuth().verifyIdToken(match[1].trim());
    if (decoded.email_verified === false) {
      res.status(403).json({ error: 'Verified Google email required.' });
      return;
    }
  } catch {
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
    return;
  }

  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'mailto:director@spmniwas.in').trim();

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

  const body = req.body || {};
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

  setVapidDetails(subject, publicKey, privateKey);

  const safeTitle = String(body.title || 'Swagat Gate Alert').trim().slice(0, 100);
  const safeBody = String(body.body || 'New activity at SPM NIWAS Main Gate.')
    .trim()
    .slice(0, 240);
  const safeUrl =
    typeof body.url === 'string' && body.url.startsWith('/') && !body.url.startsWith('//')
      ? body.url.slice(0, 120)
      : '/';
  const safeTag = String(body.tag || 'swagat-gate-alert')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64) || 'swagat-gate-alert';

  const payloadJson = JSON.stringify({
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
        const detail = String(pushErr?.body || pushErr?.message || '').trim().slice(0, 120);
        lastError = statusCode ? `Push ${statusCode}${detail ? `: ${detail}` : ''}` : detail || 'Push failed';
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
}
