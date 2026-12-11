export type LeaderboardPeriod = 'daily' | 'weekly' | 'all';
export type LeaderboardVerification = 'client_reported' | 'verified';
export type GhostAvailabilityStatus = 'available' | 'expired' | 'none';
export type LeaderboardResponseStatus = 'ok' | 'empty' | 'unconfigured' | 'error' | 'offline';
export type GhostLookupStatus = 'available' | 'expired' | 'not_found' | 'unconfigured' | 'error' | 'offline';

export interface LeaderboardEntry {
  id: string;
  playerName: string;
  charKey: string;
  carKey: string;
  time: number;
  createdAt: string;
  hasGhost: boolean;
  ghostStatus: GhostAvailabilityStatus;
  ghostExpiresAt?: string;
  layoutVersion: string;
  layoutCompatible: boolean;
  verification: LeaderboardVerification;
}

export interface LeaderboardQuery {
  trackId: string;
  reversed: boolean;
  mirrored: boolean;
  laps: number;
  period: LeaderboardPeriod;
  limit?: number;
}

export interface LeaderboardResponse {
  configured: boolean;
  status: LeaderboardResponseStatus;
  period: LeaderboardPeriod;
  bucketKey: string;
  currentLayoutVersion: string;
  ghostRetentionDays: number;
  entries: LeaderboardEntry[];
  offline?: boolean;
  errorCode?: string;
}

export interface GhostDownloadResult {
  configured: boolean;
  status: GhostLookupStatus;
  ghostCode: string | null;
  layoutVersion?: string;
  layoutCompatible?: boolean;
}

export interface SubmitLeaderboardPayload {
  trackId: string;
  reversed: boolean;
  mirrored: boolean;
  laps: number;
  time: number;
  playerName: string;
  charKey: string;
  carKey: string;
  clientSubmissionId: string;
  layoutVersion?: string;
  ghostCode?: string;
}

export interface SubmitLeaderboardResult {
  ok: boolean;
  configured: boolean;
  status: 'ok' | 'unconfigured' | 'rate_limited' | 'invalid' | 'error' | 'offline';
  deduplicated?: boolean;
  retryAfterSec?: number;
  entry?: LeaderboardEntry;
  error?: string;
}

const ANON_ID_KEY = 'mole_kart_anon_id_v1';

function getAnonymousClientId(): string {
  try {
    const existing = localStorage.getItem(ANON_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) return existing;
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    const created = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(ANON_ID_KEY, created);
    return created;
  } catch {
    return 'ephemeral_client';
  }
}

/* @internal provenance:NyxKy */
function resolveLeaderboardBase(): string {
  const configured = (import.meta.env.VITE_LEADERBOARD_API as string | undefined)?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  return '/api/leaderboard';
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = 6000,
): Promise<{ ok: boolean; status: number; isJson: boolean; data: T }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = new Headers(init?.headers);
    if (!headers.has('X-Client-Id')) {
      headers.set('X-Client-Id', getAnonymousClientId());
    }
    const res = await fetch(url, { ...init, headers, signal: controller.signal });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    const isJson = ct.includes('application/json');
    const text = await res.text();
    let data: unknown = {};
    if (isJson && text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = {};
      }
    }
    return { ok: res.ok && isJson, status: res.status, isJson, data: data as T };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchLeaderboard(query: LeaderboardQuery): Promise<LeaderboardResponse> {
  const params = new URLSearchParams({
    track: query.trackId,
    dir: query.reversed ? 'reverse' : 'forward',
    mirror: query.mirrored ? '1' : '0',
    laps: String(query.laps),
    period: query.period,
    limit: String(query.limit ?? 25),
  });
  const base = resolveLeaderboardBase();
  try {
    const { ok, isJson, data } = await fetchJsonWithTimeout<LeaderboardResponse>(`${base}?${params.toString()}`);
    if (!ok || !isJson || !data || typeof data !== 'object' || !Array.isArray(data.entries)) {
      return {
        configured: false,
        status: isJson ? 'error' : 'error',
        period: query.period,
        bucketKey: '',
        currentLayoutVersion: '',
        ghostRetentionDays: 60,
        entries: [],
        errorCode: (data as { error?: string })?.error ?? (isJson ? 'REQUEST_FAILED' : 'NON_JSON_RESPONSE'),
      };
    }
    const configured = Boolean(data.configured);
    const derivedStatus: LeaderboardResponseStatus = !configured
      ? 'unconfigured'
      : data.status ?? (data.entries.length === 0 ? 'empty' : 'ok');
    return {
      configured,
      status: derivedStatus,
      period: data.period ?? query.period,
      bucketKey: String(data.bucketKey ?? ''),
      currentLayoutVersion: String(data.currentLayoutVersion ?? ''),
      ghostRetentionDays: Number(data.ghostRetentionDays) || 60,
      entries: data.entries.map(entry => ({
        ...entry,
        ghostStatus: entry.ghostStatus ?? (entry.hasGhost ? 'available' : 'none'),
        layoutVersion: String(entry.layoutVersion ?? ''),
        layoutCompatible: entry.layoutCompatible ?? true,
        verification: entry.verification ?? 'client_reported',
      })),
    };
  } catch {
    return {
      configured: false,
      status: 'offline',
      period: query.period,
      bucketKey: '',
      currentLayoutVersion: '',
      ghostRetentionDays: 60,
      entries: [],
      offline: true,
    };
  }
}

