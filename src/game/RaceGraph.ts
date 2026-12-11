// nk-trace: NyxKy
import * as THREE from 'three';
import type { RaceNodeData, TrackMeta } from '../types';

export interface GraphEdge {
  from: number;
  to: number;
  ax: number;
  ay?: number;
  az: number;
  bx: number;
  by?: number;
  bz: number;
  length: number;
  dirX: number;
  dirZ: number;
  width: number;
}

export interface ProgressSample {
  edgeIndex: number;
  s: number;           // distance along main loop [0, lapLength)
  lateralOffset: number;
  tangentX: number;
  tangentZ: number;
  roadWidth: number;
  maxSpeed: number | null;
}

export interface MainLoopPoint {
  pos: THREE.Vector3;
  tangentX: number;
  tangentZ: number;
}

export class RaceGraph {
  public nodes = new Map<number, RaceNodeData>();
  public edges: GraphEdge[] = [];
  public adjacency = new Map<number, number[]>();
  public mainLoop: number[] = [];
  public nodeS = new Map<number, number>();
  public lapLength = 100;
  public readonly hasElevation: boolean;
  public readonly sectorFractions: [number, number];
  private readonly timedEdgeLengths = new Map<number, number>();
  private readonly mainEdges = new Set<number>();
  private readonly mainSegments: { edge: GraphEdge; start: number; end: number }[] = [];
  private static readonly GRID_CELL = 24;
  private readonly edgeGrid = new Map<number, number[]>();
  private readonly edgeStamp: Uint32Array;
  private stampCounter = 0;

  public crossOver: { p1: [number, number]; p2: [number, number] } | null = null;
  public recoverPoints: { pos: THREE.Vector3; forward: THREE.Vector3; s: number }[] = [];

  constructor(meta: TrackMeta) {
    this.hasElevation = meta.raceGraph.nodes.some(node => node.y !== undefined);
    for (const n of meta.raceGraph.nodes) {
      this.nodes.set(n.index, n);
    }
    for (const [u, v] of meta.raceGraph.edges) {
      const nu = this.nodes.get(u);
      const nv = this.nodes.get(v);
      if (!nu || !nv) continue;
      const dx = nv.x - nu.x;
      const dz = nv.z - nu.z;
      const length = Math.hypot(dx, dz) || 1;
      const idx = this.edges.length;
      this.edges.push({
        from: u,
        to: v,
        ax: nu.x,
        ay: nu.y,
        az: nu.z,
        bx: nv.x,
        by: nv.y,
        bz: nv.z,
        length,
        dirX: dx / length,
        dirZ: dz / length,
        width: (nu.lwidth + nu.rwidth + nv.lwidth + nv.rwidth) * 0.25,
      });
      if (!this.adjacency.has(u)) this.adjacency.set(u, []);
      this.adjacency.get(u)!.push(idx);
    }

    // Build primary main loop starting from node 0 following first outgoing edge
    const visited = new Set<number>();
    let cur = 0;
    let accumS = 0;
    if (!this.nodes.has(0) && meta.raceGraph.nodes.length > 0) {
      cur = meta.raceGraph.nodes[0].index;
    }
    for (let step = 0; step < this.edges.length + 5; step++) {
      if (visited.has(cur)) break;
      visited.add(cur);
      this.mainLoop.push(cur);
      this.nodeS.set(cur, accumS);
      const outEdges = this.adjacency.get(cur);
      if (!outEdges || outEdges.length === 0) break;
      const e = this.edges[outEdges[0]];
      this.mainEdges.add(outEdges[0]);
      accumS += e.length;
      cur = e.to;
    }
    this.lapLength = Math.max(accumS, 100);

    this.assignShortcutProgress();

    this.crossOver = meta.raceGraph.crossOver;
    if (this.hasElevation) this.alignShortcutProgress();
    this.edgeStamp = new Uint32Array(this.edges.length);
    for (let i = 0; i < this.edges.length; i++) {
      const e = this.edges[i];
      const minCx = Math.floor(Math.min(e.ax, e.bx) / RaceGraph.GRID_CELL);
      const maxCx = Math.floor(Math.max(e.ax, e.bx) / RaceGraph.GRID_CELL);
      const minCz = Math.floor(Math.min(e.az, e.bz) / RaceGraph.GRID_CELL);
      const maxCz = Math.floor(Math.max(e.az, e.bz) / RaceGraph.GRID_CELL);
      for (let cx = minCx; cx <= maxCx; cx++) {
        for (let cz = minCz; cz <= maxCz; cz++) {
          const key = (cx + 2048) * 4096 + (cz + 2048);
          let bucket = this.edgeGrid.get(key);
          if (!bucket) {
            bucket = [];
            this.edgeGrid.set(key, bucket);
          }
          bucket.push(i);
        }
      }
    }
    for (const node of this.mainLoop) {
      const index = this.adjacency.get(node)?.[0];
      if (index === undefined) continue;
      const edge = this.edges[index];
      const start = this.nodeS.get(node) ?? 0;
      this.mainSegments.push({ edge, start, end: start + edge.length });
    }
    const checkpoints = this.hasElevation
      ? [meta.raceGraph.time1[0], meta.raceGraph.time2[0]].map(node => this.nodeS.get(node) ?? 0).sort((a, b) => a - b)
      : [];
    this.sectorFractions = checkpoints.length === 2 && checkpoints[0] > 0 && checkpoints[1] > checkpoints[0]
      ? [checkpoints[0] / this.lapLength, checkpoints[1] / this.lapLength]
      : [1 / 3, 2 / 3];

    // Precompute recover points with their s along the track
    for (const rp of meta.recoverPoints || []) {
      const pos = new THREE.Vector3(rp.pos[0], rp.pos[1], rp.pos[2]);
      const fwd = new THREE.Vector3(rp.forward[0], rp.forward[1], rp.forward[2]).normalize();
      const sample = this.projectPosition(pos.x, pos.z, pos.y);
      this.recoverPoints.push({ pos, forward: fwd, s: sample.s });
    }
  }

