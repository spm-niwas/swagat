import type {
  AppStatePayload,
  BrandingConfig,
  DirectoryEntry,
  GeofenceConfig,
  VisitorRecord,
  VisitorStatus,
} from '../types/swagat';

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    let msg =
      (data as { error?: string }).error ||
      (res.status === 504
        ? 'Request timed out. Please try again.'
        : `Request failed (${res.status})`);
    if (typeof msg === 'string' && msg.trim().startsWith('{')) {
      try {
        const nested = JSON.parse(msg) as { error?: { message?: string } };
        if (nested?.error?.message) msg = nested.error.message;
      } catch {
        // keep original msg
      }
    }
    throw new Error(msg);
  }
  return data as T;
}

export function fetchAppState(): Promise<AppStatePayload> {
  return requestJson<AppStatePayload>('/api/state');
}

export function subscribeToAppEvents(
  onUpdate: (state: AppStatePayload) => void,
  onStatusChange?: (connected: boolean) => void
): () => void {
  const source = new EventSource('/api/events');
  source.onopen = () => onStatusChange?.(true);
  source.onmessage = (event) => {
    try {
      const parsed = JSON.parse(event.data) as AppStatePayload;
      onUpdate(parsed);
      onStatusChange?.(true);
    } catch {
      // ignore malformed heartbeat
    }
  };
  source.onerror = () => {
    onStatusChange?.(false);
  };
  return () => {
    source.close();
  };
}

export function createVisitor(record: Omit<VisitorRecord, 'id'>): Promise<VisitorRecord> {
  return requestJson<VisitorRecord>('/api/visitors', {
    method: 'POST',
    body: JSON.stringify(record),
  });
}

export function updateVisitorStatusApi(
  id: string,
  status: VisitorStatus,
  passCode?: string
): Promise<VisitorRecord> {
  return requestJson<VisitorRecord>(`/api/visitors/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ status, ...(passCode ? { passCode } : {}) }),
  });
}

export function deleteVisitorsApi(ids: string[]): Promise<{ ok: boolean; deleted: number }> {
  return requestJson<{ ok: boolean; deleted: number }>('/api/visitors/prune', {
    method: 'POST',
    body: JSON.stringify({ ids }),
  });
}

export function createDirectoryEntriesApi(
  entries: Array<Omit<DirectoryEntry, 'id'> & { id?: string }>
): Promise<{ created: DirectoryEntry[] }> {
  return requestJson<{ created: DirectoryEntry[] }>('/api/directory', {
    method: 'POST',
    body: JSON.stringify({ entries }),
  });
}

export function updateDirectoryEntryApi(
  id: string,
  patch: Partial<DirectoryEntry>
): Promise<DirectoryEntry> {
  return requestJson<DirectoryEntry>(`/api/directory/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function deleteDirectoryEntryApi(id: string): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>(`/api/directory/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function deleteDirectoryByUserApi(opts: {
  email?: string;
  phone?: string;
  id?: string;
}): Promise<{ ok: boolean }> {
  const params = new URLSearchParams();
  if (opts.email) params.set('email', opts.email);
  if (opts.phone) params.set('phone', opts.phone);
  if (opts.id) params.set('id', opts.id);
  return requestJson<{ ok: boolean }>(`/api/directory/by-user?${params.toString()}`, {
    method: 'DELETE',
  });
}

export function addHousingUnitsApi(
  unitsText: string
): Promise<{ added: string[]; housingUnits: string[] }> {
  return requestJson<{ added: string[]; housingUnits: string[] }>('/api/housing-units', {
    method: 'POST',
    body: JSON.stringify({ unitsText }),
  });
}

export function deleteHousingUnitApi(
  unit: string
): Promise<{ ok: boolean; housingUnits: string[] }> {
  return requestJson<{ ok: boolean; housingUnits: string[] }>(
    `/api/housing-units/${encodeURIComponent(unit)}`,
    {
      method: 'DELETE',
    }
  );
}

export function updateBrandingApi(
  patch: Partial<BrandingConfig>
): Promise<BrandingConfig> {
  return requestJson<BrandingConfig>('/api/settings/branding', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
}

export function updateGeofenceApi(geofence: GeofenceConfig): Promise<GeofenceConfig> {
  return requestJson<GeofenceConfig>('/api/settings/geofence', {
    method: 'PUT',
    body: JSON.stringify(geofence),
  });
}

export function deleteAllTestDataApi(): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>('/api/admin/reset-all', {
    method: 'DELETE',
  });
}

export function draftAiInviteApi(payload: {
  guestName: string;
  destination: string;
  otp: string;
  note: string;
  appName?: string;
}): Promise<{ text: string }> {
  return requestJson<{ text: string }>('/api/gemini/invite', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function generateSecurityBriefingApi(payload: {
  totalLogs: number;
  todayLogs?: number;
  officeInside: number;
  resInside: number;
  pendingCount: number;
  preApprovedCount?: number;
}): Promise<{ text: string }> {
  return requestJson<{ text: string }>('/api/gemini/briefing', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
