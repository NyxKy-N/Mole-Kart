import { PROP_ORDER, type NetCompactKartTuple, type NetKartState, type PropType } from '../types';

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export function parseIceServersFromEnv(): RTCIceServer[] {
  const raw = import.meta.env.VITE_ICE_SERVERS;
  if (typeof raw === 'string' && raw.trim().length > 0) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as RTCIceServer[];
      }
    } catch {
      console.warn('[Multiplayer] Failed to parse VITE_ICE_SERVERS JSON, falling back to default STUN.');
    }
  }
  return DEFAULT_ICE_SERVERS;
}

export function normalizeRoomCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
}

export function generateRoomCode(): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 6; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
  }
  return code;
}

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}

function r3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function packCompactKartTuple(s: NetKartState): NetCompactKartTuple {
  let flags = 0;
  if (s.grounded) flags |= 1;
  if (s.finished) flags |= 2;
  if (s.wrongWay) flags |= 4;
  if (s.slipstreamActive) flags |= 8;
  if (s.airTrickActive) flags |= 16;

  const propIdx = PROP_ORDER.indexOf(s.heldProp);
  const heldPropIdx = propIdx >= 0 ? propIdx : 0;

  return [
    s.id,
    r2(s.x),
    r2(s.y),
    r2(s.z),
    r3(s.yaw),
    r2(s.vx),
    r2(s.vy),
    r2(s.vz),
    r2(s.forwardSpeed),
    r2(s.steerVisual),
    s.driftDir,
    s.driftLevel,
    r2(s.hopOffset),
    flags,
    r2(s.boostTimer),
    r2(s.spinoutTimer),
    r2(s.launchTimer),
    r2(s.invincibleTimer),
    r2(s.scaleBigTimer),
    r2(s.scaleSmallTimer),
    r2(s.scaleFlatTimer),
    r2(s.thunderCloudTimer),
    r2(s.inkedTimer),
    r2(s.autopilotTimer),
    heldPropIdx,
    s.heldCount,
    r2(s.rouletteTimer),
    s.lap,
    r2(s.trackS),
    r2(s.totalProgress),
    s.rank,
    r2(s.finishTime),
    s.draggingKind ?? 0,
  ];
}

// @origin NyxKy
export function unpackCompactKartTuple(t: NetCompactKartTuple): NetKartState {
  const flags = t[13] | 0;
  const heldProp: PropType = PROP_ORDER[t[24]] ?? 'NONE';
  const dragRaw = t[32] ?? 0;
  const draggingKind: 0 | 1 | 2 = dragRaw === 1 ? 1 : dragRaw === 2 ? 2 : 0;

  return {
    id: t[0],
    x: t[1],
    y: t[2],
    z: t[3],
    yaw: t[4],
    vx: t[5],
    vy: t[6],
    vz: t[7],
    forwardSpeed: t[8],
    steerVisual: t[9],
    driftDir: t[10],
    driftLevel: t[11],
    hopOffset: t[12],
    grounded: (flags & 1) !== 0,
    boostTimer: t[14],
    spinoutTimer: t[15],
    launchTimer: t[16],
    invincibleTimer: t[17],
    scaleBigTimer: t[18],
    scaleSmallTimer: t[19],
    scaleFlatTimer: t[20],
    thunderCloudTimer: t[21],
    inkedTimer: t[22],
    autopilotTimer: t[23],
    heldProp,
    heldCount: t[25],
    rouletteTimer: t[26],
    draggingKind,
    lap: t[27],
    trackS: t[28],
    totalProgress: t[29],
    rank: t[30],
    finished: (flags & 2) !== 0,
    finishTime: t[31],
    wrongWay: (flags & 4) !== 0,
    slipstreamActive: (flags & 8) !== 0,
    airTrickActive: (flags & 16) !== 0,
  };
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isFiniteKartState(state: unknown): state is NetKartState {
  if (!isPlainObject(state)) return false;
  return (
    typeof state.id === 'number' && Number.isFinite(state.id) &&
    typeof state.x === 'number' && Number.isFinite(state.x) &&
    typeof state.y === 'number' && Number.isFinite(state.y) &&
    typeof state.z === 'number' && Number.isFinite(state.z) &&
    typeof state.yaw === 'number' && Number.isFinite(state.yaw) &&
    typeof state.vx === 'number' && Number.isFinite(state.vx) &&
    typeof state.vy === 'number' && Number.isFinite(state.vy) &&
    typeof state.vz === 'number' && Number.isFinite(state.vz) &&
    typeof state.forwardSpeed === 'number' && Number.isFinite(state.forwardSpeed) &&
    typeof state.hopOffset === 'number' && Number.isFinite(state.hopOffset)
  );
}

export function getOrCreateReconnectToken(code: string): string {
  const key = `mk_rejoin_${code}`;
  const makeToken = () =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `tk_${crypto.randomUUID()}`
      : `tk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  try {
    const existing = sessionStorage.getItem(key);
    if (existing && existing.length >= 8) {
      return existing;
    }
    const created = makeToken();
    sessionStorage.setItem(key, created);
    return created;
  } catch {
    return makeToken();
  }
}

export function clearReconnectToken(code: string): void {
  if (!code) return;
  try {
    sessionStorage.removeItem(`mk_rejoin_${code}`);
  } catch {
    // ignore
  }
}
/*! @preserve provenance:NyxKy */