  private assignShortcutProgress(): void {
    if (this.nodeS.size >= this.nodes.size) return;

    // Each edge has a departure and an arrival event. At a node, time can advance
    // to the next incident event in edge order for free. Wrapping to the first
    // event costs one pass. This reproduces the old ordered scan's first winner
    // at a merge, including winners that arrive by a longer path in the same pass.
    const first = new Map<number, number>();
    const last = new Map<number, number>();
    const after = new Int32Array(this.edges.length * 2);
    const register = (node: number, event: number) => {
      const previous = last.get(node);
      if (previous === undefined) first.set(node, event);
      else after[previous] = event;
      last.set(node, event);
    };
    for (let index = 0; index < this.edges.length; index++) {
      const edge = this.edges[index];
      register(edge.from, index * 2);
      register(edge.to, index * 2 + 1);
    }
    for (const [node, event] of last) after[event] = first.get(node)!;

    const earliest = new Int32Array(after.length).fill(-1);
    let active: number[] = [];
    let delayed: number[] = [];
    for (const node of this.mainLoop) {
      const event = first.get(node);
      if (event === undefined) continue;
      earliest[event] = 0;
      active.push(event);
    }
    let pass = 0;
    const reach = (event: number, time: number, pending: number[]) => {
      if (earliest[event] >= 0 && earliest[event] <= time) return;
      earliest[event] = time;
      pending.push(event);
    };
    while (active.length) {
      while (active.length) {
        const event = active.pop()!;
        if (earliest[event] !== pass) continue;
        const next = after[event];
        if (next > event) reach(next, pass, active);
        else reach(next, pass + 1, delayed);
        if ((event & 1) === 0) reach(event + 1, pass, active);
      }
      const finished = active;
      active = delayed;
      delayed = finished;
      pass++;
    }

    // Bucket departures by the pass that first reaches them. Appending in edge
    // order preserves both the winner's distance and floating-point addition order.
    const departures: number[][] = [];
    for (let index = 0; index < this.edges.length; index++) {
      const time = earliest[index * 2];
      if (time >= 0) (departures[time] ??= []).push(index);
    }
    for (const queue of departures) {
      if (!queue) continue;
      for (const index of queue) {
        const edge = this.edges[index];
        const start = this.nodeS.get(edge.from);
        if (start !== undefined && !this.nodeS.has(edge.to)) {
          this.nodeS.set(edge.to, (start + edge.length) % this.lapLength);
        }
      }
    }
  }

