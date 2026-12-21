import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, type GenerateContentParameters } from '@google/genai';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import webpush from 'web-push';

const { sendNotification, setVapidDetails } = webpush;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const SUPERADMIN_EMAIL = 'director@spmniwas.in';
const DATA_DIR = path.resolve(__dirname, '.data');
const DB_FILE = path.join(DATA_DIR, 'swagat-db.json');

interface DirectoryEntry {
  id: string;
  zone: 'SUPERADMIN' | 'GUARD' | 'OFFICE' | 'RESIDENTIAL' | 'ADMIN';
  unit: string;
  name: string;
  email?: string;
  phone: string;
  primaryHostUid?: string;
  primaryHostDirectoryId?: string;
  isFamilyMember?: boolean;
  isPrimaryHost?: boolean;
}

interface VisitorRecord {
  id: string;
  visitorName: string;
  visitorPhone: string;
  visitorType: string;
  zone: 'OFFICE' | 'RESIDENTIAL';
  destination: string;
  hostPhone?: string;
  hostEmails?: string[];
  vehicleNumber: string;
  idProof?: string;
  entrySource?: 'WALK_IN' | 'PRE_APPROVED';
  passCode: string;
  status: 'PENDING' | 'PRE_APPROVED' | 'APPROVED' | 'DENIED' | 'CHECKED_OUT';
  createdAt: number;
  updatedAt?: number;
  checkedInAt?: number;
  checkedOutAt?: number;
  timeLabel: string;
}

interface GeofenceConfig {
  enabled: boolean;
  lat: number | null;
  lng: number | null;
  radiusMeters: number;
}

interface DatabaseSchema {
  visitors: VisitorRecord[];
  directory: DirectoryEntry[];
  housingUnits: string[];
  geofence: GeofenceConfig;
  branding: { appName: string; logoDataUrl: string };
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d
    .toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })
    .replace(/\b(am|pm)\b/i, (m) => m.toUpperCase());
}

