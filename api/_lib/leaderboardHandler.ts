import { getCourseSpec, getCurrentLayoutVersion, VALID_CAR_KEYS, VALID_CHAR_KEYS } from './courseCatalog';
import {
  UpstashLeaderboardStore,
  type LeaderboardKvStore,
  type LeaderboardPeriod,
  type StoredGhostMeta,
  type StoredRecord,
} from './leaderboardStore';

declare const process: { env?: Record<string, string | undefined> } | undefined;

export interface LeaderboardHttpRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
  url?: string;
  socket?: { remoteAddress?: string };
  [Symbol.asyncIterator]?: () => AsyncIterator<string | Uint8Array>;
}

export interface LeaderboardHttpResponse {
  statusCode?: number;
  status?: (code: number) => LeaderboardHttpResponse;
  json?: (body: unknown) => LeaderboardHttpResponse;
  setHeader: (name: string, value: string) => void;
  end?: (chunk?: string) => void;
}

export interface LeaderboardHandlerOptions {
  store?: LeaderboardKvStore | null;
  now?: () => number;
  rateLimitPerMinute?: number;
  allowedOrigins?: string[];
  allowTestClockHeader?: boolean;
}

const MAX_BODY_BYTES = 96 * 1024;
const MAX_GHOST_LEN = 65_536;
const MAX_GHOST_JSON_BYTES = 500_000;
const DAILY_TTL_SEC = 14 * 86_400;
const WEEKLY_TTL_SEC = 60 * 86_400;
export const GHOST_RETENTION_DAYS = 60;
const GHOST_TTL_SEC = GHOST_RETENTION_DAYS * 86_400;
export const MAX_BUCKET_ENTRIES = 200;

function envValue(name: string): string {
  const env = typeof process !== 'undefined' ? process?.env : undefined;
  return (env?.[name] ?? '').trim();
}

function defaultKvStoreFromEnv(): LeaderboardKvStore | null {
  const url = (envValue('KV_REST_API_URL') || envValue('UPSTASH_REDIS_REST_URL')).replace(/\/+$/, '');
  const token = envValue('KV_REST_API_TOKEN') || envValue('UPSTASH_REDIS_REST_TOKEN');
  return url && token ? new UpstashLeaderboardStore(url, token) : null;
}

function headerValue(req: LeaderboardHttpRequest, name: string): string {
  const headers = req.headers;
  if (!headers) return '';
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      if (Array.isArray(v)) return String(v[0] ?? '').trim();
      return typeof v === 'string' ? v.trim() : '';
    }
  }
  return '';
}

function queryParam(req: LeaderboardHttpRequest, name: string): string {
  const direct = req.query?.[name];
  if (Array.isArray(direct)) return String(direct[0] ?? '');
  if (typeof direct === 'string') return direct;
  if (req.url) {
    const qIdx = req.url.indexOf('?');
    if (qIdx >= 0) {
      return new URLSearchParams(req.url.slice(qIdx + 1)).get(name) ?? '';
    }
  }
  return '';
}

function parseAllowedOrigins(explicit?: string[]): Set<string> {
  const raw = explicit ?? envValue('LEADERBOARD_ALLOWED_ORIGINS').split(',').map(s => s.trim()).filter(Boolean);
  return new Set(raw.map(o => o.replace(/\/+$/, '')));
}

function isSameOrigin(origin: string, hostHeader: string): boolean {
  if (!origin || !hostHeader) return true;
  try {
    const parsed = new URL(origin);
    return parsed.host === hostHeader;
  } catch {
    return false;
  }
}

function applyCors(
  req: LeaderboardHttpRequest,
  res: LeaderboardHttpResponse,
  allowedOrigins: Set<string>,
): { allowed: boolean; isCrossOrigin: boolean } {
  const origin = headerValue(req, 'origin');
  const host = headerValue(req, 'x-forwarded-host') || headerValue(req, 'host');
  if (!origin || isSameOrigin(origin, host)) {
    return { allowed: true, isCrossOrigin: false };
  }
  const normalized = origin.replace(/\/+$/, '');
  if (allowedOrigins.has(normalized)) {
    res.setHeader('Access-Control-Allow-Origin', normalized);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Client-Id, X-Idempotency-Key');
    res.setHeader('Access-Control-Max-Age', '600');
    return { allowed: true, isCrossOrigin: true };
  }
  return { allowed: false, isCrossOrigin: true };
}