  private alignShortcutProgress(): void {
    const mainNodes = new Set(this.mainLoop);
    for (const origin of this.mainLoop) {
      for (const fork of this.adjacency.get(origin)?.slice(1) ?? []) {
        const path = [fork], seen = new Set<number>([origin]);
        let next = this.edges[fork].to;
        while (!mainNodes.has(next) && !seen.has(next)) {
          seen.add(next);
          const following = this.adjacency.get(next)?.[0];
          if (following === undefined) break;
          path.push(following);
          next = this.edges[following].to;
        }
        if (!mainNodes.has(next) || next === origin) continue;
        let s = this.nodeS.get(origin)!;
        const span = (this.nodeS.get(next)! - s + this.lapLength) % this.lapLength;
        const length = path.reduce((total, index) => total + this.edges[index].length, 0);
        for (const index of path) {
          const edge = this.edges[index], distance = edge.length * span / length;
          this.nodeS.set(edge.from, s % this.lapLength);
          this.timedEdgeLengths.set(index, distance);
          s += distance;
        }
      }
    }
  }

  projectPosition(
    x: number,
    z: number,
    y?: number,
    mainOnly = false,
    hintEdgeIndex?: number,
    output?: ProgressSample,
  ): ProgressSample {
    let bestDistSq = Infinity;
    let bestEdgeIdx = 0;
    let bestT = 0;

    const testEdge = (i: number) => {
      if (mainOnly && !this.mainEdges.has(i)) return;
      const e = this.edges[i];
      if (!e) return;
      const vx = x - e.ax;
      const vz = z - e.az;
      const dx = e.bx - e.ax;
      const dz = e.bz - e.az;
      const useHeight = y !== undefined && e.ay !== undefined && e.by !== undefined;
      const vy = useHeight ? (y - e.ay!) * 1.5 : 0;
      const dy = useHeight ? (e.by! - e.ay!) * 1.5 : 0;
      const lenSq = e.length * e.length + dy * dy;
      let t = (vx * dx + vy * dy + vz * dz) / (lenSq || 1);
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const px = e.ax + t * dx;
      const pz = e.az + t * dz;
      const dSq = (x - px) * (x - px) + (z - pz) * (z - pz) + (vy - t * dy) ** 2;
      if (dSq < bestDistSq || (dSq === bestDistSq && i < bestEdgeIdx)) {
        bestDistSq = dSq;
        bestEdgeIdx = i;
        bestT = t;
      }
    };

    if (hintEdgeIndex !== undefined && hintEdgeIndex >= 0 && hintEdgeIndex < this.edges.length) {
      testEdge(hintEdgeIndex);
    }

    let solvedByGrid = false;
    if (this.edges.length > 24 && this.edgeGrid.size > 0) {
      this.stampCounter++;
      if (this.stampCounter === 0xffffffff) {
        this.edgeStamp.fill(0);
        this.stampCounter = 1;
      }
      const stamp = this.stampCounter;
      const cell = RaceGraph.GRID_CELL;
      const qcx = Math.floor(x / cell);
      const qcz = Math.floor(z / cell);
      for (let dcx = -1; dcx <= 1; dcx++) {
        for (let dcz = -1; dcz <= 1; dcz++) {
          const bucket = this.edgeGrid.get((qcx + dcx + 2048) * 4096 + (qcz + dcz + 2048));
          if (!bucket) continue;
          for (let k = 0; k < bucket.length; k++) {
            const idx = bucket[k];
            if (this.edgeStamp[idx] === stamp) continue;
            this.edgeStamp[idx] = stamp;
            testEdge(idx);
          }
        }
      }
      const minBoxDist = Math.min(
        x - (qcx - 1) * cell,
        (qcx + 2) * cell - x,
        z - (qcz - 1) * cell,
        (qcz + 2) * cell - z,
      );
      if (bestDistSq < minBoxDist * minBoxDist) {
        solvedByGrid = true;
      }
    }

    if (!solvedByGrid) {
      for (let i = 0; i < this.edges.length; i++) {
        testEdge(i);
      }
    }

    const out = output ?? {
      edgeIndex: 0,
      s: 0,
      lateralOffset: 0,
      tangentX: 0,
      tangentZ: -1,
      roadWidth: 12,
      maxSpeed: null,
    };
    const edge = this.edges[bestEdgeIdx];
    if (!edge) {
      out.edgeIndex = 0;
      out.s = 0;
      out.lateralOffset = 0;
      out.tangentX = 0;
      out.tangentZ = -1;
      out.roadWidth = 12;
      out.maxSpeed = null;
      return out;
    }
    const baseS = this.nodeS.get(edge.from) ?? 0;
    const s = (baseS + bestT * (this.timedEdgeLengths.get(bestEdgeIdx) ?? edge.length)) % this.lapLength;
    // Signed lateral offset (right = +)
    const rightX = -edge.dirZ;
    const rightZ = edge.dirX;
    const px = edge.ax + bestT * (edge.bx - edge.ax);
    const pz = edge.az + bestT * (edge.bz - edge.az);
    const lateralOffset = (x - px) * rightX + (z - pz) * rightZ;
    const destNode = this.nodes.get(edge.to);

    out.edgeIndex = bestEdgeIdx;
    out.s = s;
    out.lateralOffset = lateralOffset;
    out.tangentX = edge.dirX;
    out.tangentZ = edge.dirZ;
    out.roadWidth = edge.width;
    out.maxSpeed = destNode?.maxSpeed ?? null;
    return out;
  }

