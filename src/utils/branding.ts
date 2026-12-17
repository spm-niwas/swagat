import type { BrandingConfig } from '../types/swagat';

export const DEFAULT_APP_NAME = 'Swagat';
const BRANDING_STORAGE_KEY = 'swagat_branding_v1';

let activeManifestBlobUrl: string | null = null;
let applySeq = 0;

export function normalizeAppName(raw?: string | null): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 60);
  return cleaned || DEFAULT_APP_NAME;
}

export function getAppInitial(appName?: string | null): string {
  const clean = normalizeAppName(appName);
  return clean.charAt(0).toUpperCase() || 'S';
}

export function loadCachedBranding(): BrandingConfig {
  try {
    const raw = localStorage.getItem(BRANDING_STORAGE_KEY);
    if (!raw) return { appName: DEFAULT_APP_NAME, logoDataUrl: '' };
    const parsed = JSON.parse(raw) as Partial<BrandingConfig>;
    return {
      appName: normalizeAppName(parsed?.appName),
      logoDataUrl: typeof parsed?.logoDataUrl === 'string' ? parsed.logoDataUrl : '',
    };
  } catch {
    return { appName: DEFAULT_APP_NAME, logoDataUrl: '' };
  }
}

export function saveCachedBranding(branding: BrandingConfig): void {
  try {
    localStorage.setItem(
      BRANDING_STORAGE_KEY,
      JSON.stringify({
        appName: normalizeAppName(branding.appName),
        logoDataUrl: branding.logoDataUrl || '',
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

function loadBrandImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

function renderSquareIconPng(
  img: HTMLImageElement,
  size: number,
  paddingRatio: number
): string {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);

  const pad = Math.round(size * paddingRatio);
  const boxSize = Math.max(1, size - pad * 2);
  const w = img.naturalWidth || img.width || boxSize;
  const h = img.naturalHeight || img.height || boxSize;
  const scale = Math.min(boxSize / w, boxSize / h);
  const drawW = w * scale;
  const drawH = h * scale;
  const x = (size - drawW) / 2;
  const y = (size - drawH) / 2;

  ctx.drawImage(img, x, y, drawW, drawH);
  return canvas.toDataURL('image/png', 0.92);
}

function setMetaContent(selector: string, content: string): void {
  const el = document.querySelector(selector);
  if (el) {
    el.setAttribute('content', content);
  }
}

function setLinkHref(rel: string, href: string, type?: string): void {
  let link = document.querySelector(`link[rel="${rel}"]`) as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.rel = rel;
    document.head.appendChild(link);
  }
  link.href = href;
  if (type) {
    link.type = type;
  } else {
    link.removeAttribute('type');
  }
}

export async function applyDocumentBranding(branding: BrandingConfig): Promise<void> {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const seq = ++applySeq;
  const cleanName = normalizeAppName(branding.appName);
  const logoDataUrl = branding.logoDataUrl || '';

  document.title = `${cleanName} — Guest Welcome App`;
  setMetaContent('meta[name="apple-mobile-web-app-title"]', cleanName);
  setMetaContent('meta[property="og:title"]', `${cleanName} — SPM NIWAS Guest Welcome App`);

  const origin = window.location.origin;
  let appleTouchHref = `${origin}/apple-touch-icon.png`;
  let icon192Href = `${origin}/pwa-192x192.png`;
  let icon512Href = `${origin}/pwa-512x512.png`;
  let iconMaskableHref = `${origin}/pwa-maskable-512x512.png`;

  if (logoDataUrl) {
    setLinkHref('icon', logoDataUrl, 'image/png');
    try {
      const img = await loadBrandImage(logoDataUrl);
      if (seq !== applySeq) return;
      const p180 = renderSquareIconPng(img, 180, 0.08);
      const p192 = renderSquareIconPng(img, 192, 0.08);
      const p512 = renderSquareIconPng(img, 512, 0.08);
      const pMask = renderSquareIconPng(img, 512, 0.14);
      if (p180) appleTouchHref = p180;
      if (p192) icon192Href = p192;
      if (p512) icon512Href = p512;
      if (pMask) iconMaskableHref = pMask;
    } catch {
      appleTouchHref = logoDataUrl;
      icon192Href = logoDataUrl;
      icon512Href = logoDataUrl;
      iconMaskableHref = logoDataUrl;
    }
  } else {
    setLinkHref('icon', '/icon.svg', 'image/svg+xml');
  }

  if (seq !== applySeq) return;
  setLinkHref('apple-touch-icon', appleTouchHref);

  const isDark = document.documentElement.classList.contains('dark');
  const bgHex = isDark ? '#0f172a' : '#ffffff';
  const manifestObj = {
    id: `${origin}/`,
    name: `${cleanName} — Guest Welcome App`,
    short_name: cleanName.slice(0, 12),
    description:
      'Mobile-first campus gatekeeper, host approval, and visitor pass management application.',
    theme_color: bgHex,
    background_color: bgHex,
    display: 'standalone',
    orientation: 'portrait',
    scope: `${origin}/`,
    start_url: `${origin}/`,
    icons: [
      {
        src: icon192Href,
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: icon512Href,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: iconMaskableHref,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };

  try {
    const blob = new Blob([JSON.stringify(manifestObj)], { type: 'application/manifest+json' });
    const nextManifestUrl = URL.createObjectURL(blob);
    setLinkHref('manifest', nextManifestUrl);
    if (activeManifestBlobUrl && activeManifestBlobUrl !== nextManifestUrl) {
      URL.revokeObjectURL(activeManifestBlobUrl);
    }
    activeManifestBlobUrl = nextManifestUrl;
  } catch {
    // keep static manifest if Blob URLs are restricted
  }
}