function normalizePhone(raw: string): string {
  if (!raw) return '';
  let digits = String(raw).replace(/\D/g, '');
  if (digits.length > 10 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits.slice(0, 10);
}

function createSeedDatabase(): DatabaseSchema {
  const now = Date.now();
  return {
    directory: [
      { id: 'dir_guard_1', zone: 'GUARD', unit: 'Main Gate', name: 'Ramesh Singh', email: 'ramesh.guard@spmniwas.in', phone: '9000000001' },
      { id: 'dir_1', zone: 'OFFICE', unit: 'IT Dept (Floor 2)', name: 'Rahul Sharma', email: 'rahul.sharma@spmniwas.in', phone: '9876543210' },
      { id: 'dir_5', zone: 'RESIDENTIAL', unit: 'Flat A-402', name: 'Rahul Sharma', email: 'rahul.sharma@spmniwas.in', phone: '9876543210', isPrimaryHost: true },
      { id: 'dir_2', zone: 'OFFICE', unit: 'HR & Admin (Floor 1)', name: 'Priya Nair', email: 'priya.nair@spmniwas.in', phone: '9822233344' },
      { id: 'dir_3', zone: 'OFFICE', unit: 'Finance Wing (Floor 3)', name: 'Amitabh Roy', email: 'amitabh.roy@spmniwas.in', phone: '9833344455' },
      { id: 'dir_4', zone: 'OFFICE', unit: 'Executive Lounge', name: 'Reception', email: 'reception@spmniwas.in', phone: '9844455566' },
      { id: 'dir_6', zone: 'RESIDENTIAL', unit: 'Flat B-105', name: 'Dr. Anita Sen', email: 'anita.sen@spmniwas.in', phone: '9811122233', isPrimaryHost: true },
      { id: 'dir_7', zone: 'RESIDENTIAL', unit: 'Flat A-201', name: 'K. Subramanian', email: 'k.subramanian@spmniwas.in', phone: '9855566677', isPrimaryHost: true },
      { id: 'dir_8', zone: 'RESIDENTIAL', unit: 'Flat B-304', name: 'Neha Kapoor', email: 'neha.kapoor@spmniwas.in', phone: '9866677788', isPrimaryHost: true },
    ],
    visitors: [
      {
        id: 'vis_1',
        visitorName: 'Arjun Malhotra',
        visitorPhone: '98765 43210',
        visitorType: 'Official Visitor',
        zone: 'OFFICE',
        destination: 'IT Dept (Floor 2) - Rahul Sharma',
        vehicleNumber: 'WB 02 AN 4512',
        passCode: '7391',
        status: 'PENDING',
        createdAt: now - 120000,
        timeLabel: formatTime(now - 120000),
      },
      {
        id: 'vis_2',
        visitorName: 'Zomato Delivery',
        visitorPhone: '91234 56789',
        visitorType: 'Delivery',
        zone: 'RESIDENTIAL',
        destination: 'Flat A-402 - Rahul Sharma',
        vehicleNumber: 'WB 06 K 8821',
        passCode: '2050',
        status: 'PRE_APPROVED',
        createdAt: now - 300000,
        timeLabel: formatTime(now - 300000),
      },
      {
        id: 'vis_3',
        visitorName: 'Meera Krishnan',
        visitorPhone: '99887 76655',
        visitorType: 'Personal Guest',
        zone: 'RESIDENTIAL',
        destination: 'Flat B-105 - Dr. Anita Sen',
        vehicleNumber: '',
        passCode: '5140',
        status: 'APPROVED',
        createdAt: now - 900000,
        checkedInAt: now - 900000,
        timeLabel: formatTime(now - 900000),
      },
    ],
    housingUnits: ['Flat A-201', 'Flat A-402', 'Flat B-105', 'Flat B-304'],
    geofence: {
      enabled: false,
      lat: null,
      lng: null,
      radiusMeters: 100,
    },
    branding: {
      appName: 'Swagat',
      logoDataUrl: '',
    },
  };
}

function loadDatabase(): DatabaseSchema {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(DB_FILE)) {
      const seed = createSeedDatabase();
      fs.writeFileSync(DB_FILE, JSON.stringify(seed, null, 2), 'utf8');
      return seed;
    }
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as DatabaseSchema;
    if (!Array.isArray(parsed.directory) || !Array.isArray(parsed.visitors)) {
      const seed = createSeedDatabase();
      fs.writeFileSync(DB_FILE, JSON.stringify(seed, null, 2), 'utf8');
      return seed;
    }
    parsed.branding = {
      appName:
        String(parsed.branding?.appName || '')
          .trim()
          .replace(/\s+/g, ' ')
          .slice(0, 60) || 'Swagat',
      logoDataUrl: String(parsed.branding?.logoDataUrl || ''),
    };
    parsed.directory = parsed.directory.filter(
      (d) =>
        d.zone !== 'SUPERADMIN' &&
        (d.email || '').toLowerCase() !== SUPERADMIN_EMAIL &&
        !(d.zone === 'ADMIN' && !d.email)
    );
    if (!Array.isArray(parsed.housingUnits)) {
      const seen = new Set<string>();
      const derived: string[] = [];
      for (const entry of parsed.directory) {
        if (entry.zone === 'RESIDENTIAL' && entry.unit.trim()) {
          const key = entry.unit.trim().toLowerCase();
          if (!seen.has(key)) {
            seen.add(key);
            derived.push(entry.unit.trim());
          }
        }
      }
      parsed.housingUnits = derived.sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
      );
    }
    return parsed;
  } catch {
    return createSeedDatabase();
  }
}

let dbState: DatabaseSchema = loadDatabase();
const sseClients = new Set<Response>();