  getLookaheadTarget(
    currentEdgeIdx: number,
    x: number,
    z: number,
    lookAheadDist: number,
    laneOffset: number,
    allowShortcuts = true,
    output?: { x: number; z: number; tangentX: number; tangentZ: number; maxSpeed: number | null },
  ): { x: number; z: number; tangentX: number; tangentZ: number; maxSpeed: number | null } {
    const out = output ?? { x: 0, z: 0, tangentX: 0, tangentZ: 0, maxSpeed: null };
    const edgeIndex = allowShortcuts || this.mainEdges.has(currentEdgeIdx)
      ? currentEdgeIdx
      : this.projectPosition(x, z, undefined, true).edgeIndex;
    const startEdge = this.edges[edgeIndex];
    if (!startEdge) {
      out.x = x;
      out.z = z;
      out.tangentX = 0;
      out.tangentZ = -1;
      out.maxSpeed = null;
      return out;
    }

    // Find current t on startEdge
    const dx = startEdge.bx - startEdge.ax;
    const dz = startEdge.bz - startEdge.az;
    let t = ((x - startEdge.ax) * dx + (z - startEdge.az) * dz) / (startEdge.length * startEdge.length || 1);
    t = Math.max(0, Math.min(1, t));

    let rem = lookAheadDist;
    let edge = startEdge;
    let edgeDistLeft = (1 - t) * edge.length;

    for (let step = 0; rem > edgeDistLeft && step < this.edges.length + 2; step++) {
      rem -= edgeDistLeft;
      const nextList = this.adjacency.get(edge.to);
      if (!nextList || nextList.length === 0) break;
      const pick = allowShortcuts ? nextList[0] : nextList.find(index => this.mainEdges.has(index)) ?? nextList[0];
      edge = this.edges[pick];
      edgeDistLeft = edge.length;
      t = 0;
    }

    const finalT = Math.min(1, t + rem / (edge.length || 1));
    const cx = edge.ax + finalT * (edge.bx - edge.ax);
    const cz = edge.az + finalT * (edge.bz - edge.az);
    const rightX = -edge.dirZ;
    const rightZ = edge.dirX;
    const clampedLane = Math.max(-edge.width * 0.4, Math.min(edge.width * 0.4, laneOffset));
    const destNode = this.nodes.get(edge.to);

    out.x = cx + rightX * clampedLane;
    out.z = cz + rightZ * clampedLane;
    out.tangentX = edge.dirX;
    out.tangentZ = edge.dirZ;
    out.maxSpeed = destNode?.maxSpeed ?? null;
    return out;
  }