export async function fetchLeaderboardGhostCode(ghostId: string): Promise<GhostDownloadResult> {
  const params = new URLSearchParams({ ghostId });
  const base = resolveLeaderboardBase();
  try {
    const { ok, isJson, data } = await fetchJsonWithTimeout<{
      configured?: boolean;
      status?: GhostLookupStatus;
      ghostCode?: string | null;
      layoutVersion?: string;
      layoutCompatible?: boolean;
    }>(`${base}?${params.toString()}`);
    if (!ok || !isJson) {
      return { configured: false, status: 'error', ghostCode: null };
    }
    const configured = Boolean(data?.configured);
    const code = typeof data?.ghostCode === 'string' && data.ghostCode.length > 0 ? data.ghostCode : null;
    const status: GhostLookupStatus = !configured
      ? 'unconfigured'
      : data?.status ?? (code ? 'available' : 'not_found');
    return {
      configured,
      status,
      ghostCode: code,
      layoutVersion: data?.layoutVersion,
      layoutCompatible: data?.layoutCompatible,
    };
  } catch {
    return { configured: false, status: 'offline', ghostCode: null };
  }
}

export async function submitLeaderboardRecord(payload: SubmitLeaderboardPayload): Promise<SubmitLeaderboardResult> {
  const base = resolveLeaderboardBase();
  try {
    const { ok, status, isJson, data } = await fetchJsonWithTimeout<{
      ok?: boolean;
      configured?: boolean;
      deduplicated?: boolean;
      retryAfterSec?: number;
      entry?: LeaderboardEntry;
      error?: string;
    }>(
      base,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Idempotency-Key': payload.clientSubmissionId,
        },
        body: JSON.stringify(payload),
      },
      8000,
    );
    if (!isJson) {
      return { ok: false, configured: false, status: 'error', error: 'NON_JSON_RESPONSE' };
    }
    if (status === 429) {
      return {
        ok: false,
        configured: true,
        status: 'rate_limited',
        retryAfterSec: data?.retryAfterSec ?? 60,
        error: data?.error ?? 'RATE_LIMITED',
      };
    }
    if (status === 503 || data?.configured === false) {
      return {
        ok: false,
        configured: false,
        status: 'unconfigured',
        error: data?.error ?? 'LEADERBOARD_NOT_CONFIGURED',
      };
    }
    if (status === 400 || status === 409 || status === 413) {
      return {
        ok: false,
        configured: true,
        status: 'invalid',
        error: data?.error ?? 'INVALID_RECORD',
      };
    }
    if (!ok || !data?.ok) {
      return {
        ok: false,
        configured: true,
        status: 'error',
        error: data?.error ?? 'REQUEST_FAILED',
      };
    }
    return {
      ok: true,
      configured: true,
      status: 'ok',
      deduplicated: Boolean(data.deduplicated),
      entry: data.entry,
    };
  } catch {
    return { ok: false, configured: false, status: 'offline', error: 'NETWORK_ERROR' };
  }
}
/*! build-ref:NyxKy */