function sendJson(res: LeaderboardHttpResponse, statusCode: number, body: unknown): void {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    const target = res.status(statusCode);
    (target.json ?? res.json).call(target, body);
    return;
  }
  res.statusCode = statusCode;
  res.end?.(JSON.stringify(body));
}

function sendEmpty(res: LeaderboardHttpResponse, statusCode: number): void {
  res.statusCode = statusCode;
  if (typeof res.status === 'function') {
    const target = res.status(statusCode);
    if (typeof target.end === 'function') {
      target.end('');
      return;
    }
    target.json?.(null);
    return;
  }
  res.end?.('');
}

function isoDateUtc(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function isoWeekUtc(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d.getTime() - yearStart.getTime()) / 86_400_000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function sanitizeText(raw: unknown, maxLen: number, fallback: string): string {
  const clean = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .trim()
    .slice(0, maxLen);
  return clean || fallback;
}

function sanitizeKey(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) : '';
}

function bucketKeyFor(
  trackId: string,
  reversed: boolean,
  mirrored: boolean,
  laps: number,
  period: LeaderboardPeriod,
  nowMs: number,
): string {
  const now = new Date(nowMs);
  const course = `lb:${trackId}:${reversed ? 'r' : 'f'}:${mirrored ? 'm' : 'n'}:${laps}`;
  if (period === 'daily') return `${course}:daily:${isoDateUtc(now)}`;
  if (period === 'weekly') return `${course}:weekly:${isoWeekUtc(now)}`;
  return `${course}:all`;
}

/* @module-meta NyxKy:rev1 */
async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

async function anonymousRateLimitKey(req: LeaderboardHttpRequest, fallbackKey: string): Promise<string> {
  const fwdFor = headerValue(req, 'x-forwarded-for').split(',')[0]?.trim() ?? '';
  const realIp = headerValue(req, 'x-real-ip') || req.socket?.remoteAddress || '';
  const clientId = sanitizeKey(headerValue(req, 'x-client-id'));
  const salt = envValue('LEADERBOARD_RATE_SALT') || 'kdcw-lb-v1';
  const basis = [salt, fwdFor || realIp || 'noip', clientId || fallbackKey || 'anon'].join('|');
  return (await sha256Hex(basis)).slice(0, 20);
}

class PayloadTooLargeError extends Error {}

async function readJsonBody(req: LeaderboardHttpRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
    const rawStr = JSON.stringify(req.body);
    if (new TextEncoder().encode(rawStr).byteLength > MAX_BODY_BYTES) {
      throw new PayloadTooLargeError('PAYLOAD_TOO_LARGE');
    }
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    if (new TextEncoder().encode(req.body).byteLength > MAX_BODY_BYTES) {
      throw new PayloadTooLargeError('PAYLOAD_TOO_LARGE');
    }
    if (!req.body.trim()) return {};
    return JSON.parse(req.body) as Record<string, unknown>;
  }
  const iterator = req[Symbol.asyncIterator];
  if (!iterator) return {};
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let bytesRead = 0;
  let raw = '';
  for await (const chunk of req as AsyncIterable<string | Uint8Array>) {
    const chunkLen = typeof chunk === 'string' ? encoder.encode(chunk).byteLength : chunk.byteLength;
    bytesRead += chunkLen;
    if (bytesRead > MAX_BODY_BYTES) {
      throw new PayloadTooLargeError('PAYLOAD_TOO_LARGE');
    }
    raw += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
  }
  raw = (raw + decoder.decode()).trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('INVALID_JSON_OBJECT');
  }
  return parsed as Record<string, unknown>;
}

interface ParsedGhostChallenge {
  track: string;
  mirrored: boolean;
  reversed: boolean;
  laps: number;
  record: {
    totalTime: number;
    charKey: string;
    carKey: string;
    samples: unknown[];
  };
}

function isValidGhostSampleTuple(sample: unknown, prevTime: number, maxTime: number): number | null {
  if (!Array.isArray(sample) || sample.length !== 5) return null;
  for (let i = 0; i < 5; i++) {
    const v = sample[i];
    if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) >= 100_000) return null;
  }
  const t = sample[0] as number;
  if (t < 0 || t <= prevTime || t > maxTime) return null;
  return t;
}