  public getUpcomingTurnHint(
    edgeIndex: number,
    x: number,
    z: number,
  ): { dir: 'left' | 'right'; angleDeg: number } | null {
    const startEdge = this.edges[edgeIndex];
    if (!startEdge) return null;

    const dx = startEdge.bx - startEdge.ax;
    const dz = startEdge.bz - startEdge.az;
    let t = ((x - startEdge.ax) * dx + (z - startEdge.az) * dz) / (startEdge.length * startEdge.length || 1);
    t = Math.max(0, Math.min(1, t));

    let edge = startEdge;
    let dist = (1 - t) * edge.length;
    let totalRad = 0;

    for (let step = 0; step < this.edges.length + 2; step++) {
      if (dist > 55) break;
      const nextList = this.adjacency.get(edge.to);
      if (!nextList || nextList.length === 0) break;
      const nextEdge = this.edges[nextList[0]];
      if (!nextEdge) break;

      if (dist >= 28) {
        const cross = edge.dirX * nextEdge.dirZ - edge.dirZ * nextEdge.dirX;
        const dot = edge.dirX * nextEdge.dirX + edge.dirZ * nextEdge.dirZ;
        totalRad += Math.atan2(cross, dot);
      }

      edge = nextEdge;
      dist += edge.length;
    }

    const angleDeg = (Math.abs(totalRad) * 180) / Math.PI;
    if (angleDeg <= 38) return null;
    // In XZ where +Z is yaw=0 and +X is left (steer=+1): cross < 0 is left, cross > 0 is right
    return {
      dir: totalRad < 0 ? 'left' : 'right',
      angleDeg: Math.round(angleDeg),
    };
  }