function persistAndBroadcast(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(DB_FILE, JSON.stringify(dbState, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to persist database:', err);
  }
  const payload = `data: ${JSON.stringify(dbState)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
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
    return {
      status: 504,
      message: 'AI service took too long to respond. Please try again.',
    };
  }
  if (/503|UNAVAILABLE|high demand|overloaded/i.test(raw)) {
    return {
      status: 503,
      message: 'AI service is temporarily busy due to high demand. Please try again in a few seconds.',
    };
  }
  if (/429|RESOURCE_EXHAUSTED/i.test(raw)) {
    return {
      status: 429,
      message: 'AI rate limit reached right now. Please wait a moment and try again.',
    };
  }
  if (raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { error?: { message?: string } };
      if (parsed?.error?.message) return { status: 500, message: parsed.error.message };
    } catch {
      // ignore non-JSON
    }
  }
  return { status: 500, message: raw || fallback };
}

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

async function generateWithFallback(
  ai: GoogleGenAI,
  params: Omit<GenerateContentParameters, 'model'>
) {
  const attempts: Array<{ model: string; delayMs: number; timeoutMs: number; useLowThinking: boolean }> = [
    { model: 'gemini-4-hydrogen', delayMs: 0, timeoutMs: 4500, useLowThinking: true },
    { model: 'gemini-3.1-flash-lite', delayMs: 150, timeoutMs: 4000, useLowThinking: false },
    { model: 'gemini-4-hydrogen', delayMs: 250, timeoutMs: 4500, useLowThinking: true },
  ];
  let lastErr: unknown = null;
  for (const attempt of attempts) {
    if (attempt.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, attempt.delayMs));
    }
    try {
      return await withTimeout(
        ai.models.generateContent({
          ...params,
          model: attempt.model,
          config: {
            ...(params.config || {}),
            ...(attempt.useLowThinking
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
          },
        }),
        attempt.timeoutMs,
        attempt.model
      );
    } catch (err) {
      lastErr = err;
      if (!isTransientOrTimeoutError(err)) throw err;
    }
  }
  throw lastErr;
}

const FALLBACK_FIREBASE_PROJECT_ID = 'gen-lang-client-0633855879';

function getFirebaseProjectId(): string {
  try {
    const raw = fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8');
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

function getFirebaseAdminAuth() {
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  // Live SSE sync stream
  app.get('/api/events', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    res.write(`data: ${JSON.stringify(dbState)}\n\n`);
    sseClients.add(res);

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  // Full state endpoint
  app.get('/api/state', (_req: Request, res: Response) => {
    res.json(dbState);
  });

  // Visitors CRUD
  app.post('/api/visitors', (req: Request, res: Response) => {
    const body = req.body as Partial<VisitorRecord>;
    if (!body.visitorName || !body.destination || !body.zone) {
      res.status(400).json({ error: 'Missing visitorName, destination, or zone.' });
      return;
    }
    const now = Date.now();
    const record: VisitorRecord = {
      id: `vis_${now}_${Math.random().toString(36).slice(2, 7)}`,
      visitorName: String(body.visitorName).trim(),
      visitorPhone: String(body.visitorPhone || 'Pre-Approved').trim(),
      visitorType: String(body.visitorType || 'Personal Guest'),
      zone: body.zone === 'RESIDENTIAL' ? 'RESIDENTIAL' : 'OFFICE',
      destination: String(body.destination).trim(),
      hostPhone: body.hostPhone ? String(body.hostPhone) : '',
      hostEmails: Array.isArray(body.hostEmails) ? body.hostEmails.map(String) : undefined,
      vehicleNumber: String(body.vehicleNumber || '').trim().toUpperCase(),
      idProof: body.idProof ? String(body.idProof).trim().slice(0, 60) : '',
      ...(body.entrySource === 'WALK_IN' || body.entrySource === 'PRE_APPROVED'
        ? { entrySource: body.entrySource }
        : {}),
      passCode: String(body.passCode || Math.floor(1000 + Math.random() * 9000)),
      status: body.status || 'PENDING',
      createdAt: body.createdAt || now,
      updatedAt: body.createdAt || now,
      timeLabel: body.timeLabel || formatTime(now),
    };
    dbState.visitors.unshift(record);
    persistAndBroadcast();
    res.status(201).json(record);
  });

  app.patch('/api/visitors/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    const { status, passCode } = req.body as {
      status?: VisitorRecord['status'];
      passCode?: string;
    };
    const idx = dbState.visitors.findIndex((v) => v.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Visitor not found.' });
      return;
    }
    const existing = dbState.visitors[idx];
    if (existing.status === 'PRE_APPROVED' && status === 'APPROVED') {
      if (!passCode || String(passCode).trim() !== String(existing.passCode || '').trim()) {
        res.status(403).json({ error: 'Valid 4-digit guest PIN required to check in.' });
        return;
      }
    }
    if (status) {
      const now = Date.now();
      dbState.visitors[idx] = {
        ...existing,
        status,
        ...(status === 'APPROVED' && existing.status !== 'APPROVED'
          ? { checkedInAt: now }
          : {}),
        ...(status === 'CHECKED_OUT' ? { checkedOutAt: now } : {}),
        updatedAt: now,
      };
      persistAndBroadcast();
    }
    res.json(dbState.visitors[idx]);
  });

  app.post('/api/visitors/prune', (req: Request, res: Response) => {
    const { ids } = req.body as { ids?: string[] };
    const idSet = new Set(Array.isArray(ids) ? ids.map(String) : []);
    if (idSet.size === 0) {
      res.json({ ok: true, deleted: 0 });
      return;
    }
    const before = dbState.visitors.length;
    dbState.visitors = dbState.visitors.filter((v) => !idSet.has(v.id));
    const deleted = before - dbState.visitors.length;
    if (deleted > 0) {
      persistAndBroadcast();
    }
    res.json({ ok: true, deleted });
  });

  // Directory CRUD
  app.post('/api/directory', (req: Request, res: Response) => {
    const body = req.body as { entries?: Array<Omit<DirectoryEntry, 'id'> & { id?: string }> };
    const items = Array.isArray(body.entries)
      ? body.entries
      : [req.body as Omit<DirectoryEntry, 'id'> & { id?: string }];
    const created: DirectoryEntry[] = [];
    for (const item of items) {
      if (!item || item.zone === 'SUPERADMIN' || !item.name || !item.zone) continue;
      const isAdminEntry = item.zone === 'ADMIN';
      if (isAdminEntry && !item.email) continue;
      if (!isAdminEntry && !item.email && !item.phone) continue;

      const cleanEmail = item.email ? String(item.email).trim().toLowerCase() : undefined;
      const cleanUnit = String(item.unit || '').trim();

      if (item.zone === 'RESIDENTIAL' && item.isFamilyMember) {
        const existingFamily = dbState.directory.filter((d) => {
          if (d.zone !== 'RESIDENTIAL' || !d.isFamilyMember) return false;
          if (item.primaryHostUid && d.primaryHostUid) {
            return d.primaryHostUid === item.primaryHostUid;
          }
          if (item.primaryHostDirectoryId && d.primaryHostDirectoryId) {
            return d.primaryHostDirectoryId === item.primaryHostDirectoryId;
          }
          return d.unit.trim().toLowerCase() === cleanUnit.toLowerCase();
        });
        const uniqueKeys = new Set(
          existingFamily.map((d) => (d.email || d.phone || d.id).trim().toLowerCase())
        );
        const candidateKey = (cleanEmail || normalizePhone(String(item.phone || '')) || '').toLowerCase();
        if (uniqueKeys.size >= 2 && (!candidateKey || !uniqueKeys.has(candidateKey))) {
          res.status(400).json({ error: 'One host can add only up to 2 family members.' });
          return;
        }
      }

      const requestedId = typeof item.id === 'string' ? item.id.trim() : '';
      const entryId =
        requestedId && /^[a-zA-Z0-9_-]{1,128}$/.test(requestedId)
          ? requestedId
          : `dir_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      const entry: DirectoryEntry = {
        id: entryId,
        zone: item.zone,
        unit: cleanUnit,
        name: String(item.name).trim(),
        email: cleanEmail,
        phone: isAdminEntry ? '' : normalizePhone(String(item.phone || '')) || String(item.phone || ''),
        ...(item.primaryHostUid ? { primaryHostUid: String(item.primaryHostUid) } : {}),
        ...(item.primaryHostDirectoryId
          ? { primaryHostDirectoryId: String(item.primaryHostDirectoryId) }
          : {}),
        isFamilyMember: Boolean(item.isFamilyMember),
        isPrimaryHost: Boolean(item.isPrimaryHost),
      };
      dbState.directory.unshift(entry);
      created.push(entry);
    }
    dbState.directory.sort((a, b) => a.unit.localeCompare(b.unit));
    persistAndBroadcast();
    res.status(201).json({ created });
  });

  app.patch('/api/directory/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    const idx = dbState.directory.findIndex((d) => d.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Directory entry not found.' });
      return;
    }
    const patch = req.body as Partial<DirectoryEntry>;
    dbState.directory[idx] = {
      ...dbState.directory[idx],
      ...patch,
      email: patch.email !== undefined ? String(patch.email).trim().toLowerCase() : dbState.directory[idx].email,
      phone: patch.phone !== undefined ? normalizePhone(patch.phone) || patch.phone : dbState.directory[idx].phone,
    };
    persistAndBroadcast();
    res.json(dbState.directory[idx]);
  });

  app.delete('/api/directory/by-user', (req: Request, res: Response) => {
    const cleanEmail = String(req.query.email || '').trim().toLowerCase();
    const cleanPhone = normalizePhone(String(req.query.phone || ''));
    const targetId = String(req.query.id || '').trim();
    dbState.directory = dbState.directory.filter((d) => {
      if (d.zone === 'SUPERADMIN' || d.zone === 'ADMIN') return true;
      const docEmail = (d.email || '').trim().toLowerCase();
      const docPhone = normalizePhone(d.phone);
      const matched =
        (cleanEmail && docEmail === cleanEmail) ||
        (!cleanEmail && cleanPhone && docPhone === cleanPhone) ||
        (targetId && d.id === targetId);
      return !matched;
    });
    persistAndBroadcast();
    res.json({ ok: true });
  });

  app.delete('/api/directory/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    const target = dbState.directory.find((d) => d.id === id);
    if (!target) {
      res.status(404).json({ error: 'Directory entry not found.' });
      return;
    }
    if (target.zone === 'SUPERADMIN') {
      res.status(403).json({ error: 'Super Admin account cannot be deleted.' });
      return;
    }
    dbState.directory = dbState.directory.filter((d) => d.id !== id);
    persistAndBroadcast();
    res.json({ ok: true });
  });

  // Housing Units CRUD
  app.post('/api/housing-units', (req: Request, res: Response) => {
    const body = req.body as { units?: string[]; unitsText?: string };
    const rawItems = Array.isArray(body.units)
      ? body.units
      : String(body.unitsText || '').split(',');
    const existingKeys = new Set(dbState.housingUnits.map((u) => u.trim().toLowerCase()));
    const added: string[] = [];

    for (const raw of rawItems) {
      const cleaned = String(raw || '').trim().replace(/\s+/g, ' ');
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (existingKeys.has(key)) continue;
      existingKeys.add(key);
      dbState.housingUnits.push(cleaned);
      added.push(cleaned);
    }

    dbState.housingUnits.sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
    );
    persistAndBroadcast();
    res.status(201).json({ added, housingUnits: dbState.housingUnits });
  });

  app.delete('/api/housing-units/:unit', (req: Request, res: Response) => {
    const target = decodeURIComponent(String(req.params.unit || '')).trim().toLowerCase();
    dbState.housingUnits = dbState.housingUnits.filter(
      (u) => u.trim().toLowerCase() !== target
    );
    persistAndBroadcast();
    res.json({ ok: true, housingUnits: dbState.housingUnits });
  });

  // Settings endpoints
  app.put('/api/settings/branding', (req: Request, res: Response) => {
    const { logoDataUrl, appName } = req.body as { logoDataUrl?: string; appName?: string };
    const nextName =
      appName !== undefined
        ? String(appName).trim().replace(/\s+/g, ' ').slice(0, 60) || 'Swagat'
        : dbState.branding.appName || 'Swagat';
    const nextLogo =
      logoDataUrl !== undefined ? String(logoDataUrl || '') : dbState.branding.logoDataUrl || '';
    dbState.branding = { appName: nextName, logoDataUrl: nextLogo };
    persistAndBroadcast();
    res.json(dbState.branding);
  });

  app.put('/api/settings/geofence', (req: Request, res: Response) => {
    const body = req.body as Partial<GeofenceConfig>;
    dbState.geofence = {
      enabled: Boolean(body.enabled),
      lat: typeof body.lat === 'number' ? body.lat : null,
      lng: typeof body.lng === 'number' ? body.lng : null,
      radiusMeters: typeof body.radiusMeters === 'number' ? body.radiusMeters : 100,
    };
    persistAndBroadcast();
    res.json(dbState.geofence);
  });

  app.delete('/api/admin/reset-all', (_req: Request, res: Response) => {
    dbState = {
      visitors: [],
      directory: [],
      housingUnits: [],
      geofence: {
        enabled: false,
        lat: null,
        lng: null,
        radiusMeters: 100,
      },
      branding: {
        appName: 'Swagat',
        logoDataUrl: '',
      },
    };
    persistAndBroadcast();
    res.json({ ok: true });
  });

  // Server-side Gemini AI endpoints (@google/genai)
  app.post('/api/gemini/invite', async (req: Request, res: Response) => {
    try {
      const { guestName, destination, otp, note, appName } = req.body as {
        guestName?: string;
        destination?: string;
        otp?: string;
        note?: string;
        appName?: string;
      };
      const cleanAppName = String(appName || dbState.branding.appName || 'Swagat')
        .trim()
        .slice(0, 60);
      const ai = getGeminiClient();
      const response = await generateWithFallback(ai, {
        contents: `Write a warm, polite 2-sentence WhatsApp gate pass invitation via ${cleanAppName} for ${guestName || 'Guest'} visiting ${destination || 'SPM NIWAS'} at SPM NIWAS. Gate OTP is *${otp || '0000'}*. ${note ? 'Additional note: ' + note : ''}`,
      });
      res.json({ text: (response.text ?? '').trim() });
    } catch (err) {
      const formatted = formatGeminiError(err, 'Failed to generate invite.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/gemini/briefing', async (req: Request, res: Response) => {
    try {
      const {
        totalLogs = 0,
        todayLogs,
        officeInside = 0,
        resInside = 0,
        pendingCount = 0,
        preApprovedCount = 0,
      } = req.body as {
        totalLogs?: number;
        todayLogs?: number;
        officeInside?: number;
        resInside?: number;
        pendingCount?: number;
        preApprovedCount?: number;
      };
      const effectiveTodayLogs = typeof todayLogs === 'number' ? todayLogs : totalLogs;
      const ai = getGeminiClient();
      const response = await generateWithFallback(ai, {
        contents: `Provide a concise 3-bullet executive security briefing for SPM NIWAS campus using these live metrics: Today's gate entries: ${effectiveTodayLogs} (${totalLogs} total records), Corporate Office visitors inside now: ${officeInside}, Residential Wing visitors inside now: ${resInside}, Pending walk-in approvals: ${pendingCount}, Upcoming pre-approved passes: ${preApprovedCount}. Rules: plain text only (no Markdown, no ** bold, no * bullets, no intro line). Start each of the 3 lines with "• " and keep total length under 70 words.`,
      });
      res.json({ text: cleanPlainBriefing(response.text ?? '') });
    } catch (err) {
      const formatted = formatGeminiError(err, 'Failed to generate security briefing.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  const cleanPushEnv = (v?: string) => (v || '').trim().replace(/^["']|["']$/g, '').trim();
  const normalizePushKey = (v?: string) =>
    cleanPushEnv(v).replace(/\s+/g, '').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  const normalizePushSubject = (v?: string) => {
    const raw = cleanPushEnv(v);
    if (!raw) return 'mailto:director@spmniwas.in';
    if (/^(mailto:|https?:\/\/)/i.test(raw)) return raw;
    if (raw.includes('@')) return `mailto:${raw}`;
    return `https://${raw}`;
  };

  // Web Push endpoints (VAPID public config + authenticated dispatch)
  app.get('/api/push/config', (_req: Request, res: Response) => {
    const publicKey = normalizePushKey(process.env.VAPID_PUBLIC_KEY);
    const privateKey = normalizePushKey(process.env.VAPID_PRIVATE_KEY);
    const subject = normalizePushSubject(process.env.VAPID_SUBJECT);
    if (!publicKey || !privateKey) {
      res.json({
        configured: false,
        publicKey: '',
      });
      return;
    }
    try {
      setVapidDetails(subject, publicKey, privateKey);
      res.json({
        configured: true,
        publicKey,
      });
    } catch (err: unknown) {
      res.json({
        configured: false,
        publicKey: '',
        error: err instanceof Error ? err.message : 'Invalid VAPID configuration.',
      });
    }
  });

  app.post('/api/push/send', async (req: Request, res: Response) => {
    try {
      const authHeader = String(req.headers.authorization || '');
      const match = authHeader.match(/^Bearer\s+(.+)$/i);
      if (!match?.[1]) {
        res.status(401).json({ error: 'Missing Authorization Bearer token.' });
        return;
      }

      try {
        const decoded = await getFirebaseAdminAuth().verifyIdToken(match[1].trim());
        if (decoded.email_verified === false) {
          res.status(403).json({ error: 'Verified Google email required.' });
          return;
        }
      } catch {
        res.status(401).json({ error: 'Invalid or expired authentication token.' });
        return;
      }

      const publicKey = normalizePushKey(process.env.VAPID_PUBLIC_KEY);
      const privateKey = normalizePushKey(process.env.VAPID_PRIVATE_KEY);
      const subject = normalizePushSubject(process.env.VAPID_SUBJECT);

      if (!publicKey || !privateKey) {
        res.json({
          ok: false,
          configured: false,
          sent: 0,
          failed: 0,
          staleEndpoints: [],
        });
        return;
      }

      const body = (req.body || {}) as {
        subscriptions?: Array<{ endpoint?: string; p256dh?: string; auth?: string }>;
        title?: string;
        body?: string;
        url?: string;
        tag?: string;
      };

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
        res.json({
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

      const safeAppName =
        String((body as { appName?: string }).appName || dbState.branding.appName || 'Swagat')
          .trim()
          .slice(0, 60) || 'Swagat';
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

      res.json({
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
  });

  const httpServer = http.createServer(app);

  // Vite middleware in dev, static serving in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        allowedHosts: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Swagat SPM NIWAS server running at http://localhost:${PORT}`);
  });
}

startServer();