async function decodeAndValidateGhost(
  ghostCode: string,
  expected: {
    trackId: string;
    reversed: boolean;
    mirrored: boolean;
    laps: number;
    charKey: string;
    carKey: string;
    time: number;
  },
): Promise<{ ok: true } | { ok: false; detail: string }> {
  if (ghostCode.length > MAX_GHOST_LEN || !/^[A-Za-z0-9_-]+$/.test(ghostCode)) {
    return { ok: false, detail: 'GHOST_ENCODING_INVALID' };
  }
  let challenge: ParsedGhostChallenge;
  try {
    const binary = atob(ghostCode.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    const decoder = new TextDecoder();
    let json = '';
    let size = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_GHOST_JSON_BYTES) return { ok: false, detail: 'GHOST_DECOMPRESSED_TOO_LARGE' };
        json += decoder.decode(value, { stream: true });
      }
    } finally {
      await reader.cancel();
    }
    challenge = JSON.parse(json + decoder.decode()) as ParsedGhostChallenge;
  } catch {
    return { ok: false, detail: 'GHOST_CORRUPT' };
  }

  if (!challenge || typeof challenge !== 'object' || !challenge.record || typeof challenge.record !== 'object') {
    return { ok: false, detail: 'GHOST_STRUCTURE_INVALID' };
  }
  if (
    challenge.track !== expected.trackId ||
    challenge.reversed !== expected.reversed ||
    challenge.mirrored !== expected.mirrored ||
    challenge.laps !== expected.laps
  ) {
    return { ok: false, detail: 'GHOST_COURSE_MISMATCH' };
  }
  const rec = challenge.record;
  if (rec.charKey !== expected.charKey || rec.carKey !== expected.carKey) {
    return { ok: false, detail: 'GHOST_ASSET_MISMATCH' };
  }
  if (typeof rec.totalTime !== 'number' || !Number.isFinite(rec.totalTime) || rec.totalTime <= 0) {
    return { ok: false, detail: 'GHOST_TIME_INVALID' };
  }
  if (Math.abs(rec.totalTime - expected.time) > 0.15) {
    return { ok: false, detail: 'GHOST_TIME_MISMATCH' };
  }
  if (!Array.isArray(rec.samples) || rec.samples.length < 2) {
    return { ok: false, detail: 'GHOST_SAMPLES_TOO_FEW' };
  }
  let prevTime = -1;
  const maxSampleTime = rec.totalTime + 0.15;
  for (const s of rec.samples) {
    const t = isValidGhostSampleTuple(s, prevTime, maxSampleTime);
    if (t === null) return { ok: false, detail: 'GHOST_SAMPLE_INVALID' };
    prevTime = t;
  }
  if (Math.abs(prevTime - rec.totalTime) > 0.5) {
    return { ok: false, detail: 'GHOST_DURATION_MISMATCH' };
  }
  return { ok: true };
}

let memorySequence = 0;