  getMainLoopPointAtS(targetS: number, output?: THREE.Vector3 | MainLoopPoint): MainLoopPoint {
    let wrappedS = targetS % this.lapLength;
    if (wrappedS < 0) wrappedS += this.lapLength;
    const point = output && 'pos' in output ? output : { pos: output ?? new THREE.Vector3(), tangentX: 0, tangentZ: -1 };
    let low = 0, high = this.mainSegments.length;
    // Both ends are inclusive in the original query. At a seam keep the incoming tangent.
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.mainSegments[middle].end < wrappedS) low = middle + 1;
      else high = middle;
    }
    const segment = this.mainSegments[low];
    if (segment && wrappedS >= segment.start && wrappedS <= segment.end) {
      const { edge: e, start } = segment;
      const t = (wrappedS - start) / e.length;
      point.pos.set(e.ax + t * (e.bx - e.ax), THREE.MathUtils.lerp(e.ay ?? 0, e.by ?? 0, t),
        e.az + t * (e.bz - e.az));
      point.tangentX = e.dirX;
      point.tangentZ = e.dirZ;
      return point;
    }
    const e0 = this.edges[0];
    point.pos.set(e0?.ax ?? 0, 0, e0?.az ?? 0);
    point.tangentX = e0?.dirX ?? 0;
    point.tangentZ = e0?.dirZ ?? -1;
    return point;
  }

  getNearestRecoverPoint(pos: THREE.Vector3, currentS: number): { pos: THREE.Vector3; forward: THREE.Vector3 } {
    let rx: number;
    let ry: number;
    let rz: number;

    let pickedRecover = false;
    if (this.recoverPoints.length > 0) {
      let best = this.recoverPoints[0];
      let bestScore = Infinity;
      for (const rp of this.recoverPoints) {
        const d = Math.hypot(rp.pos.x - pos.x, rp.pos.z - pos.z);
        if (this.hasElevation && Math.abs(rp.pos.y - pos.y) > 10) continue;
        let ds = Math.abs(rp.s - currentS);
        if (ds > this.lapLength * 0.5) ds = this.lapLength - ds;
        // Strongly prefer points matching current track progress s
        const score = ds * 1.6 + d * 0.6;
        if (score < bestScore) {
          bestScore = score;
          best = rp;
        }
      }
      if (bestScore < Infinity && Math.hypot(best.pos.x - pos.x, best.pos.z - pos.z) < 65) {
        rx = best.pos.x;
        ry = best.pos.y;
        rz = best.pos.z;
        pickedRecover = true;
      }
    }

    if (!pickedRecover!) {
      const ml = this.getMainLoopPointAtS(currentS);
      rx = ml.pos.x;
      ry = this.hasElevation ? ml.pos.y : pos.y + 4;
      rz = ml.pos.z;
    }

    // Never trust Unity rp.forward (often reversed/sideways); derive heading from RaceGraph lookahead
    const sample = this.projectPosition(rx!, rz!, ry!);
    const look = this.getLookaheadTarget(sample.edgeIndex, rx!, rz!, 14, 0, true);
    const fdx = look.x - rx!;
    const fdz = look.z - rz!;
    const flen = Math.hypot(fdx, fdz);
    const forward =
      flen > 0.5
        ? new THREE.Vector3(fdx / flen, 0, fdz / flen)
        : new THREE.Vector3(sample.tangentX, 0, sample.tangentZ).normalize();

    return { pos: new THREE.Vector3(rx!, ry!, rz!), forward };
  }
}

// Transform only the metadata owned by this track variant in the loader cache.
export function reverseTrackMeta(meta: TrackMeta): void {
  const graph = new RaceGraph(meta);
  const loop = graph.mainLoop;
  const start = graph.nodes.get(loop[0]);
  if (!start) return;

  // Keep the primary lap first at each fork, including where a shortcut rejoins it.
  const primary = new Map<number, number>();
  for (let i = 0; i < loop.length; i++) {
    primary.set(loop[i], loop[(i + 1) % loop.length]);
  }
  const reversed: [number, number][] = [];
  for (let i = loop.length - 1; i >= 0; i--) {
    reversed.push([primary.get(loop[i])!, loop[i]]);
  }
  for (const [from, to] of meta.raceGraph.edges) {
    if (primary.get(from) !== to) reversed.push([to, from]);
  }
  meta.raceGraph.edges = reversed;
  for (const node of meta.raceGraph.nodes) {
    [node.lwidth, node.rwidth] = [node.rwidth, node.lwidth];
  }
  // Rotate the grid across the timing line, keeping pole position in front.
  for (const slot of meta.startGrid) {
    slot.pos[0] = 2 * start.x - slot.pos[0];
    slot.pos[2] = 2 * start.z - slot.pos[2];
    slot.forward[0] *= -1;
    slot.forward[2] *= -1;
  }
  meta.waypoints.reverse();
  for (const entry of [...meta.recoverPoints, ...meta.jumpPlatforms, ...meta.speedUps, ...meta.bouncePads]) {
    if (entry.forward && !('approachOnly' in entry && entry.approachOnly)) {
      entry.forward[0] *= -1;
      entry.forward[2] *= -1;
    }
  }
}
/*! nk-origin:NyxKy */
