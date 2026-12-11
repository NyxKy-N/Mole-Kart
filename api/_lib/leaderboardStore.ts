export type LeaderboardVerification = 'client_reported' | 'verified';
export type LeaderboardPeriod = 'daily' | 'weekly' | 'all';
export type GhostAvailabilityStatus = 'available' | 'expired' | 'none';
export type GhostLookupStatus = 'available' | 'expired' | 'not_found';

export interface StoredRecord {
  id: string;
  playerName: string;
  charKey: string;
  carKey: string;
  time: number;
  createdAt: string;
  hasGhost: boolean;
  ghostExpiresAt?: string;
  layoutVersion: string;
  verification: LeaderboardVerification;
}

export interface StoredGhostMeta {
  trackId: string;
  reversed: boolean;
  mirrored: boolean;
  laps: number;
  layoutVersion: string;
  expiresAtMs: number;
}

export interface AtomicSubmitParams {
  id: string;
  idemKey: string;
  rateLimitKey: string;
  rateLimitMax: number;
  rateLimitWindowSec: number;
  nowMs: number;
  score: number;
  entry: StoredRecord;
  buckets: Array<{ key: string; ttlSec?: number }>;
  ghostCode?: string;
  ghostMeta?: StoredGhostMeta;
  ghostTtlSec: number;
  maxBucketEntries: number;
}

export type AtomicSubmitOutcome =
  | { status: 'created'; entry: StoredRecord }
  | { status: 'deduplicated'; entry: StoredRecord }
  | { status: 'rate_limited'; retryAfterSec: number };

export interface BucketQueryOutcome {
  entries: Array<{ record: StoredRecord; ghostStatus: GhostAvailabilityStatus }>;
}

export interface GhostQueryOutcome {
  status: GhostLookupStatus;
  ghostCode: string | null;
  meta?: StoredGhostMeta;
}

export interface LeaderboardKvStore {
  submitAtomic(params: AtomicSubmitParams): Promise<AtomicSubmitOutcome>;
  queryBucket(bucketKey: string, limit: number, nowMs: number): Promise<BucketQueryOutcome>;
  getGhost(ghostId: string, nowMs: number): Promise<GhostQueryOutcome>;
}

export function compareStoredRecords(a: StoredRecord, b: StoredRecord): number {
  if (a.time !== b.time) return a.time - b.time;
  const createdDiff = a.createdAt.localeCompare(b.createdAt);
  if (createdDiff !== 0) return createdDiff;
  return a.id.localeCompare(b.id);
}

const SUBMIT_LUA_SCRIPT = `
local idemKey = KEYS[1]
local rlKey = KEYS[2]
local ghostKey = KEYS[3]
local ghostMetaKey = KEYS[4]

local rlMax = tonumber(ARGV[1])
local rlWindow = tonumber(ARGV[2])
local score = tonumber(ARGV[3])
local entryId = ARGV[4]
local entryJson = ARGV[5]
local maxCap = tonumber(ARGV[6])
local ghostCode = ARGV[7]
local ghostMetaJson = ARGV[8]
local ghostTtl = tonumber(ARGV[9])
local bucketCount = tonumber(ARGV[10])

local existingIdem = redis.call('GET', idemKey)
if existingIdem then
  return {'deduplicated', existingIdem}
end

local rlCount = redis.call('INCR', rlKey)
if rlCount == 1 then
  redis.call('EXPIRE', rlKey, rlWindow)
end
if rlCount > rlMax then
  local ttl = redis.call('TTL', rlKey)
  if ttl < 1 then ttl = rlWindow end
  return {'rate_limited', tostring(ttl)}
end

local argIdx = 11
for i = 1, bucketCount do
  local bKey = ARGV[argIdx]
  local bMetaKey = ARGV[argIdx + 1]
  local bTtl = tonumber(ARGV[argIdx + 2])
  argIdx = argIdx + 3

  redis.call('HSET', bMetaKey, entryId, entryJson)
  redis.call('ZADD', bKey, score, entryId)
  if bTtl > 0 then
    redis.call('EXPIRE', bKey, bTtl)
    redis.call('EXPIRE', bMetaKey, bTtl)
  end

  local size = redis.call('ZCARD', bKey)
  if size > maxCap then
    local overflow = redis.call('ZRANGE', bKey, maxCap, -1)
    if #overflow > 0 then
      for j = 1, #overflow do
        redis.call('ZREM', bKey, overflow[j])
        redis.call('HDEL', bMetaKey, overflow[j])
      end
    end
  end
end

if ghostCode ~= '' then
  redis.call('SET', ghostKey, ghostCode, 'EX', ghostTtl)
  redis.call('SET', ghostMetaKey, ghostMetaJson)
end

redis.call('SET', idemKey, entryJson, 'EX', 86400)
return {'created', entryJson}
`;