export function createLeaderboardHandler(options: LeaderboardHandlerOptions = {}) {
  const allowedOrigins = parseAllowedOrigins(options.allowedOrigins);
  const rateLimitMax = options.rateLimitPerMinute ?? 6;
  const allowTestClock = Boolean(options.allowTestClockHeader);

  return async function handler(req: LeaderboardHttpRequest, res: LeaderboardHttpResponse): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    const cors = applyCors(req, res, allowedOrigins);
    if (!cors.allowed) {
      sendJson(res, 403, { error: 'ORIGIN_NOT_ALLOWED' });
      return;
    }

    const method = (req.method ?? 'GET').toUpperCase();
    if (method === 'OPTIONS') {
      sendEmpty(res, 204);
      return;
    }

    let nowMs = options.now ? options.now() : Date.now();
    if (allowTestClock) {
      const testNow = Number(headerValue(req, 'x-test-clock-ms'));
      if (Number.isFinite(testNow) && testNow > 0) nowMs = testNow;
    }

    const store = options.store !== undefined ? options.store : defaultKvStoreFromEnv();

    try {
      if (method === 'GET') {
        const ghostId = sanitizeKey(queryParam(req, 'ghostId'));
        if (ghostId) {
          if (!store) {
            sendJson(res, 200, { configured: false, status: 'unconfigured', ghostCode: null });
            return;
          }
          const dl = await store.getGhost(ghostId, nowMs);
          if (dl.status === 'available' && dl.ghostCode) {
            const currentVer = dl.meta
              ? getCurrentLayoutVersion(dl.meta.trackId, dl.meta.reversed)
              : '';
            const layoutCompatible = dl.meta?.layoutVersion && currentVer
              ? dl.meta.layoutVersion === currentVer
              : true;
            sendJson(res, 200, {
              configured: true,
              status: 'available',
              ghostCode: dl.ghostCode,
              layoutVersion: dl.meta?.layoutVersion ?? '',
              layoutCompatible,
            });
            return;
          }
          sendJson(res, 200, {
            configured: true,
            status: dl.status,
            ghostCode: null,
            layoutVersion: dl.meta?.layoutVersion ?? '',
          });
          return;
        }

        const trackId = sanitizeKey(queryParam(req, 'track'));
        const spec = getCourseSpec(trackId);
        if (!spec) {
          sendJson(res, 400, { error: 'INVALID_TRACK' });
          return;
        }
        const reversed = queryParam(req, 'dir') === 'reverse';
        const mirrored = queryParam(req, 'mirror') === '1';
        const rawLaps = Number(queryParam(req, 'laps')) || spec.minLaps;
        const laps = Math.max(spec.minLaps, Math.min(spec.maxLaps, Math.trunc(rawLaps)));
        const rawPeriod = queryParam(req, 'period');
        const period: LeaderboardPeriod = rawPeriod === 'daily' || rawPeriod === 'weekly' ? rawPeriod : 'all';
        const limit = Math.max(1, Math.min(50, Math.trunc(Number(queryParam(req, 'limit')) || 25)));
        const bucketKey = bucketKeyFor(trackId, reversed, mirrored, laps, period, nowMs);
        const currentLayoutVersion = getCurrentLayoutVersion(trackId, reversed);

        if (!store) {
          sendJson(res, 200, {
            configured: false,
            status: 'unconfigured',
            period,
            bucketKey,
            currentLayoutVersion,
            ghostRetentionDays: GHOST_RETENTION_DAYS,
            entries: [],
          });
          return;
        }

        const queried = await store.queryBucket(bucketKey, limit, nowMs);
        const entries = queried.entries.map(({ record, ghostStatus }) => ({
          ...record,
          ghostStatus,
          layoutCompatible: !record.layoutVersion || record.layoutVersion === currentLayoutVersion,
        }));
        sendJson(res, 200, {
          configured: true,
          status: entries.length === 0 ? 'empty' : 'ok',
          period,
          bucketKey,
          currentLayoutVersion,
          ghostRetentionDays: GHOST_RETENTION_DAYS,
          entries,
        });
        return;
      }

      if (method === 'POST') {
        if (!store) {
          sendJson(res, 503, { configured: false, status: 'unconfigured', error: 'LEADERBOARD_NOT_CONFIGURED' });
          return;
        }

        let body: Record<string, unknown>;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          if (err instanceof PayloadTooLargeError) {
            sendJson(res, 413, { error: 'PAYLOAD_TOO_LARGE' });
            return;
          }
          sendJson(res, 400, { error: 'INVALID_JSON' });
          return;
        }

        const trackId = sanitizeKey(body.trackId);
        const spec = getCourseSpec(trackId);
        if (!spec) {
          sendJson(res, 400, { error: 'INVALID_TRACK' });
          return;
        }
        if (typeof body.reversed !== 'boolean' || typeof body.mirrored !== 'boolean') {
          sendJson(res, 400, { error: 'INVALID_FLAGS' });
          return;
        }
        const reversed = body.reversed;
        const mirrored = body.mirrored;

        if (typeof body.laps !== 'number' || !Number.isInteger(body.laps) || body.laps < spec.minLaps || body.laps > spec.maxLaps) {
          sendJson(res, 400, { error: 'INVALID_LAPS' });
          return;
        }
        const laps = body.laps;

        if (typeof body.time !== 'number' || !Number.isFinite(body.time)) {
          sendJson(res, 400, { error: 'INVALID_TIME' });
          return;
        }
        const time = Math.round(body.time * 1000) / 1000;
        const minTotalSec = spec.minLapSec * laps;
        if (time < minTotalSec || time > spec.maxTotalSec) {
          sendJson(res, 400, { error: 'INVALID_TIME' });
          return;
        }

        const charKey = sanitizeKey(body.charKey);
        const carKey = sanitizeKey(body.carKey);
        if (!VALID_CHAR_KEYS.has(charKey) || !VALID_CAR_KEYS.has(carKey)) {
          sendJson(res, 400, { error: 'INVALID_ASSET_KEY' });
          return;
        }

        if (body.playerName !== undefined && typeof body.playerName !== 'string') {
          sendJson(res, 400, { error: 'INVALID_PLAYER_NAME' });
          return;
        }
        const playerName = sanitizeText(body.playerName, 20, '车手');

        const rawIdem = headerValue(req, 'x-idempotency-key') || (typeof body.clientSubmissionId === 'string' ? body.clientSubmissionId : '');
        const cleanIdem = rawIdem.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);

        const expectedLayout = getCurrentLayoutVersion(trackId, reversed);
        const clientLayout = typeof body.layoutVersion === 'string' && /^[0-9a-f]{10}$/.test(body.layoutVersion.trim())
          ? body.layoutVersion.trim()
          : '';
        if (clientLayout && clientLayout !== expectedLayout) {
          sendJson(res, 409, { error: 'LAYOUT_VERSION_MISMATCH', currentLayoutVersion: expectedLayout });
          return;
        }

        let ghostCode = '';
        if (body.ghostCode !== undefined && body.ghostCode !== null) {
          if (typeof body.ghostCode !== 'string') {
            sendJson(res, 400, { error: 'INVALID_GHOST', detail: 'GHOST_TYPE_INVALID' });
            return;
          }
          ghostCode = body.ghostCode.trim();
          if (ghostCode.length > 0) {
            const ghostCheck = await decodeAndValidateGhost(ghostCode, {
              trackId,
              reversed,
              mirrored,
              laps,
              charKey,
              carKey,
              time,
            });
            if (!ghostCheck.ok) {
              sendJson(res, 400, { error: 'INVALID_GHOST', detail: ghostCheck.detail });
              return;
            }
          }
        }

        memorySequence = (memorySequence + 1) % 1_000_000;
        const seqPad = String(memorySequence).padStart(6, '0');
        const id = `${String(nowMs).padStart(15, '0')}_${seqPad}`;
        const hasGhost = ghostCode.length > 0;
        const expiresAtMs = nowMs + GHOST_TTL_SEC * 1000;
        const entry: StoredRecord = {
          id,
          playerName,
          charKey,
          carKey,
          time,
          createdAt: new Date(nowMs).toISOString(),
          hasGhost,
          ...(hasGhost ? { ghostExpiresAt: new Date(expiresAtMs).toISOString() } : {}),
          layoutVersion: expectedLayout,
          verification: 'client_reported',
        };

        const rateLimitKey = await anonymousRateLimitKey(req, cleanIdem || id);
        const idemKey = cleanIdem
          ? `${rateLimitKey}:${cleanIdem}`
          : await sha256Hex(`${trackId}:${reversed}:${mirrored}:${laps}:${time}:${playerName}:${nowMs}:${seqPad}`);

        const ghostMeta: StoredGhostMeta | undefined = hasGhost
          ? { trackId, reversed, mirrored, laps, layoutVersion: expectedLayout, expiresAtMs }
          : undefined;

        const outcome = await store.submitAtomic({
          id,
          idemKey,
          rateLimitKey,
          rateLimitMax,
          rateLimitWindowSec: 60,
          nowMs,
          score: time,
          entry,
          buckets: [
            { key: bucketKeyFor(trackId, reversed, mirrored, laps, 'all', nowMs) },
            { key: bucketKeyFor(trackId, reversed, mirrored, laps, 'weekly', nowMs), ttlSec: WEEKLY_TTL_SEC },
            { key: bucketKeyFor(trackId, reversed, mirrored, laps, 'daily', nowMs), ttlSec: DAILY_TTL_SEC },
          ],
          ghostCode: hasGhost ? ghostCode : undefined,
          ghostMeta,
          ghostTtlSec: GHOST_TTL_SEC,
          maxBucketEntries: MAX_BUCKET_ENTRIES,
        });

        if (outcome.status === 'rate_limited') {
          res.setHeader('Retry-After', String(outcome.retryAfterSec));
          sendJson(res, 429, { error: 'RATE_LIMITED', retryAfterSec: outcome.retryAfterSec });
          return;
        }

        const outEntry = outcome.entry;
        sendJson(res, 200, {
          ok: true,
          configured: true,
          deduplicated: outcome.status === 'deduplicated',
          entry: {
            ...outEntry,
            ghostStatus: outEntry.hasGhost ? 'available' : 'none',
            layoutCompatible: true,
          },
        });
        return;
      }

      sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED' });
    } catch (err) {
      const code = err instanceof Error ? err.message : 'INTERNAL_ERROR';
      console.error(`[leaderboard] ${code}`);
      sendJson(res, 500, { configured: Boolean(store), status: 'error', error: 'INTERNAL_ERROR' });
    }
  };
}
/*! build-ref:NyxKy */
