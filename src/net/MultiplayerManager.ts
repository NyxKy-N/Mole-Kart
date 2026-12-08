import { normalizeAccessories, normalizeLivery, raceCapacity, type CarAccessoriesConfig, type RaceCapacity } from '../types';
import type Peer from 'peerjs';
import type { DataConnection, PeerOptions } from 'peerjs';
import {
  PROP_ORDER,
  type AiDifficulty,
  type IceConnectionStatus,
  type LobbyPlayer,
  type LobbyState,
  type NetCompactKartTuple,
  type NetItemEffectEvent,
  type NetItemSnapshot,
  type NetKartState,
  type NetMessage,
  type NetRacePreparePayload,
  type PropType,
  type RaceMode,
  type RacerResult,
} from '../types';

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PEER_PREFIX = 'molekart-v1-';
const SPECTATOR_SLOTS = 6;
const HEARTBEAT_INTERVAL_MS = 1500;
const HEARTBEAT_TIMEOUT_MS = 7000;
const STATE_SEND_INTERVAL_MS = 50; // 20 Hz
const REJOIN_GRACE_MS = 25_000;
const EMOTE_TTL_MS = 3200;
const CLIENT_RECONNECT_DELAYS_MS = [1200, 3500, 5000];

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
    finished: (flags & 2) !== 0,
    wrongWay: (flags & 4) !== 0,
    slipstreamActive: (flags & 8) !== 0,
    airTrickActive: (flags & 16) !== 0,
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
    lap: t[27],
    trackS: t[28],
    totalProgress: t[29],
    rank: t[30],
    finishTime: t[31],
    draggingKind,
  };
}

interface TransportLink {
  remotePeerId: string;
  send: (msg: NetMessage) => void;
  sendRaw?: (serialized: string) => void;
  close: () => void;
  getBufferedAmount: () => number;
}

interface PeerRecord {
  link: TransportLink;
  lastSeenMs: number;
  lastPingSentMs: number;
  pingMs: number;
}

interface DisconnectedSlotEntry {
  token: string;
  oldPeerId: string;
  slotIndex: number;
  nickname: string;
  charId: number;
  carId?: number;
  timerId: number;
}

type LocalSignalMsg =
  | { kind: 'offer'; from: string; to: string; sdp: RTCSessionDescriptionInit }
  | { kind: 'answer'; from: string; to: string; sdp: RTCSessionDescriptionInit }
  | { kind: 'ice'; from: string; to: string; candidate: RTCIceCandidateInit }
  | { kind: 'reject'; from: string; to: string; reason: string };

export class MultiplayerManager {
  public isHost = false;
  public isConnected = false;
  public roomCode = '';
  public localPeerId = '';
  public lobbyState: LobbyState | null = null;
  public hostClockOffsetMs = 0;
  public localPingMs = 0;

  private peer: Peer | null = null;
  private localSignalBc: BroadcastChannel | null = null;
  private localRtcConns = new Map<string, RTCPeerConnection>();
  private peerJsConns = new Map<string, DataConnection>();
  private hostPeerJsConn: DataConnection | null = null;
  private usingLocalFallback = false;

  private guests = new Map<string, PeerRecord>();
  private hostLink: TransportLink | null = null;
  private hostLastSeenMs = 0;
  private hostEpoch = 0;
  private hostPeerJsId = '';
  private clockSamples: Array<{ rtt: number; offset: number }> = [];

  private heartbeatTimer: number | null = null;
  private lastStateSentMs = 0;
  private loadedPeers = new Set<string>();
  private racingPeers = new Set<string>();
  private rejoiningPeers = new Set<string>();
  private awaitingRaceGo = false;
  private activeRacePayload: NetRacePreparePayload | null = null;
  private destroyed = false;
  private wasKicked = false;
  private transferInProgress = false;
  private reconnecting = false;
  private reconnectAbortToken = 0;

  private bannedPeerIds = new Set<string>();
  private bannedTokens = new Set<string>();
  private peerToToken = new Map<string, string>();
  private disconnectedSlots = new Map<string, DisconnectedSlotEntry>();
  private emoteTimers = new Map<string, number>();

  private lastNickname = '车手';
  private lastCharId = 3003;
  private lastCarId: number | undefined = undefined;
  private localReconnectToken = '';

  private pendingJoinResolve: (() => void) | null = null;
  private pendingJoinReject: ((err: Error) => void) | null = null;

  // Callbacks
  public onLobbyUpdate?: (state: LobbyState) => void;
  public onStatusChange?: (text: string) => void;
  public onError?: (reason: string) => void;
  public onKicked?: (reason: string) => void;
  public onHostTransferred?: (newHostPeerId: string, isLocalHost: boolean) => void;
  public onBattleFeed?: (text: string, kind: 'hit' | 'overtake' | 'cup') => void;
  public onReconnecting?: (attempt: number, maxAttempts: number) => void;
  public onReconnected?: () => void;
  public onPlayerRejoin?: (newPeerId: string, slotIndex: number, oldPeerId: string) => void;
  public onRacePrepare?: (payload: NetRacePreparePayload) => void;
  public onRaceSpectate?: (msg: Extract<NetMessage, { type: 'race_spectate' }>) => void;
  public onRaceGo?: (startAtHostMs: number, volcanoClock: number) => void;
  public onGuestKartState?: (peerId: string, state: NetKartState, compact?: NetCompactKartTuple) => void;
  public onWorldSnapshot?: (msg: Extract<NetMessage, { type: 'world_snapshot' }>) => void;
  public onItemUseReq?: (
    peerId: string,
    kartId: number,
    throwForward?: boolean,
    action?: 'drag_start' | 'drag_cancel' | 'use',
  ) => void;
  public onItemEffect?: (effect: NetItemEffectEvent) => void;
  public onRaceResults?: (results: RacerResult[], raceEnded: boolean) => void;
  public onReturnLobby?: (reason?: string) => void;
  public onGuestReturnToLobby?: (peerId: string) => void;
  public onPeerDisconnected?: (peerId: string) => void;
  public onHostDisconnected?: (reason: string) => void;
  public onAllGuestsLoaded?: () => void;
  public onPingUpdate?: (pingMs: number) => void;
  public getLiveRaceSnapshot?: () => {
    raceElapsed: number;
    volcanoClock: number;
    finishCountdown: number;
    firstFinisherName: string;
    karts: NetKartState[];
    items: NetItemSnapshot;
  } | null;

  private isLoopbackHost(): boolean {
    const h = window.location.hostname;
    return h === '127.0.0.1' || h === 'localhost';
  }

  private getOrCreateReconnectToken(code: string): string {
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

  private clearReconnectToken(code: string): void {
    if (!code) return;
    try {
      sessionStorage.removeItem(`mk_rejoin_${code}`);
    } catch {
      // ignore
    }
  }

  private buildHostPeerJsId(code: string, epoch: number): string {
    return epoch <= 0 ? `${PEER_PREFIX}${code}` : `${PEER_PREFIX}${code}-h${epoch}`;
  }

  private parseEpochFromPeerJsId(peerJsId: string): number {
    const m = /-h(\d+)$/.exec(peerJsId);
    return m ? Number(m[1]) || 0 : 0;
  }

  private generateGuestPeerId(): string {
    return `${PEER_PREFIX}g-${Math.random().toString(36).slice(2, 9)}`;
  }

  private buildPeerOptions(iceServers: RTCIceServer[]): PeerOptions {
    const opts: PeerOptions = {
      config: { iceServers },
      debug: 1,
    };
    const host = import.meta.env.VITE_PEER_HOST;
    const port = import.meta.env.VITE_PEER_PORT;
    const path = import.meta.env.VITE_PEER_PATH;
    const secure = import.meta.env.VITE_PEER_SECURE;
    if (typeof host === 'string' && host.trim()) {
      opts.host = host.trim();
      if (port) opts.port = Number(port);
      if (path) opts.path = path.trim();
      if (secure !== undefined) opts.secure = secure === 'true';
    }
    return opts;
  }

  async createRoom(
    nickname: string,
    charId: number,
    trackId: string,
    mode: RaceMode,
    fillWithAi: boolean,
    laps = 3,
    aiDifficulty: AiDifficulty = 'normal',
    carId?: number,
    options?: {
      mirrorTrack?: boolean;
      reverseTrack?: boolean;
      crazyItems?: boolean;
      cupRaces?: 0 | 3 | 4;
      raceCapacity?: RaceCapacity;
    },
  ): Promise<string> {
    this.leaveRoom(false);
    this.destroyed = false;
    this.wasKicked = false;
    this.transferInProgress = false;
    this.isHost = true;
    const code = generateRoomCode();
    this.roomCode = code;
    this.hostEpoch = 0;
    const desiredPeerId = this.buildHostPeerJsId(code, 0);
    this.hostPeerJsId = desiredPeerId;
    this.lastNickname = nickname.trim() || '房主';
    this.lastCharId = charId;
    this.lastCarId = carId;
    this.localReconnectToken = this.getOrCreateReconnectToken(code);
    const iceServers = parseIceServersFromEnv();

    this.onStatusChange?.('正在创建 WebRTC 联机房间...');
    const initLobby = (peerId: string) => {
      this.localPeerId = peerId;
      this.isConnected = true;
      this.lobbyState = {
        roomCode: code,
        hostPeerId: peerId,
        trackId,
        mode,
        laps: Math.max(1, Math.min(5, laps)),
        aiDifficulty,
        fillWithAi,
        raceCapacity: raceCapacity(options?.raceCapacity ?? 8),
        inRace: false,
        mirrorTrack: options?.mirrorTrack ?? false,
        reverseTrack: options?.reverseTrack ?? false,
        crazyItems: options?.crazyItems ?? false,
        cupRaces: options?.cupRaces ?? 0,
        cupRaceIndex: 0,
        cupScores: {},
        players: [
          {
            peerId,
            nickname: this.lastNickname,
            charId,
            carId,
            ready: true,
            isHost: true,
            pingMs: 0,
            slotIndex: 0,
            spectating: false,
          },
        ],
      };
      this.startHeartbeatLoop();
      this.onLobbyUpdate?.(this.lobbyState);
      this.onStatusChange?.(`房间已创建：${code}`);
    };

    try {
      await this.openPeerJsHost(desiredPeerId, iceServers);
      this.usingLocalFallback = false;
      initLobby(desiredPeerId);
      return code;
    } catch (err) {
      if (this.isLoopbackHost()) {
        console.warn('[Multiplayer] PeerJS host fallback to local WebRTC BroadcastChannel signaling:', err);
        this.openLocalRtcHost(desiredPeerId, iceServers);
        this.usingLocalFallback = true;
        initLobby(desiredPeerId);
        return code;
      }
      this.leaveRoom(false);
      throw err;
    }
  }

  private async loadPeerCtor(): Promise<typeof Peer> {
    const mod = await import('peerjs');
    return mod.default;
  }

  private async openPeerJsHost(desiredPeerId: string, iceServers: RTCIceServer[]): Promise<void> {
    const PeerCtor = await this.loadPeerCtor();
    return new Promise((resolve, reject) => {
      const peer = new PeerCtor(desiredPeerId, this.buildPeerOptions(iceServers));
      this.peer = peer;
      let settled = false;

      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            peer.destroy();
          } catch {
            // ignore
          }
          if (this.peer === peer) this.peer = null;
          reject(new Error('信令服务器连接超时，请检查网络或配置自定义 ICE/PeerServer'));
        }
      }, 4500);