// nk-trace: NyxKy
export class UpstashLeaderboardStore implements LeaderboardKvStore {
  constructor(
    private readonly url: string,
    private readonly token: string,
  ) {}

  private async command<T = unknown>(cmd: unknown[]): Promise<T> {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(cmd),
    });
    if (!res.ok) {
      throw new Error(`KV_HTTP_${res.status}`);
    }
    const data = (await res.json()) as { result?: T; error?: string };
    if (data.error) {
      throw new Error('KV_COMMAND_REJECTED');
    }
    return data.result as T;
  }

  async submitAtomic(params: AtomicSubmitParams): Promise<AtomicSubmitOutcome> {
    const argv: Array<string | number> = [
      params.rateLimitMax,
      params.rateLimitWindowSec,
      params.score,
      params.id,
      JSON.stringify(params.entry),
      params.maxBucketEntries,
      params.ghostCode ?? '',
      params.ghostMeta ? JSON.stringify(params.ghostMeta) : '',
      params.ghostTtlSec,
      params.buckets.length,
    ];
    for (const b of params.buckets) {
      argv.push(b.key, `${b.key}:meta`, b.ttlSec ?? 0);
    }

    const res = await this.command<unknown[]>([
      'EVAL',
      SUBMIT_LUA_SCRIPT,
      4,
      `lb:idem:${params.idemKey}`,
      `lb:rl:${params.rateLimitKey}`,
      `lb:ghost:${params.id}`,
      `lb:ghostmeta:${params.id}`,
      ...argv,
    ]);
    const tag = Array.isArray(res) ? String(res[0] ?? '') : '';
    const payload = Array.isArray(res) ? String(res[1] ?? '') : '';
    if (tag === 'rate_limited') {
      return { status: 'rate_limited', retryAfterSec: Math.max(1, Number(payload) || params.rateLimitWindowSec) };
    }
    if (tag === 'deduplicated') {
      return { status: 'deduplicated', entry: JSON.parse(payload) as StoredRecord };
    }
    if (tag === 'created') {
      return { status: 'created', entry: JSON.parse(payload) as StoredRecord };
    }
    throw new Error('KV_UNEXPECTED_RESPONSE');
  }

  async queryBucket(bucketKey: string, limit: number, nowMs: number): Promise<BucketQueryOutcome> {
    const fetchSpan = limit + 25;
    const rawMembers = await this.command<unknown>(['ZRANGE', bucketKey, 0, fetchSpan - 1]);
    const members = Array.isArray(rawMembers)
      ? rawMembers.filter((item): item is string => typeof item === 'string')
      : [];
    if (members.length === 0) return { entries: [] };

    const metaRaw = await this.command<unknown>(['HMGET', `${bucketKey}:meta`, ...members]);
    const records: StoredRecord[] = [];
    if (Array.isArray(metaRaw)) {
      for (let i = 0; i < members.length; i++) {
        const cell = metaRaw[i];
        if (typeof cell !== 'string') continue;
        try {
          const parsed = JSON.parse(cell) as StoredRecord;
          if (parsed && typeof parsed.time === 'number' && typeof parsed.id === 'string') {
            records.push(parsed);
          }
        } catch {
          // ignore malformed record metadata
        }
      }
    }
    records.sort(compareStoredRecords);
    const top = records.slice(0, limit);

    const ghostRecords = top.filter(r => r.hasGhost);
    const liveGhostSet = new Set<string>();
    if (ghostRecords.length > 0) {
      const ghostVals = await this.command<unknown>(['MGET', ...ghostRecords.map(r => `lb:ghost:${r.id}`)]);
      if (Array.isArray(ghostVals)) {
        for (let i = 0; i < ghostRecords.length; i++) {
          if (typeof ghostVals[i] === 'string' && ghostVals[i].length > 0) {
            liveGhostSet.add(ghostRecords[i].id);
          }
        }
      }
    }

    return {
      entries: top.map(record => {
        let ghostStatus: GhostAvailabilityStatus = 'none';
        if (record.hasGhost) {
          const expMs = record.ghostExpiresAt ? Date.parse(record.ghostExpiresAt) : Infinity;
          const alive = liveGhostSet.has(record.id) && (!Number.isFinite(expMs) || nowMs < expMs);
          ghostStatus = alive ? 'available' : 'expired';
        }
        return { record, ghostStatus };
      }),
    };
  }

  async getGhost(ghostId: string, nowMs: number): Promise<GhostQueryOutcome> {
    const values = await this.command<unknown>(['MGET', `lb:ghost:${ghostId}`, `lb:ghostmeta:${ghostId}`]);
    const rawCode = Array.isArray(values) ? values[0] : null;
    const rawMeta = Array.isArray(values) ? values[1] : null;
    let meta: StoredGhostMeta | undefined;
    if (typeof rawMeta === 'string' && rawMeta.length > 0) {
      try {
        meta = JSON.parse(rawMeta) as StoredGhostMeta;
      } catch {
        meta = undefined;
      }
    }
    if (typeof rawCode === 'string' && rawCode.length > 0) {
      if (meta && Number.isFinite(meta.expiresAtMs) && nowMs >= meta.expiresAtMs) {
        return { status: 'expired', ghostCode: null, meta };
      }
      return { status: 'available', ghostCode: rawCode, meta };
    }
    if (meta) {
      return { status: 'expired', ghostCode: null, meta };
    }
    return { status: 'not_found', ghostCode: null };
  }
}

interface ExpiringString {
  value: string;
  expiresAtMs?: number;
}

interface MemoryBucket {
  zset: Array<{ id: string; score: number }>;
  meta: Map<string, string>;
  expiresAtMs?: number;
}

export class InMemoryLeaderboardStore implements LeaderboardKvStore {
  private buckets = new Map<string, MemoryBucket>();
  private strings = new Map<string, ExpiringString>();
  private rateCounters = new Map<string, { count: number; expiresAtMs: number }>();
  public failNextWrite = false;
  public nowOverrideMs: number | null = null;

  constructor(private readonly nowFn: () => number = () => Date.now()) {}

  private currentNowMs(explicitNow?: number): number {
    return this.nowOverrideMs ?? explicitNow ?? this.nowFn();
  }

  private getString(key: string, nowMs: number): string | null {
    const item = this.strings.get(key);
    if (!item) return null;
    if (item.expiresAtMs !== undefined && nowMs >= item.expiresAtMs) {
      this.strings.delete(key);
      return null;
    }
    return item.value;
  }

  private getActiveBucket(key: string, nowMs: number): MemoryBucket | null {
    const bucket = this.buckets.get(key);
    if (!bucket) return null;
    if (bucket.expiresAtMs !== undefined && nowMs >= bucket.expiresAtMs) {
      this.buckets.delete(key);
      return null;
    }
    return bucket;
  }