      peer.on('open', () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve();
      });

      peer.on('connection', (conn) => {
        this.attachPeerJsGuestConn(conn);
      });

      peer.on('error', (err) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          try {
            peer.destroy();
          } catch {
            // ignore
          }
          if (this.peer === peer) this.peer = null;
          reject(err);
        } else {
          console.warn('[Multiplayer] Host peer warning:', err);
        }
      });
    });
  }

  private attachPeerJsGuestConn(conn: DataConnection): void {
    const remoteId = conn.peer;
    if (this.bannedPeerIds.has(remoteId)) {
      conn.on('open', () => {
        conn.send({ type: 'kicked', reason: '你已被房主移出该房间' } satisfies NetMessage);
        window.setTimeout(() => {
          try {
            conn.close();
          } catch {
            // ignore
          }
        }, 60);
      });
      return;
    }

    this.peerJsConns.set(remoteId, conn);
    const link: TransportLink = {
      remotePeerId: remoteId,
      send: (msg) => {
        if (conn.open) {
          conn.send(msg);
        }
      },
      close: () => {
        this.peerJsConns.delete(remoteId);
        try {
          conn.close();
        } catch {
          // ignore
        }
      },
      getBufferedAmount: () =>
        conn.dataChannel?.bufferedAmount ?? (conn as unknown as { bufferSize?: number }).bufferSize ?? 0,
    };
    conn.on('open', () => {
      this.registerGuestLink(link);
    });
    conn.on('data', (data) => {
      this.handleMessageFromGuest(remoteId, data as NetMessage);
    });
    conn.on('close', () => {
      this.peerJsConns.delete(remoteId);
      this.handleGuestDrop(remoteId);
    });
    conn.on('error', () => {
      this.peerJsConns.delete(remoteId);
      this.handleGuestDrop(remoteId);
    });
  }

  private openLocalRtcHost(hostId: string, iceServers: RTCIceServer[]): void {
    const bc = new BroadcastChannel(`mk-rtc-${this.roomCode}`);
    this.localSignalBc = bc;

    bc.onmessage = async (ev) => {
      const sig = ev.data as LocalSignalMsg;
      if (!sig || sig.to !== hostId) return;
      if (sig.kind === 'offer') {
        if (this.bannedPeerIds.has(sig.from)) {
          bc.postMessage({
            kind: 'reject',
            from: hostId,
            to: sig.from,
            reason: '你已被房主移出该房间',
          } satisfies LocalSignalMsg);
          return;
        }
        const prevPc = this.localRtcConns.get(sig.from);
        if (prevPc) {
          try {
            prevPc.close();
          } catch {
            // ignore
          }
        }
        const pc = new RTCPeerConnection({ iceServers });
        this.localRtcConns.set(sig.from, pc);
        pc.onicecandidate = (iceEv) => {
          if (iceEv.candidate) {
            bc.postMessage({
              kind: 'ice',
              from: hostId,
              to: sig.from,
              candidate: iceEv.candidate.toJSON(),
            } satisfies LocalSignalMsg);
          }
        };
        pc.ondatachannel = (dcEv) => {
          const dc = dcEv.channel;
          const link: TransportLink = {
            remotePeerId: sig.from,
            send: (msg) => {
              if (dc.readyState === 'open') dc.send(JSON.stringify(msg));
            },
            sendRaw: (serialized) => {
              if (dc.readyState === 'open') dc.send(serialized);
            },
            close: () => {
              try {
                dc.close();
                pc.close();
              } catch {
                // ignore
              }
            },
            getBufferedAmount: () => dc.bufferedAmount,
          };
          dc.onopen = () => this.registerGuestLink(link);
          dc.onmessage = (m) => {
            try {
              this.handleMessageFromGuest(sig.from, JSON.parse(String(m.data)) as NetMessage);
            } catch {
              // ignore
            }
          };
          dc.onclose = () => this.handleGuestDrop(sig.from);
          dc.onerror = () => this.handleGuestDrop(sig.from);
        };
        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'failed' || pc.connectionState === 'closed' || pc.connectionState === 'disconnected') {
            this.handleGuestDrop(sig.from);
          }
        };
        await pc.setRemoteDescription(sig.sdp);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        bc.postMessage({
          kind: 'answer',
          from: hostId,
          to: sig.from,
          sdp: answer,
        } satisfies LocalSignalMsg);
      } else if (sig.kind === 'ice') {
        const pc = this.localRtcConns.get(sig.from);
        if (pc) {
          try {
            await pc.addIceCandidate(sig.candidate);
          } catch {
            // ignore
          }
        }
      }
    };
  }

  async joinRoom(rawCode: string, nickname: string, charId: number, carId?: number): Promise<void> {
    const code = normalizeRoomCode(rawCode);
    if (code.length !== 6) {
      throw new Error('请输入有效的 6 位房间码');
    }

    this.leaveRoom(false);
    this.destroyed = false;
    this.wasKicked = false;
    this.transferInProgress = false;
    this.isHost = false;
    this.roomCode = code;
    this.hostEpoch = 0;
    const hostPeerId = this.buildHostPeerJsId(code, 0);
    this.hostPeerJsId = hostPeerId;
    const guestPeerId = this.generateGuestPeerId();
    this.localPeerId = guestPeerId;
    this.lastNickname = nickname.trim() || '车手';
    this.lastCharId = charId;
    this.lastCarId = carId;
    this.localReconnectToken = this.getOrCreateReconnectToken(code);

    this.onStatusChange?.(`正在加入房间 ${code}...`);

    try {
      await this.connectToHostAndJoin(
        guestPeerId,
        hostPeerId,
        {
          type: 'join_req',
          nickname: this.lastNickname,
          charId,
          carId,
          reconnectToken: this.localReconnectToken,
        },
        6500,
      );
    } catch (err) {
      this.leaveRoom(false);
      throw err;
    }
  }

  private async connectToHostAndJoin(
    guestPeerId: string,
    hostPeerId: string,
    initialReq: NetMessage,
    responseTimeoutMs: number,
    preferLocalFallback = false,
  ): Promise<void> {
    const iceServers = parseIceServersFromEnv();

    const completeJoin = (link: TransportLink) =>
      new Promise<void>((resolve, reject) => {
        this.hostLink = link;
        this.hostLastSeenMs = Date.now();
        const timeout = window.setTimeout(() => {
          this.pendingJoinResolve = null;
          this.pendingJoinReject = null;
          reject(new Error('房间响应超时，请确认房间码或房主是否在线'));
        }, responseTimeoutMs);

        this.pendingJoinResolve = () => {
          window.clearTimeout(timeout);
          this.pendingJoinResolve = null;
          this.pendingJoinReject = null;
          this.isConnected = true;
          this.startHeartbeatLoop();
          resolve();
        };
        this.pendingJoinReject = (err: Error) => {
          window.clearTimeout(timeout);
          this.pendingJoinResolve = null;
          this.pendingJoinReject = null;
          reject(err);
        };

        link.send(initialReq);
      });

    if (preferLocalFallback && this.isLoopbackHost()) {
      const link = await this.openLocalRtcGuest(guestPeerId, hostPeerId, this.roomCode, iceServers);
      this.usingLocalFallback = true;
      await completeJoin(link);
      return;
    }

    try {
      const link = await this.openPeerJsGuest(guestPeerId, hostPeerId, iceServers);
      this.usingLocalFallback = false;
      await completeJoin(link);
      return;
    } catch (err) {
      if (this.isLoopbackHost()) {
        console.warn('[Multiplayer] PeerJS guest fallback to local WebRTC BroadcastChannel signaling:', err);
        const link = await this.openLocalRtcGuest(guestPeerId, hostPeerId, this.roomCode, iceServers);
        this.usingLocalFallback = true;
        await completeJoin(link);
        return;
      }
      throw err;
    }
  }

  private async openPeerJsGuest(guestId: string, hostId: string, iceServers: RTCIceServer[]): Promise<TransportLink> {
    const PeerCtor = await this.loadPeerCtor();
    return new Promise((resolve, reject) => {
      const peer = new PeerCtor(guestId, this.buildPeerOptions(iceServers));
      this.peer = peer;
      let settled = false;

      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            peer.destroy();
          } catch {
            // ignore
          }
          if (this.peer === peer) this.peer = null;
          reject(new Error('无法连接信令或找不到该房间'));
        }
      }, 5000);

      peer.on('open', () => {
        const reliableConn = peer.connect(hostId, { reliable: true });
        this.hostPeerJsConn = reliableConn;
        const link: TransportLink = {
          remotePeerId: hostId,
          send: (msg) => {
            if (reliableConn.open) reliableConn.send(msg);
          },
          close: () => {
            if (this.hostPeerJsConn === reliableConn) {
              this.hostPeerJsConn = null;
            }
            try {
              reliableConn.close();
            } catch {
              // ignore
            }
          },
          getBufferedAmount: () =>
            reliableConn.dataChannel?.bufferedAmount ?? (reliableConn as unknown as { bufferSize?: number }).bufferSize ?? 0,
        };
        reliableConn.on('open', () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          resolve(link);
        });
        reliableConn.on('data', (data) => {
          this.handleMessageFromHost(data as NetMessage);
        });
        reliableConn.on('close', () => {
          if (this.hostPeerJsConn === reliableConn) this.hostPeerJsConn = null;
          if (settled && !this.transferInProgress) {
            this.handleHostDrop('房主已断开连接');
          }
        });
        reliableConn.on('error', () => {
          if (this.hostPeerJsConn === reliableConn) this.hostPeerJsConn = null;
          if (!settled) {
            settled = true;
            window.clearTimeout(timer);
            reject(new Error('与房主建立 WebRTC 数据通道失败'));
          } else if (!this.transferInProgress) {
            this.handleHostDrop('与房主的连接已中断');
          }
        });
      });

      peer.on('error', (err) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          try {
            peer.destroy();
          } catch {
            // ignore
          }
          if (this.peer === peer) this.peer = null;
          reject(err);
        }
      });
    });
  }

  private openLocalRtcGuest(
    guestId: string,
    hostId: string,
    code: string,
    iceServers: RTCIceServer[],
  ): Promise<TransportLink> {
    return new Promise((resolve, reject) => {
      const bc = new BroadcastChannel(`mk-rtc-${code}`);
      this.localSignalBc = bc;
      const pc = new RTCPeerConnection({ iceServers });
      this.localRtcConns.set(hostId, pc);
      const dc = pc.createDataChannel('molekart', { ordered: true });
      let settled = false;

      const cleanupFailed = () => {
        if (this.localRtcConns.get(hostId) === pc) this.localRtcConns.delete(hostId);
        if (this.localSignalBc === bc) this.localSignalBc = null;
        try { dc.close(); } catch { /* ignore */ }
        try { pc.close(); } catch { /* ignore */ }
        try { bc.close(); } catch { /* ignore */ }
      };

      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanupFailed();
          reject(new Error('本地 WebRTC 房间不存在或响应超时'));
        }
      }, 4500);

      const link: TransportLink = {
        remotePeerId: hostId,
        send: (msg) => {
          if (dc.readyState === 'open') dc.send(JSON.stringify(msg));
        },
        sendRaw: (serialized) => {
          if (dc.readyState === 'open') dc.send(serialized);
        },
        close: () => {
          try {
            dc.close();
            pc.close();
          } catch {
            // ignore
          }
        },
        getBufferedAmount: () => dc.bufferedAmount,
      };

      dc.onopen = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(link);
      };
      dc.onmessage = (ev) => {
        try {
          this.handleMessageFromHost(JSON.parse(String(ev.data)) as NetMessage);
        } catch {
          // ignore
        }
      };
      dc.onclose = () => {
        if (settled && !this.transferInProgress) this.handleHostDrop('房主已离开房间');
      };
      dc.onerror = () => {
        if (settled && !this.transferInProgress) this.handleHostDrop('与房主连接异常中断');
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          bc.postMessage({
            kind: 'ice',
            from: guestId,
            to: hostId,
            candidate: ev.candidate.toJSON(),
          } satisfies LocalSignalMsg);
        }
      };
      pc.onconnectionstatechange = () => {
        if (
          settled &&
          !this.transferInProgress &&
          (pc.connectionState === 'failed' || pc.connectionState === 'closed' || pc.connectionState === 'disconnected')
        ) {
          this.handleHostDrop('房主连接已断开');
        }
      };

      bc.onmessage = async (ev) => {
        const sig = ev.data as LocalSignalMsg;
        if (!sig || sig.to !== guestId) return;
        if (sig.kind === 'reject') {
          if (!settled) {
            settled = true;
            window.clearTimeout(timer);
            cleanupFailed();
            reject(new Error(sig.reason));
          }
        } else if (sig.kind === 'answer') {
          await pc.setRemoteDescription(sig.sdp);
        } else if (sig.kind === 'ice') {
          try {
            await pc.addIceCandidate(sig.candidate);
          } catch {
            // ignore
          }
        }
      };

      void (async () => {
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          if (!settled) {
            bc.postMessage({
              kind: 'offer',
              from: guestId,
              to: hostId,
              sdp: offer,
            } satisfies LocalSignalMsg);
          }
        } catch (err) {
          if (!settled) {
            settled = true;
            window.clearTimeout(timer);
            cleanupFailed();
            reject(err instanceof Error ? err : new Error('本地 WebRTC 握手失败'));
          }
        }
      })();
    });
  }

  private registerGuestLink(link: TransportLink): void {
    const now = Date.now();
    this.guests.set(link.remotePeerId, {
      link,
      lastSeenMs: now,
      lastPingSentMs: now,
      pingMs: 0,
    });
  }

  private tryHandleRejoin(peerId: string, token: string, nickname: string, charId: number, carId?: number): boolean {
    if (!this.isHost || !this.lobbyState || !this.lobbyState.inRace) return false;
    let entry = this.disconnectedSlots.get(token);
    if (entry) {
      window.clearTimeout(entry.timerId);
      this.disconnectedSlots.delete(token);
    } else {
      // Handle race condition where guest reconnects before host's 7s heartbeat timeout fires
      let matchedOldPeerId: string | undefined;
      let matchedSlotIdx = -1;
      let matchedLobbyPlayer: LobbyPlayer | undefined;

      for (const [pId, tok] of this.peerToToken.entries()) {
        if (tok !== token) continue;
        const slotIdx = this.activeRacePayload?.slots.findIndex((s) => s.peerId === pId) ?? -1;
        const lobbyPlayer = this.lobbyState.players.find((p) => p.peerId === pId && !p.spectating);
        if (slotIdx >= 0 || lobbyPlayer) {
          matchedOldPeerId = pId;
          matchedSlotIdx = slotIdx;
          matchedLobbyPlayer = lobbyPlayer;
          break;
        }
      }

      if (!matchedOldPeerId) return false;

      const activeSlot = matchedSlotIdx >= 0 ? this.activeRacePayload?.slots[matchedSlotIdx] : undefined;
      const resolvedSlotIndex = matchedSlotIdx >= 0 ? matchedSlotIdx : matchedLobbyPlayer!.slotIndex;

      entry = {
        token,
        oldPeerId: matchedOldPeerId,
        slotIndex: resolvedSlotIndex,
        nickname: matchedLobbyPlayer?.nickname || activeSlot?.nickname || '车手',
        charId: matchedLobbyPlayer?.charId ?? activeSlot?.charId ?? 3003,
        carId: matchedLobbyPlayer?.carId ?? activeSlot?.carId,
        timerId: 0,
      };

      if (matchedOldPeerId !== peerId) {
        const staleRec = this.guests.get(matchedOldPeerId);
        if (staleRec) {
          // Delete before close() so close -> handleGuestDrop() is a no-op and does not wipe the slot
          this.guests.delete(matchedOldPeerId);
          this.peerJsConns.delete(matchedOldPeerId);
          try {
            staleRec.link.close();
          } catch {
            // ignore
          }
        } else {
          const staleConn = this.peerJsConns.get(matchedOldPeerId);
          if (staleConn) {
            this.peerJsConns.delete(matchedOldPeerId);
            try {
              staleConn.close();
            } catch {
              // ignore
            }
          }
        }
        const staleLocalPc = this.localRtcConns.get(matchedOldPeerId);
        if (staleLocalPc) {
          this.localRtcConns.delete(matchedOldPeerId);
          try {
            staleLocalPc.close();
          } catch {
            // ignore
          }
        }
      }
    }

    if (entry.oldPeerId !== peerId) {
      this.peerToToken.delete(entry.oldPeerId);
      this.loadedPeers.delete(entry.oldPeerId);
    }
    this.peerToToken.set(peerId, token);

    const cleanNick = nickname.trim().slice(0, 14) || entry.nickname;
    const finalCharId = charId || entry.charId;
    const finalCarId = carId ?? entry.carId;

    // Update or restore lobby player entry
    let player = this.lobbyState.players.find((p) => p.peerId === entry.oldPeerId || p.peerId === peerId);
    if (!player) {
      player = {
        peerId,
        nickname: cleanNick,
        charId: finalCharId,
        carId: finalCarId,
        ready: true,
        isHost: false,
        pingMs: 0,
        slotIndex: entry.slotIndex,
        spectating: false,
      };
      this.lobbyState.players.push(player);
    } else {
      player.peerId = peerId;
      player.nickname = cleanNick;
      player.charId = finalCharId;
      player.carId = finalCarId;
      player.spectating = false;
      player.slotIndex = entry.slotIndex;
    }

    if (this.activeRacePayload && this.activeRacePayload.slots[entry.slotIndex]) {
      const slot = this.activeRacePayload.slots[entry.slotIndex];
      slot.controlType = 'human';
      slot.peerId = peerId;
      slot.nickname = cleanNick;
      slot.charId = finalCharId;
      if (finalCarId !== undefined) slot.carId = finalCarId;
    }

    this.racingPeers.delete(entry.oldPeerId);
    this.racingPeers.add(peerId);
    this.rejoiningPeers.add(peerId);

    this.broadcastLobbyState();
    this.onPlayerRejoin?.(peerId, entry.slotIndex, entry.oldPeerId);

    const rec = this.guests.get(peerId);
    if (rec && this.activeRacePayload) {
      rec.link.send({
        type: 'race_prepare',
        payload: {
          ...this.activeRacePayload,
          rejoinSlotIndex: entry.slotIndex,
        },
      });
    }
    return true;
  }

  private isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  private isFiniteKartState(state: unknown): state is NetKartState {
    if (!this.isPlainObject(state)) return false;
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

  private handleMessageFromGuest(peerId: string, rawMsg: unknown): void {
    if (!this.isHost || !this.lobbyState) return;
    if (!this.isPlainObject(rawMsg) || typeof rawMsg.type !== 'string') return;
    const msg = rawMsg as NetMessage;
    const rec = this.guests.get(peerId);
    if (rec) rec.lastSeenMs = Date.now();

    if (this.bannedPeerIds.has(peerId)) {
      rec?.link.send({ type: 'kicked', reason: '你已被房主移出该房间' });
      return;
    }

    switch (msg.type) {
      case 'rejoin_req': {
        if (typeof msg.reconnectToken !== 'string' || typeof msg.nickname !== 'string' ||
            typeof msg.charId !== 'number' || !Number.isFinite(msg.charId)) return;
        const safeCarId = typeof msg.carId === 'number' && Number.isFinite(msg.carId) ? msg.carId : undefined;
        if (this.bannedTokens.has(msg.reconnectToken)) {
          rec?.link.send({ type: 'kicked', reason: '你已被房主移出该房间' });
          return;
        }
        if (this.tryHandleRejoin(peerId, msg.reconnectToken, msg.nickname, msg.charId, safeCarId)) {
          return;
        }
        // Fallback if slot grace expired: let them join as regular/spectator
        this.handleGuestJoinReq(peerId, rec, {
          type: 'join_req',
          nickname: msg.nickname,
          charId: msg.charId,
          carId: safeCarId,
          reconnectToken: msg.reconnectToken,
        });
        break;
      }

      case 'join_req': {
        if (typeof msg.nickname !== 'string' || typeof msg.charId !== 'number' || !Number.isFinite(msg.charId)) return;
        const safeCarId = typeof msg.carId === 'number' && Number.isFinite(msg.carId) ? msg.carId : undefined;
        const safeToken = typeof msg.reconnectToken === 'string' ? msg.reconnectToken.slice(0, 64) : undefined;
        if (safeToken && this.bannedTokens.has(safeToken)) {
          rec?.link.send({ type: 'kicked', reason: '你已被房主移出该房间' });
          return;
        }
        if (safeToken && this.tryHandleRejoin(peerId, safeToken, msg.nickname, msg.charId, safeCarId)) {
          return;
        }
        this.handleGuestJoinReq(peerId, rec, {
          type: 'join_req',
          nickname: msg.nickname,
          charId: msg.charId,
          carId: safeCarId,
          reconnectToken: safeToken,
        });
        break;
      }

      case 'player_update': {
        const p = this.lobbyState.players.find((x) => x.peerId === peerId);
        if (!p) return;
        if (typeof msg.charId === 'number' && Number.isFinite(msg.charId)) p.charId = msg.charId;
        if (typeof msg.carId === 'number' && Number.isFinite(msg.carId)) p.carId = msg.carId;
        if (msg.livery !== undefined) p.livery = normalizeLivery(msg.livery);
        if (msg.accessories !== undefined) p.accessories = normalizeAccessories(msg.accessories);
        if (typeof msg.carLevel === 'number' && Number.isFinite(msg.carLevel)) {
          p.carLevel = Math.max(1, Math.min(4, Math.floor(msg.carLevel)));
        }
        if (typeof msg.ready === 'boolean') p.ready = msg.ready;
        if (typeof msg.nickname === 'string' && msg.nickname.trim()) {
          p.nickname = msg.nickname.trim().slice(0, 14);
        }
        this.broadcastLobbyState();
        break;
      }

      case 'lobby_emote': {
        if (typeof msg.text !== 'string') return;
        const cleanText = msg.text.trim().slice(0, 40);
        if (!cleanText) return;
        this.applyPlayerEmote(peerId, cleanText);
        const outMsg: NetMessage = { type: 'lobby_emote', peerId, text: cleanText };
        for (const g of this.guests.values()) {
          g.link.send(outMsg);
        }
        this.broadcastLobbyState();
        break;
      }

      case 'player_return_lobby': {
        const p = this.lobbyState.players.find((x) => x.peerId === peerId);
        if (p) {
          p.ready = false;
          p.spectating = false;
        }
        this.racingPeers.delete(peerId);
        this.rejoiningPeers.delete(peerId);
        this.broadcastLobbyState();
        this.onGuestReturnToLobby?.(peerId);
        this.checkAllGuestsLoaded();
        break;
      }

      case 'race_version_mismatch':
        if (this.awaitingRaceGo && this.racingPeers.has(peerId)) {
          this.broadcastReturnToLobby('有玩家的赛道版本不同。请大家刷新页面后重新准备。');
        }
        break;

      case 'race_loaded': {
        const expected = this.activeRacePayload?.trackVersion;
        if (!expected || msg.trackVersion !== expected) {
          if (this.awaitingRaceGo && this.racingPeers.has(peerId)) {
            this.broadcastReturnToLobby('有玩家的赛道版本不同。请大家刷新页面后重新准备。');
          }
          return;
        }
        if (this.rejoiningPeers.has(peerId)) {
          this.rejoiningPeers.delete(peerId);
          const live = this.getLiveRaceSnapshot?.();
          if (live && rec) {
            rec.link.send({
              type: 'world_snapshot',
              hostTimeMs: Date.now(),
              raceElapsed: live.raceElapsed,
              volcanoClock: live.volcanoClock,
              finishCountdown: live.finishCountdown,
              firstFinisherName: live.firstFinisherName,
              karts: [],
              kartsCompact: live.karts.map(packCompactKartTuple),
              items: live.items,
            });
            rec.link.send({
              type: 'race_go',
              startAtHostMs: Date.now() - 400,
              volcanoClock: live.volcanoClock,
            });
          }
          return;
        }
        this.loadedPeers.add(peerId);
        this.checkAllGuestsLoaded();
        break;
      }

      case 'kart_state': {
        const validCompact = Array.isArray(msg.compact) && msg.compact.length >= 32 &&
          msg.compact.every(v => typeof v === 'number' && Number.isFinite(v));
        const resolvedState = validCompact
          ? unpackCompactKartTuple(msg.compact!)
          : this.isFiniteKartState(msg.state)
            ? msg.state
            : undefined;
        if (resolvedState) {
          this.onGuestKartState?.(peerId, resolvedState, validCompact ? msg.compact : undefined);
        }
        break;
      }

      case 'item_use_req': {
        if (typeof msg.kartId !== 'number' || !Number.isFinite(msg.kartId)) return;
        this.onItemUseReq?.(peerId, msg.kartId, typeof msg.throwForward === 'boolean' ? msg.throwForward : undefined, msg.action);
        break;
      }

      case 'ping': {
        if (typeof msg.sentAt !== 'number' || !Number.isFinite(msg.sentAt)) return;
        rec?.link.send({ type: 'pong', sentAt: msg.sentAt, responderTimeMs: Date.now(), rttMs: rec.pingMs });
        break;
      }

      case 'pong': {
        if (typeof msg.sentAt !== 'number' || !Number.isFinite(msg.sentAt)) return;
        if (rec) {
          const rtt = Math.max(1, Math.round(Date.now() - msg.sentAt));
          rec.pingMs = rtt;
          const p = this.lobbyState.players.find((x) => x.peerId === peerId);
          if (p) p.pingMs = rtt;
        }
        break;
      }
    }
  }

  private handleGuestJoinReq(
    peerId: string,
    rec: PeerRecord | undefined,
    msg: Extract<NetMessage, { type: 'join_req' }>,
  ): void {
    if (!this.lobbyState) return;
    if (msg.reconnectToken) {
      this.peerToToken.set(peerId, msg.reconnectToken);
    }
    const isSpectatorJoin = this.lobbyState.inRace;
    const capacity = raceCapacity(this.lobbyState.raceCapacity);
    const limit = isSpectatorJoin ? capacity + SPECTATOR_SLOTS : capacity;
    if (this.lobbyState.players.length >= limit) {
      rec?.link.send({ type: 'join_reject', reason: isSpectatorJoin ? '房间人数已达上限' : `房间已满（最多 ${capacity} 人）` });
      return;
    }
    const existing = this.lobbyState.players.find((p) => p.peerId === peerId);
    if (!existing) {
      this.lobbyState.players.push({
        peerId,
        nickname: msg.nickname.trim().slice(0, 14) || `车手${this.lobbyState.players.length + 1}`,
        charId: msg.charId,
        carId: msg.carId,
        ready: false,
        isHost: false,
        pingMs: 0,
        slotIndex: this.lobbyState.players.length,
        spectating: isSpectatorJoin,
      });
      this.reindexSlots();
    }
    this.broadcastLobbyState();
    if (isSpectatorJoin && rec && !this.awaitingRaceGo) this.sendSpectatorSnapshot(rec);
  }

  private sendSpectatorSnapshot(rec: PeerRecord): void {
    const live = this.getLiveRaceSnapshot?.();
    if (!live || !this.activeRacePayload) return;
    rec.link.send({
      type: 'race_spectate',
      payload: this.activeRacePayload,
      raceElapsed: live.raceElapsed,
      volcanoClock: live.volcanoClock,
      finishCountdown: live.finishCountdown,
      firstFinisherName: live.firstFinisherName,
      karts: live.karts,
      items: live.items,
    });
  }

  private handleMessageFromHost(rawMsg: unknown): void {
    if (this.isHost) return;
    if (!this.isPlainObject(rawMsg) || typeof rawMsg.type !== 'string') return;
    const msg = rawMsg as NetMessage;
    this.hostLastSeenMs = Date.now();

    switch (msg.type) {
      case 'join_reject': {
        const reason = typeof msg.reason === 'string' ? msg.reason : '无法加入房间';
        this.pendingJoinReject?.(new Error(reason));
        this.onError?.(reason);
        this.leaveRoom(false);
        break;
      }

      case 'kicked': {
        const reason = typeof msg.reason === 'string' ? msg.reason : '你已被移出房间';
        this.wasKicked = true;
        this.reconnectAbortToken++;
        this.pendingJoinReject?.(new Error(reason));
        this.onError?.(reason);
        this.onKicked?.(reason);
        this.leaveRoom(false);
        this.onHostDisconnected?.(reason);
        break;
      }

      case 'lobby_state': {
        if (!this.isPlainObject(msg.state) || !Array.isArray(msg.state.players)) return;
        this.lobbyState = msg.state;
        this.pendingJoinResolve?.();
        const me = msg.state.players.find((p) => p.peerId === this.localPeerId);
        if (me && me.pingMs > 0) {
          this.localPingMs = me.pingMs;
          this.onPingUpdate?.(me.pingMs);
        }
        this.onLobbyUpdate?.(msg.state);
        break;
      }

      case 'lobby_emote': {
        if (typeof msg.peerId !== 'string' || typeof msg.text !== 'string') return;
        this.applyPlayerEmote(msg.peerId, msg.text);
        if (this.lobbyState) {
          this.onLobbyUpdate?.(this.lobbyState);
        }
        break;
      }

      case 'transfer_host': {
        if (typeof msg.newHostPeerId !== 'string' || typeof msg.nextHostPeerJsId !== 'string') return;
        void this.handleIncomingHostTransfer(msg.newHostPeerId, msg.nextHostPeerJsId);
        break;
      }

      case 'battle_feed': {
        if (typeof msg.text !== 'string') return;
        this.onBattleFeed?.(msg.text, msg.kind);
        break;
      }

      case 'race_prepare': {
        if (!this.isPlainObject(msg.payload) || typeof msg.payload.trackId !== 'string' || !Array.isArray(msg.payload.slots)) return;
        this.pendingJoinResolve?.();
        this.onRacePrepare?.(msg.payload);
        break;
      }

      case 'race_spectate': {
        if (!this.isPlainObject(msg.payload) || !Array.isArray(msg.karts) || !this.isPlainObject(msg.items)) return;
        this.onRaceSpectate?.(msg);
        break;
      }

      case 'race_go': {
        if (typeof msg.startAtHostMs !== 'number' || !Number.isFinite(msg.startAtHostMs) ||
            typeof msg.volcanoClock !== 'number' || !Number.isFinite(msg.volcanoClock)) return;
        this.onRaceGo?.(msg.startAtHostMs, msg.volcanoClock);
        break;
      }

      case 'world_snapshot': {
        if (!this.isPlainObject(msg.items) || (!Array.isArray(msg.karts) && !Array.isArray(msg.kartsCompact))) return;
        if ((!msg.karts || msg.karts.length === 0) && msg.kartsCompact && msg.kartsCompact.length > 0) {
          const validTuples = msg.kartsCompact.filter(
            t => Array.isArray(t) && t.length >= 32 && t.every(v => typeof v === 'number' && Number.isFinite(v)),
          );
          const unpacked = validTuples.map(unpackCompactKartTuple);
          this.onWorldSnapshot?.({ ...msg, karts: unpacked });
        } else {
          const safeKarts = Array.isArray(msg.karts) ? msg.karts.filter(k => this.isFiniteKartState(k)) : [];
          this.onWorldSnapshot?.({ ...msg, karts: safeKarts });
        }
        break;
      }

      case 'item_effect': {
        if (!this.isPlainObject(msg.effect) || typeof msg.effect.kind !== 'string') return;
        this.onItemEffect?.(msg.effect);
        break;
      }

      case 'race_results': {
        if (!Array.isArray(msg.results)) return;
        this.onRaceResults?.(msg.results, !!msg.raceEnded);
        break;
      }

      case 'return_lobby': {
        this.onReturnLobby?.(typeof msg.reason === 'string' ? msg.reason : undefined);
        break;
      }

      case 'ping': {
        if (typeof msg.sentAt !== 'number' || !Number.isFinite(msg.sentAt)) return;
        this.hostLink?.send({
          type: 'pong',
          sentAt: msg.sentAt,
          responderTimeMs: Date.now(),
        });
        break;
      }

      case 'pong': {
        if (typeof msg.sentAt !== 'number' || !Number.isFinite(msg.sentAt) ||
            typeof msg.responderTimeMs !== 'number' || !Number.isFinite(msg.responderTimeMs)) return;
        const now = Date.now();
        const rtt = Math.max(1, Math.round(now - msg.sentAt));
        this.localPingMs = rtt;
        const estOffset = msg.responderTimeMs - (msg.sentAt + rtt * 0.5);
        this.clockSamples.push({ rtt, offset: estOffset });
        if (this.clockSamples.length > 8) this.clockSamples.shift();
        let best = this.clockSamples[0];
        for (let i = 1; i < this.clockSamples.length; i++) {
          if (this.clockSamples[i].rtt < best.rtt) best = this.clockSamples[i];
        }
        this.hostClockOffsetMs = best.offset;
        this.onPingUpdate?.(rtt);
        break;
      }

      case 'host_left': {
        this.wasKicked = true; // Intentional host exit; do not auto-retry reconnect
        this.handleHostDrop(typeof msg.reason === 'string' ? msg.reason : '房主已离开房间');
        break;
      }
    }
  }

  private applyPlayerEmote(peerId: string, text: string): void {
    if (!this.lobbyState) return;
    const p = this.lobbyState.players.find((x) => x.peerId === peerId);
    if (!p) return;
    const atMs = Date.now();
    p.quickEmote = { text, atMs };

    const prevTimer = this.emoteTimers.get(peerId);
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
    }
    const timer = window.setTimeout(() => {
      this.emoteTimers.delete(peerId);
      if (!this.lobbyState) return;
      const target = this.lobbyState.players.find((x) => x.peerId === peerId);
      if (target && target.quickEmote?.atMs === atMs) {
        target.quickEmote = undefined;
        if (this.isHost) {
          this.broadcastLobbyState();
        } else {
          this.onLobbyUpdate?.(this.lobbyState);
        }
      }
    }, EMOTE_TTL_MS);
    this.emoteTimers.set(peerId, timer);
  }

  private handleGuestDrop(peerId: string): void {
    if (!this.isHost || this.destroyed || this.transferInProgress) return;
    const rec = this.guests.get(peerId);
    if (!rec) return;
    this.guests.delete(peerId);
    this.peerJsConns.delete(peerId);
    const localPc = this.localRtcConns.get(peerId);
    if (localPc) {
      try {
        localPc.close();
      } catch {
        // ignore
      }
      this.localRtcConns.delete(peerId);
    }

    const droppedPlayer = this.lobbyState?.players.find((p) => p.peerId === peerId);
    const token = this.peerToToken.get(peerId);
    const activeSlotIdx = this.activeRacePayload?.slots.findIndex(
      (s) => s.controlType === 'human' && s.peerId === peerId,
    ) ?? -1;

    if (
      this.lobbyState?.inRace &&
      !this.bannedPeerIds.has(peerId) &&
      token &&
      !this.bannedTokens.has(token) &&
      activeSlotIdx >= 0
    ) {
      // Save 25s rejoin grace slot while AI temporarily pilots
      const prevEntry = this.disconnectedSlots.get(token);
      if (prevEntry) window.clearTimeout(prevEntry.timerId);

      const timerId = window.setTimeout(() => {
        this.disconnectedSlots.delete(token);
        if (this.peerToToken.get(peerId) === token) {
          this.peerToToken.delete(peerId);
        }
      }, REJOIN_GRACE_MS);

      this.disconnectedSlots.set(token, {
        token,
        oldPeerId: peerId,
        slotIndex: activeSlotIdx,
        nickname: droppedPlayer?.nickname || this.activeRacePayload?.slots[activeSlotIdx]?.nickname || '车手',
        charId: droppedPlayer?.charId ?? this.activeRacePayload?.slots[activeSlotIdx]?.charId ?? 3003,
        carId: droppedPlayer?.carId ?? this.activeRacePayload?.slots[activeSlotIdx]?.carId,
        timerId,
      });
    } else {
      this.peerToToken.delete(peerId);
    }

    if (this.lobbyState) {
      const prevLen = this.lobbyState.players.length;
      this.lobbyState.players = this.lobbyState.players.filter((p) => p.peerId !== peerId);
      if (this.lobbyState.players.length !== prevLen) {
        this.reindexSlots();
        this.broadcastLobbyState();
      }
    }
    this.loadedPeers.delete(peerId);
    this.racingPeers.delete(peerId);
    this.rejoiningPeers.delete(peerId);
    this.checkAllGuestsLoaded();
    this.onPeerDisconnected?.(peerId);
  }

  private handleHostDrop(reason: string): void {
    if (this.isHost || this.destroyed || this.transferInProgress || !this.isConnected || this.reconnecting) return;

    const shouldAutoReconnect =
      !this.wasKicked &&
      !this.reconnecting &&
      !!this.lobbyState?.inRace &&
      !!this.roomCode &&
      !!this.hostPeerJsId &&
      !!this.localReconnectToken;

    if (shouldAutoReconnect) {
      void this.attemptClientAutoReconnect(reason);
      return;
    }

    this.leaveRoom(false);
    this.onHostDisconnected?.(reason || '房主已断开连接，已安全返回联机大厅');
  }

  private async attemptClientAutoReconnect(initialReason: string): Promise<void> {
    if (this.reconnecting || this.destroyed) return;
    this.reconnecting = true;
    const abortToken = ++this.reconnectAbortToken;

    // Tear down stale transport while preserving room metadata
    this.isConnected = false;
    this.teardownTransportOnly();

    const maxAttempts = CLIENT_RECONNECT_DELAYS_MS.length;
    for (let i = 0; i < maxAttempts; i++) {
      if (this.destroyed || this.wasKicked || abortToken !== this.reconnectAbortToken) {
        this.reconnecting = false;
        return;
      }

      const attempt = i + 1;
      this.onReconnecting?.(attempt, maxAttempts);
      this.onStatusChange?.(`网络中断，正在自动重连 (${attempt}/${maxAttempts})...`);

      await this.sleep(CLIENT_RECONNECT_DELAYS_MS[i]);
      if (this.destroyed || this.wasKicked || abortToken !== this.reconnectAbortToken) {
        this.reconnecting = false;
        return;
      }

      const nextGuestPeerId = this.generateGuestPeerId();
      this.localPeerId = nextGuestPeerId;
      try {
        await this.connectToHostAndJoin(
          nextGuestPeerId,
          this.hostPeerJsId,
          {
            type: 'rejoin_req',
            nickname: this.lastNickname,
            charId: this.lastCharId,
            carId: this.lastCarId,
            reconnectToken: this.localReconnectToken,
          },
          4200,
          this.usingLocalFallback,
        );
        this.reconnecting = false;
        this.onStatusChange?.('重连成功！正在恢复比赛...');
        this.onReconnected?.();
        return;
      } catch {
        this.teardownTransportOnly();
      }
    }

    this.reconnecting = false;
    if (!this.destroyed && abortToken === this.reconnectAbortToken) {
      this.leaveRoom(false);
      this.onHostDisconnected?.(initialReason || '自动重连失败，已返回联机大厅');
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  private teardownTransportOnly(): void {
    this.clockSamples = [];
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.pendingJoinResolve = null;
    this.pendingJoinReject = null;

    for (const rec of this.guests.values()) {
      rec.link.close();
    }
    this.guests.clear();
    this.peerJsConns.clear();
    if (this.hostLink) {
      this.hostLink.close();
      this.hostLink = null;
    }
    this.hostPeerJsConn = null;
    for (const pc of this.localRtcConns.values()) {
      try {
        pc.close();
      } catch {
        // ignore
      }
    }
    this.localRtcConns.clear();
    if (this.localSignalBc) {
      try {
        this.localSignalBc.close();
      } catch {
        // ignore
      }
      this.localSignalBc = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
  }

  private reindexSlots(): void {
    if (!this.lobbyState || this.lobbyState.inRace) return;
    this.lobbyState.players.sort((a, b) => (a.isHost ? -1 : b.isHost ? 1 : a.slotIndex - b.slotIndex));
    const capacity = raceCapacity(this.lobbyState.raceCapacity);
    this.lobbyState.players.forEach((p, idx) => {
      p.slotIndex = idx;
      const spectating = idx >= capacity;
      if (p.spectating && !spectating) p.ready = p.isHost;
      p.spectating = spectating;
    });
  }

  private broadcastLobbyState(): void {
    if (!this.isHost || !this.lobbyState) return;
    const msg: NetMessage = { type: 'lobby_state', state: this.lobbyState };
    for (const rec of this.guests.values()) {
      rec.link.send(msg);
    }
    this.onLobbyUpdate?.(this.lobbyState);
  }

  private startHeartbeatLoop(): void {
    if (this.heartbeatTimer !== null) window.clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = window.setInterval(() => {
      if (this.destroyed || !this.isConnected || this.transferInProgress) return;
      const now = Date.now();
      if (this.isHost) {
        let pingUpdated = false;
        for (const [peerId, rec] of [...this.guests.entries()]) {
          if (now - rec.lastSeenMs > HEARTBEAT_TIMEOUT_MS) {
            this.handleGuestDrop(peerId);
            continue;
          }
          rec.lastPingSentMs = now;
          rec.link.send({ type: 'ping', sentAt: now, hostTimeMs: now });
          pingUpdated = true;
        }
        if (pingUpdated && this.lobbyState && !this.lobbyState.inRace) {
          this.broadcastLobbyState();
        }
      } else {
        if (now - this.hostLastSeenMs > HEARTBEAT_TIMEOUT_MS) {
          this.handleHostDrop('房主连接超时，已返回联机大厅');
          return;
        }
        this.hostLink?.send({ type: 'ping', sentAt: now, hostTimeMs: now });
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  public updateLocalPlayer(patch: {
    charId?: number;
    carId?: number;
    ready?: boolean;
    nickname?: string;
    livery?: string;
    accessories?: CarAccessoriesConfig;
    carLevel?: number;
  }): void {
    if (!this.isConnected || !this.lobbyState) return;
    if (patch.charId !== undefined) this.lastCharId = patch.charId;
    if (patch.carId !== undefined) this.lastCarId = patch.carId;
    if (patch.nickname !== undefined && patch.nickname.trim()) {
      this.lastNickname = patch.nickname.trim().slice(0, 14);
    }

    if (this.isHost) {
      const me = this.lobbyState.players.find((p) => p.peerId === this.localPeerId);
      if (!me) return;
      if (patch.charId !== undefined) me.charId = patch.charId;
      if (patch.carId !== undefined) me.carId = patch.carId;
      if (patch.livery !== undefined) me.livery = normalizeLivery(patch.livery);
      if (patch.accessories !== undefined) me.accessories = normalizeAccessories(patch.accessories);
      if (patch.carLevel !== undefined) me.carLevel = patch.carLevel;
      if (patch.ready !== undefined) me.ready = patch.ready;
      if (patch.nickname !== undefined && patch.nickname.trim()) me.nickname = patch.nickname.trim().slice(0, 14);
      this.broadcastLobbyState();
    } else {
      this.hostLink?.send({ type: 'player_update', ...patch });
    }
  }

  public updateHostSettings(patch: {
    trackId?: string;
    mode?: RaceMode;
    laps?: number;
    aiDifficulty?: AiDifficulty;
    fillWithAi?: boolean;
    raceCapacity?: RaceCapacity;
    inRace?: boolean;
    mirrorTrack?: boolean;
    reverseTrack?: boolean;
    crazyItems?: boolean;
    cupRaces?: 0 | 3 | 4;
    cupRaceIndex?: number;
    cupScores?: Record<string, number>;
    cupRounds?: LobbyState['cupRounds'];
    randomRace?: boolean;
    randomExcludeCustom?: boolean;
    cupExcludeCustom?: boolean;
    randomWeather?: boolean;
  }): void {
    if (!this.isHost || !this.lobbyState) return;
    if (patch.trackId !== undefined) this.lobbyState.trackId = patch.trackId;
    if (patch.mode !== undefined) this.lobbyState.mode = patch.mode;
    if (patch.laps !== undefined) this.lobbyState.laps = Math.max(1, Math.min(5, patch.laps));
    if (patch.aiDifficulty !== undefined) this.lobbyState.aiDifficulty = patch.aiDifficulty;
    if (patch.fillWithAi !== undefined) this.lobbyState.fillWithAi = patch.fillWithAi;
    if (patch.raceCapacity !== undefined && !this.lobbyState.inRace) {
      const capacity = raceCapacity(patch.raceCapacity);
      if (this.lobbyState.players.filter(player => !player.spectating).length <= capacity) {
        this.lobbyState.raceCapacity = capacity;
        this.reindexSlots();
      }
    }
    if (patch.inRace !== undefined) this.lobbyState.inRace = patch.inRace;
    if (patch.mirrorTrack !== undefined) this.lobbyState.mirrorTrack = patch.mirrorTrack;
    if (patch.reverseTrack !== undefined) this.lobbyState.reverseTrack = patch.reverseTrack;
    if (patch.crazyItems !== undefined) this.lobbyState.crazyItems = patch.crazyItems;
    if (patch.cupRaces !== undefined) this.lobbyState.cupRaces = patch.cupRaces;
    if (patch.cupRaceIndex !== undefined) this.lobbyState.cupRaceIndex = patch.cupRaceIndex;
    if (patch.cupScores !== undefined) this.lobbyState.cupScores = { ...patch.cupScores };
    if (patch.cupRounds !== undefined) this.lobbyState.cupRounds = structuredClone(patch.cupRounds);
    if (patch.randomRace !== undefined) this.lobbyState.randomRace = patch.randomRace;
    if (patch.randomExcludeCustom !== undefined) this.lobbyState.randomExcludeCustom = patch.randomExcludeCustom;
    if (patch.cupExcludeCustom !== undefined) this.lobbyState.cupExcludeCustom = patch.cupExcludeCustom;
    if (patch.randomWeather !== undefined) this.lobbyState.randomWeather = patch.randomWeather;
    this.broadcastLobbyState();
  }

  public sendLobbyEmote(text: string): void {
    if (!this.isConnected || !this.lobbyState) return;
    const cleanText = text.trim().slice(0, 40);
    if (!cleanText) return;

    if (this.isHost) {
      this.applyPlayerEmote(this.localPeerId, cleanText);
      const outMsg: NetMessage = { type: 'lobby_emote', peerId: this.localPeerId, text: cleanText };
      for (const rec of this.guests.values()) {
        rec.link.send(outMsg);
      }
      this.broadcastLobbyState();
    } else {
      this.hostLink?.send({ type: 'lobby_emote', peerId: this.localPeerId, text: cleanText });
    }
  }

  public kickPlayer(targetPeerId: string): void {
    if (!this.isHost || !this.lobbyState || targetPeerId === this.localPeerId) return;
    this.bannedPeerIds.add(targetPeerId);
    const tok = this.peerToToken.get(targetPeerId);
    this.peerToToken.delete(targetPeerId);
    if (tok) {
      this.bannedTokens.add(tok);
      const entry = this.disconnectedSlots.get(tok);
      if (entry) {
        window.clearTimeout(entry.timerId);
        this.disconnectedSlots.delete(tok);
      }
    }

    const rec = this.guests.get(targetPeerId);
    if (rec) {
      rec.link.send({ type: 'kicked', reason: '你已被房主移出房间' });
      this.guests.delete(targetPeerId);
      window.setTimeout(() => {
        rec.link.close();
      }, 60);
    }

    const prevLen = this.lobbyState.players.length;
    this.lobbyState.players = this.lobbyState.players.filter((p) => p.peerId !== targetPeerId);
    if (this.lobbyState.players.length !== prevLen) {
      this.reindexSlots();
      this.broadcastLobbyState();
    }
    this.loadedPeers.delete(targetPeerId);
    this.racingPeers.delete(targetPeerId);
    this.rejoiningPeers.delete(targetPeerId);
    this.checkAllGuestsLoaded();
    if (this.lobbyState.inRace) {
      this.onPeerDisconnected?.(targetPeerId);
    }
  }

  public async transferHost(targetPeerId: string): Promise<void> {
    if (!this.isHost || !this.lobbyState || this.lobbyState.inRace || this.transferInProgress) return;
    if (targetPeerId === this.localPeerId || !this.guests.has(targetPeerId)) return;

    this.transferInProgress = true;
    const nextEpoch = this.hostEpoch + 1;
    const nextHostPeerJsId = this.buildHostPeerJsId(this.roomCode, nextEpoch);

    const transferMsg: NetMessage = {
      type: 'transfer_host',
      newHostPeerId: targetPeerId,
      nextHostPeerJsId,
    };
    for (const rec of this.guests.values()) {
      rec.link.send(transferMsg);
    }

    // Allow WebRTC data channel to flush transfer_host before closing host links
    await this.sleep(160);
    if (this.destroyed) return;

    const savedState = this.lobbyState;
    this.teardownTransportOnly();
    this.isHost = false;
    this.isConnected = false;
    this.hostEpoch = nextEpoch;
    this.hostPeerJsId = nextHostPeerJsId;

    const nextGuestId = this.generateGuestPeerId();
    this.localPeerId = nextGuestId;
    if (savedState) {
      savedState.hostPeerId = nextHostPeerJsId;
      for (const p of savedState.players) {
        p.isHost = p.peerId === targetPeerId;
        if (p.peerId === targetPeerId) {
          p.peerId = nextHostPeerJsId;
          p.ready = true;
        }
      }
      this.lobbyState = savedState;
    }

    this.onStatusChange?.('正在移交房主并重连新主机...');
    const reconnected = await this.reconnectAfterTransfer(nextGuestId, nextHostPeerJsId);
    this.transferInProgress = false;
    if (reconnected && !this.destroyed) {
      this.onHostTransferred?.(nextHostPeerJsId, false);
    }
  }

  private async handleIncomingHostTransfer(newHostPeerId: string, nextHostPeerJsId: string): Promise<void> {
    if (this.destroyed || this.transferInProgress || !this.lobbyState) return;
    this.transferInProgress = true;
    const isMePromoted = newHostPeerId === this.localPeerId;
    const nextEpoch = this.parseEpochFromPeerJsId(nextHostPeerJsId) || this.hostEpoch + 1;
    const prevLobby = this.lobbyState;

    this.teardownTransportOnly();
    this.hostEpoch = nextEpoch;
    this.hostPeerJsId = nextHostPeerJsId;

    if (isMePromoted) {
      this.isHost = true;
      this.localPeerId = nextHostPeerJsId;
      const myPrev = prevLobby.players.find((p) => p.peerId === newHostPeerId);
      this.lobbyState = {
        ...prevLobby,
        hostPeerId: nextHostPeerJsId,
        inRace: false,
        players: [
          {
            peerId: nextHostPeerJsId,
            nickname: myPrev?.nickname ?? this.lastNickname,
            charId: myPrev?.charId ?? this.lastCharId,
            carId: myPrev?.carId ?? this.lastCarId,
            ready: true,
            isHost: true,
            pingMs: 0,
            slotIndex: 0,
            spectating: false,
          },
        ],
      };

      const iceServers = parseIceServersFromEnv();
      this.onStatusChange?.('你已成为新房主，正在开启房间信令...');
      if (this.usingLocalFallback && this.isLoopbackHost()) {
        this.openLocalRtcHost(nextHostPeerJsId, iceServers);
      } else {
        try {
          await this.openPeerJsHost(nextHostPeerJsId, iceServers);
          this.usingLocalFallback = false;
        } catch (err) {
          if (this.isLoopbackHost()) {
            this.openLocalRtcHost(nextHostPeerJsId, iceServers);
            this.usingLocalFallback = true;
          } else {
            this.transferInProgress = false;
            this.leaveRoom(false);
            this.onHostDisconnected?.(err instanceof Error ? err.message : '接管房主失败');
            return;
          }
        }
      }
      this.isConnected = true;
      this.transferInProgress = false;
      this.startHeartbeatLoop();
      this.broadcastLobbyState();
      this.onStatusChange?.(`已接管房主：${this.roomCode}`);
      this.onHostTransferred?.(nextHostPeerJsId, true);
    } else {
      this.isHost = false;
      this.isConnected = false;
      const nextGuestId = this.generateGuestPeerId();
      this.localPeerId = nextGuestId;
      this.onStatusChange?.('房主已变更，正在连接到新房主...');
      const reconnected = await this.reconnectAfterTransfer(nextGuestId, nextHostPeerJsId);
      this.transferInProgress = false;
      if (reconnected && !this.destroyed) {
        this.onHostTransferred?.(nextHostPeerJsId, false);
      }
    }
  }

  private async reconnectAfterTransfer(guestPeerId: string, nextHostPeerJsId: string): Promise<boolean> {
    const delays = [450, 750, 1100, 1400, 1800];
    for (let i = 0; i < delays.length; i++) {
      await this.sleep(delays[i]);
      if (this.destroyed || this.wasKicked) return false;
      try {
        await this.connectToHostAndJoin(
          guestPeerId,
          nextHostPeerJsId,
          {
            type: 'join_req',
            nickname: this.lastNickname,
            charId: this.lastCharId,
            carId: this.lastCarId,
            reconnectToken: this.localReconnectToken,
          },
          4500,
          this.usingLocalFallback,
        );
        return true;
      } catch {
        this.teardownTransportOnly();
      }
    }
    if (!this.destroyed) {
      this.leaveRoom(false);
      this.onHostDisconnected?.('房主移交后连接新房主失败，已返回联机大厅');
    }
    return false;
  }

  public startOnlineMatch(payload: NetRacePreparePayload): void {
    if (!this.isHost || !this.lobbyState) return;
    this.lobbyState.inRace = true;
    this.lobbyState.trackId = payload.trackId;
    const racingIds = new Set(payload.slots.filter(slot => slot.controlType === 'human').map(slot => slot.peerId));
    for (const p of this.lobbyState.players) p.spectating = !racingIds.has(p.peerId);
    this.activeRacePayload = payload;
    this.awaitingRaceGo = true;
    this.loadedPeers.clear();
    this.racingPeers.clear();
    this.rejoiningPeers.clear();
    for (const slot of payload.slots) {
      if (slot.controlType === 'human' && slot.peerId && slot.peerId !== this.localPeerId) {
        this.racingPeers.add(slot.peerId);
      }
    }
    this.broadcastLobbyState();
    const msg: NetMessage = { type: 'race_prepare', payload };
    for (const rec of this.guests.values()) {
      if (this.racingPeers.has(rec.link.remotePeerId)) {
        rec.link.send(msg);
      }
    }
    this.onRacePrepare?.(payload);
  }

  public notifyLoaded(trackVersion: string): void {
    if (this.isHost) {
      if (this.activeRacePayload?.trackVersion !== trackVersion) return;
      this.loadedPeers.add(this.localPeerId);
      this.checkAllGuestsLoaded();
    } else {
      this.hostLink?.send({ type: 'race_loaded', trackVersion });
    }
  }

  public reportRaceVersionMismatch(): void {
    this.hostLink?.send({ type: 'race_version_mismatch' });
    this.sendReturnToLobbyRequest();
  }

  private checkAllGuestsLoaded(): void {
    if (!this.isHost || !this.awaitingRaceGo || !this.lobbyState?.inRace) return;
    if (!this.loadedPeers.has(this.localPeerId)) return;
    for (const peerId of this.racingPeers) {
      if (!this.loadedPeers.has(peerId)) return;
    }
    this.onAllGuestsLoaded?.();
  }

  public broadcastRaceGo(startAtHostMs: number, volcanoClock: number): void {
    if (!this.isHost) return;
    this.awaitingRaceGo = false;
    this.loadedPeers.clear();
    const msg: NetMessage = { type: 'race_go', startAtHostMs, volcanoClock };
    for (const rec of this.guests.values()) {
      const player = this.lobbyState?.players.find(p => p.peerId === rec.link.remotePeerId);
      if (player?.spectating) this.sendSpectatorSnapshot(rec);
      else rec.link.send(msg);
    }
    this.onRaceGo?.(startAtHostMs, volcanoClock);
  }

  private snapshotBacklogged(link: TransportLink): boolean {
    return link.getBufferedAmount() > 12 * 1024;
  }

  public shouldSendState(): boolean {
    return this.isConnected && performance.now() - this.lastStateSentMs >= STATE_SEND_INTERVAL_MS;
  }

  public sendGuestKartState(state: NetKartState, force = false, compact?: NetCompactKartTuple): void {
    if (this.isHost || !this.isConnected || !this.hostLink) return;
    const now = performance.now();
    if (!force && now - this.lastStateSentMs < STATE_SEND_INTERVAL_MS) return;
    if (!force && this.snapshotBacklogged(this.hostLink)) return;
    this.lastStateSentMs = now;
    const tuple = compact ?? packCompactKartTuple(state);
    this.hostLink.send({
      type: 'kart_state',
      compact: tuple,
    } as unknown as NetMessage);
  }

  public broadcastWorldSnapshot(
    raceElapsed: number,
    volcanoClock: number,
    karts: NetKartState[],
    items: NetItemSnapshot,
    finishCountdown = -1,
    firstFinisherName = '',
    force = false,
    kartsCompact?: NetCompactKartTuple[],
  ): void {
    if (!this.isHost || !this.isConnected) return;
    const now = performance.now();
    if (!force && now - this.lastStateSentMs < STATE_SEND_INTERVAL_MS) return;
    this.lastStateSentMs = now;
    const compactList = kartsCompact ?? karts.map(packCompactKartTuple);
    const msg: NetMessage = {
      type: 'world_snapshot',
      hostTimeMs: Date.now(),
      raceElapsed,
      volcanoClock,
      finishCountdown,
      firstFinisherName,
      karts: [],
      kartsCompact: compactList,
      items,
    };
    let serialized: string | undefined;
    for (const rec of this.guests.values()) {
      if (force || !this.snapshotBacklogged(rec.link)) {
        if (rec.link.sendRaw) {
          serialized ??= JSON.stringify(msg);
          rec.link.sendRaw(serialized);
        } else {
          rec.link.send(msg);
        }
      }
    }
  }

  public sendItemUseRequest(
    kartId: number,
    throwForward?: boolean,
    action?: 'drag_start' | 'drag_cancel' | 'use',
  ): void {
    if (this.isHost || !this.isConnected) return;
    this.hostLink?.send({ type: 'item_use_req', kartId, throwForward, action });
  }

  public broadcastItemEffect(effect: NetItemEffectEvent): void {
    if (!this.isHost || !this.isConnected) return;
    const msg: NetMessage = { type: 'item_effect', effect };
    let serialized: string | undefined;
    for (const rec of this.guests.values()) {
      if (rec.link.sendRaw) {
        serialized ??= JSON.stringify(msg);
        rec.link.sendRaw(serialized);
      } else {
        rec.link.send(msg);
      }
    }
  }

  public broadcastBattleFeed(text: string, kind: 'hit' | 'overtake' | 'cup'): void {
    if (!this.isConnected) return;
    if (this.isHost) {
      const msg: NetMessage = { type: 'battle_feed', text, kind };
      for (const rec of this.guests.values()) {
        rec.link.send(msg);
      }
      this.onBattleFeed?.(text, kind);
    }
  }

  public broadcastRaceResults(results: RacerResult[], raceEnded = false): void {
    if (!this.isHost || !this.isConnected) return;
    const msg: NetMessage = { type: 'race_results', results, raceEnded };
    for (const rec of this.guests.values()) {
      rec.link.send(msg);
    }
  }

  public sendReturnToLobbyRequest(): void {
    if (this.isHost || !this.isConnected) return;
    this.hostLink?.send({ type: 'player_return_lobby' });
  }

  public broadcastReturnToLobby(reason?: string): void {
    if (!this.isHost || !this.lobbyState) return;
    this.lobbyState.inRace = false;
    this.awaitingRaceGo = false;
    this.activeRacePayload = null;
    this.loadedPeers.clear();
    this.racingPeers.clear();
    this.rejoiningPeers.clear();
    for (const entry of this.disconnectedSlots.values()) {
      window.clearTimeout(entry.timerId);
    }
    this.disconnectedSlots.clear();
    for (const p of this.lobbyState.players) p.ready = p.isHost;
    this.reindexSlots();
    this.broadcastLobbyState();
    for (const rec of this.guests.values()) {
      rec.link.send({ type: 'return_lobby', reason });
    }
    this.onReturnLobby?.(reason);
  }

  public async getIceDiagnostics(): Promise<IceConnectionStatus> {
    if (!this.isConnected) {
      return { mode: 'unknown', rttMs: null, candidateType: '' };
    }

    const pcs: Array<{ pc: RTCPeerConnection; isLocal: boolean }> = [];
    if (this.isHost) {
      for (const conn of this.peerJsConns.values()) {
        const pc = (conn as DataConnection & { peerConnection?: RTCPeerConnection }).peerConnection;
        if (pc) pcs.push({ pc, isLocal: false });
      }
      for (const pc of this.localRtcConns.values()) {
        pcs.push({ pc, isLocal: true });
      }
    } else {
      const hostPc = (this.hostPeerJsConn as (DataConnection & { peerConnection?: RTCPeerConnection }) | null)
        ?.peerConnection;
      if (hostPc) pcs.push({ pc: hostPc, isLocal: false });
      for (const pc of this.localRtcConns.values()) {
        pcs.push({ pc, isLocal: true });
      }
    }

    if (pcs.length === 0) {
      if (this.usingLocalFallback && this.localRtcConns.size > 0) {
        return { mode: 'direct', rttMs: this.localPingMs || null, candidateType: 'host' };
      }
      return { mode: 'unknown', rttMs: this.localPingMs > 0 ? this.localPingMs : null, candidateType: '' };
    }

    let best: IceConnectionStatus = { mode: 'unknown', rttMs: null, candidateType: '' };
    for (const { pc, isLocal } of pcs) {
      const st = await this.inspectPeerConnectionStats(pc, isLocal);
      if (st.mode === 'turn_relay') {
        return st;
      }
      if (st.mode === 'stun' && best.mode !== 'stun') {
        best = st;
      } else if (st.mode === 'direct' && best.mode === 'unknown') {
        best = st;
      } else if (best.rttMs === null && st.rttMs !== null) {
        best.rttMs = st.rttMs;
      }
    }
    return best;
  }

  private async inspectPeerConnectionStats(
    pc: RTCPeerConnection,
    isLocalFallback: boolean,
  ): Promise<IceConnectionStatus> {
    try {
      const stats = await pc.getStats();
      let selectedPairId: string | undefined;
      let activePair: Record<string, unknown> | undefined;

      stats.forEach((report) => {
        const r = report as unknown as Record<string, unknown>;
        if (r.type === 'transport' && typeof r.selectedCandidatePairId === 'string') {
          selectedPairId = r.selectedCandidatePairId;
        }
      });

      if (selectedPairId) {
        const found = stats.get(selectedPairId);
        if (found) activePair = found as unknown as Record<string, unknown>;
      }

      if (!activePair) {
        stats.forEach((report) => {
          if (activePair) return;
          const r = report as unknown as Record<string, unknown>;
          if (r.type === 'candidate-pair' && r.nominated === true && r.state === 'succeeded') {
            activePair = r;
          }
        });
      }

      if (!activePair) {
        stats.forEach((report) => {
          if (activePair) return;
          const r = report as unknown as Record<string, unknown>;
          if (r.type === 'candidate-pair' && r.state === 'succeeded') {
            activePair = r;
          }
        });
      }

      if (activePair) {
        const rttSec = typeof activePair.currentRoundTripTime === 'number' ? activePair.currentRoundTripTime : null;
        const rttMs = rttSec !== null ? Math.round(rttSec * 1000) : null;
        const localCand =
          typeof activePair.localCandidateId === 'string'
            ? (stats.get(activePair.localCandidateId) as unknown as Record<string, unknown> | undefined)
            : undefined;
        const remoteCand =
          typeof activePair.remoteCandidateId === 'string'
            ? (stats.get(activePair.remoteCandidateId) as unknown as Record<string, unknown> | undefined)
            : undefined;

        const localType = typeof localCand?.candidateType === 'string' ? localCand.candidateType : '';
        const remoteType = typeof remoteCand?.candidateType === 'string' ? remoteCand.candidateType : '';
        const candType = localType === 'relay' || remoteType === 'relay' ? 'relay' : localType || remoteType || '';

        let mode: IceConnectionStatus['mode'] = 'unknown';
        if (candType === 'relay') {
          mode = 'turn_relay';
        } else if (candType === 'srflx' || candType === 'prflx') {
          mode = 'stun';
        } else if (candType === 'host') {
          mode = 'direct';
        } else if (isLocalFallback) {
          mode = 'direct';
        }

        return { mode, rttMs, candidateType: candType || (isLocalFallback ? 'host' : '') };
      }
    } catch {
      // ignore getStats failure
    }

    if (isLocalFallback) {
      return { mode: 'direct', rttMs: this.localPingMs > 0 ? this.localPingMs : null, candidateType: 'host' };
    }
    return { mode: 'unknown', rttMs: null, candidateType: '' };
  }

  public leaveRoom(notifyPeers = true): void {
    const outgoingLinks: TransportLink[] = [];
    if (notifyPeers && this.isConnected && this.isHost) {
      const msg: NetMessage = { type: 'host_left', reason: '房主已退出房间，已安全返回联机大厅' };
      for (const rec of this.guests.values()) {
        rec.link.send(msg);
        outgoingLinks.push(rec.link);
      }
    }
    const prevCode = this.roomCode;
    this.reconnectAbortToken++;
    this.reconnecting = false;
    this.destroyed = true;
    this.transferInProgress = false;
    this.isConnected = false;
    this.isHost = false;
    this.roomCode = '';
    this.localPeerId = '';
    this.hostEpoch = 0;
    this.hostPeerJsId = '';
    this.usingLocalFallback = false;
    this.lobbyState = null;
    this.hostClockOffsetMs = 0;
    this.clockSamples = [];
    this.localPingMs = 0;
    this.awaitingRaceGo = false;
    this.loadedPeers.clear();
    this.racingPeers.clear();
    this.rejoiningPeers.clear();
    this.activeRacePayload = null;
    this.bannedPeerIds.clear();
    this.bannedTokens.clear();
    this.peerToToken.clear();
    for (const entry of this.disconnectedSlots.values()) {
      window.clearTimeout(entry.timerId);
    }
    this.disconnectedSlots.clear();
    for (const tid of this.emoteTimers.values()) {
      window.clearTimeout(tid);
    }
    this.emoteTimers.clear();
    if (notifyPeers && prevCode) {
      this.clearReconnectToken(prevCode);
    }

    if (outgoingLinks.length > 0) {
      const oldConns = [...this.localRtcConns.values()];
      const oldBc = this.localSignalBc;
      const oldPeer = this.peer;
      this.guests.clear();
      this.peerJsConns.clear();
      this.localRtcConns.clear();
      this.localSignalBc = null;
      this.peer = null;
      if (this.heartbeatTimer !== null) {
        window.clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      this.pendingJoinResolve = null;
      this.pendingJoinReject = null;
      window.setTimeout(() => {
        for (const link of outgoingLinks) link.close();
        for (const pc of oldConns) {
          try { pc.close(); } catch { /* ignore */ }
        }
        try { oldBc?.close(); } catch { /* ignore */ }
        try { oldPeer?.destroy(); } catch { /* ignore */ }
      }, 100);
      return;
    }

    this.teardownTransportOnly();
  }
}