  async submitAtomic(params: AtomicSubmitParams): Promise<AtomicSubmitOutcome> {
    const nowMs = this.currentNowMs(params.nowMs);
    if (this.failNextWrite) {
      this.failNextWrite = false;
      throw new Error('SIMULATED_KV_WRITE_FAILURE');
    }

    const existing = this.getString(`lb:idem:${params.idemKey}`, nowMs);
    if (existing) {
      return { status: 'deduplicated', entry: JSON.parse(existing) as StoredRecord };
    }

    const rlKey = `lb:rl:${params.rateLimitKey}`;
    const prevRl = this.rateCounters.get(rlKey);
    let activeRl = prevRl && nowMs < prevRl.expiresAtMs ? prevRl : undefined;
    if (!activeRl) {
      activeRl = { count: 0, expiresAtMs: nowMs + params.rateLimitWindowSec * 1000 };
    }
    activeRl.count += 1;
    this.rateCounters.set(rlKey, activeRl);
    if (activeRl.count > params.rateLimitMax) {
      return {
        status: 'rate_limited',
        retryAfterSec: Math.max(1, Math.ceil((activeRl.expiresAtMs - nowMs) / 1000)),
      };
    }

    const serialized = JSON.stringify(params.entry);
    for (const b of params.buckets) {
      let bucket = this.getActiveBucket(b.key, nowMs);
      if (!bucket) {
        bucket = { zset: [], meta: new Map() };
        this.buckets.set(b.key, bucket);
      }
      bucket.meta.set(params.id, serialized);
      const existingIdx = bucket.zset.findIndex(item => item.id === params.id);
      if (existingIdx >= 0) bucket.zset.splice(existingIdx, 1);
      bucket.zset.push({ id: params.id, score: params.score });
      bucket.zset.sort((a, bItem) => (a.score !== bItem.score ? a.score - bItem.score : a.id.localeCompare(bItem.id)));
      if (b.ttlSec && b.ttlSec > 0) {
        bucket.expiresAtMs = nowMs + b.ttlSec * 1000;
      }
      if (bucket.zset.length > params.maxBucketEntries) {
        const overflow = bucket.zset.splice(params.maxBucketEntries);
        for (const rm of overflow) bucket.meta.delete(rm.id);
      }
    }

    if (params.ghostCode) {
      this.strings.set(`lb:ghost:${params.id}`, {
        value: params.ghostCode,
        expiresAtMs: nowMs + params.ghostTtlSec * 1000,
      });
      if (params.ghostMeta) {
        this.strings.set(`lb:ghostmeta:${params.id}`, {
          value: JSON.stringify(params.ghostMeta),
        });
      }
    }

    this.strings.set(`lb:idem:${params.idemKey}`, {
      value: serialized,
      expiresAtMs: nowMs + 86_400_000,
    });

    return { status: 'created', entry: params.entry };
  }

  async queryBucket(bucketKey: string, limit: number, nowMsRaw: number): Promise<BucketQueryOutcome> {
    const nowMs = this.currentNowMs(nowMsRaw);
    const bucket = this.getActiveBucket(bucketKey, nowMs);
    if (!bucket) return { entries: [] };

    const records: StoredRecord[] = [];
    for (const item of bucket.zset) {
      const cell = bucket.meta.get(item.id);
      if (!cell) continue;
      try {
        const parsed = JSON.parse(cell) as StoredRecord;
        if (parsed && typeof parsed.time === 'number' && typeof parsed.id === 'string') {
          records.push(parsed);
        }
      } catch {
        // skip malformed
      }
    }
    records.sort(compareStoredRecords);
    const top = records.slice(0, limit);
    return {
      entries: top.map(record => {
        let ghostStatus: GhostAvailabilityStatus = 'none';
        if (record.hasGhost) {
          const liveCode = this.getString(`lb:ghost:${record.id}`, nowMs);
          const expMs = record.ghostExpiresAt ? Date.parse(record.ghostExpiresAt) : Infinity;
          const alive = Boolean(liveCode) && (!Number.isFinite(expMs) || nowMs < expMs);
          ghostStatus = alive ? 'available' : 'expired';
        }
        return { record, ghostStatus };
      }),
    };
  }

  async getGhost(ghostId: string, nowMsRaw: number): Promise<GhostQueryOutcome> {
    const nowMs = this.currentNowMs(nowMsRaw);
    const rawMeta = this.getString(`lb:ghostmeta:${ghostId}`, nowMs);
    let meta: StoredGhostMeta | undefined;
    if (rawMeta) {
      try {
        meta = JSON.parse(rawMeta) as StoredGhostMeta;
      } catch {
        meta = undefined;
      }
    }
    const rawCode = this.getString(`lb:ghost:${ghostId}`, nowMs);
    if (rawCode) {
      if (meta && Number.isFinite(meta.expiresAtMs) && nowMs >= meta.expiresAtMs) {
        return { status: 'expired', ghostCode: null, meta };
      }
      return { status: 'available', ghostCode: rawCode, meta };
    }
    if (meta) return { status: 'expired', ghostCode: null, meta };
    return { status: 'not_found', ghostCode: null };
  }

  /** Test-only helper to inspect bucket integrity after simulated failures. */
  public debugDumpBucket(bucketKey: string): { zsetIds: string[]; metaIds: string[] } {
    const bucket = this.buckets.get(bucketKey);
    return {
      zsetIds: bucket ? bucket.zset.map(z => z.id) : [],
      metaIds: bucket ? [...bucket.meta.keys()] : [],
    };
  }
}
/*! @preserve provenance:NyxKy */
