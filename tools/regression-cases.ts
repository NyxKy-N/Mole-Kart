import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { MathUtils, Vector3 } from 'three';
import { RaceGraph, reverseTrackMeta } from '../src/game/RaceGraph';
import type { TrackMeta } from '../src/types';
import { planMerge } from '../map-editor/drafts';
import type { PlacedTrackPart, TrackPlacementLayout } from '../src/assets/TrackPlacementLayout';
import { KartProgress } from '../src/ui/KartProgress';

const stage = process.argv[2] ?? 'all';
const tracks = readdirSync('public/assets/tracks', { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .sort((a, b) => a.name.localeCompare(b.name));

function fixture(): TrackMeta {
  const coordinates = [[0, 0, 0], [24, 4, 0], [24, 4, 0], [24, 0, 30], [0, 0, 30]];
  return {
    startGrid: [], recoverPoints: [], waypoints: [], jumpPlatforms: [], speedUps: [], bouncePads: [],
    raceGraph: {
      nodes: coordinates.map(([x, y, z], index) => ({ index, x, y, z, lwidth: 4, rwidth: 4 })),
      edges: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 0]],
      crossOver: null, time1: [1], time2: [3],
    },
  } as unknown as TrackMeta;
}

function scanPoint(graph: RaceGraph, s: number): readonly number[] {
  s %= graph.lapLength;
  if (s < 0) s += graph.lapLength;
  for (const node of graph.mainLoop) {
    const index = graph.adjacency.get(node)?.[0];
    if (index === undefined) continue;
    const edge = graph.edges[index];
    const start = graph.nodeS.get(node) ?? 0;
    if (s >= start && s <= start + edge.length) {
      const t = (s - start) / edge.length;
      return [edge.ax + t * (edge.bx - edge.ax), MathUtils.lerp(edge.ay ?? 0, edge.by ?? 0, t),
        edge.az + t * (edge.bz - edge.az), edge.dirX, edge.dirZ];
    }
  }
  const edge = graph.edges[0];
  return [edge?.ax ?? 0, 0, edge?.az ?? 0, edge?.dirX ?? 0, edge?.dirZ ?? -1];
}

function trackVariants() {
  const inputs = tracks.map(({ name }) => [name, JSON.parse(readFileSync(`public/assets/tracks/${name}/meta.json`, 'utf8'))] as const);
  return [...inputs, ['coincident segment', fixture()] as const].flatMap(([name, meta]) =>
    [false, true].flatMap(reverse => [false, true].map(mirror => {
      const variant = structuredClone(meta) as TrackMeta;
      if (mirror) {
        for (const node of variant.raceGraph.nodes) node.x = -node.x;
        for (const point of [...variant.startGrid, ...variant.recoverPoints]) {
          point.pos[0] = -point.pos[0];
          point.forward[0] = -point.forward[0];
        }
      }
      if (reverse) reverseTrackMeta(variant);
      return { label: `${name}/${reverse}/${mirror}`, meta: variant };
    })));
}

function legacyProgress(graph: RaceGraph) {
  const progress = new Map<number, number>();
  const timed = new Map<number, number>();
  let distance = 0;
  for (const node of graph.mainLoop) {
    progress.set(node, distance);
    const index = graph.adjacency.get(node)?.[0];
    if (index !== undefined) distance += graph.edges[index].length;
  }
  let changed = true, scans = 0;
  while (changed) {
    changed = false;
    for (const edge of graph.edges) {
      scans++;
      const start = progress.get(edge.from);
      if (start !== undefined && !progress.has(edge.to)) {
        progress.set(edge.to, (start + edge.length) % graph.lapLength);
        changed = true;
      }
    }
  }
  if (graph.hasElevation) {
    const main = new Set(graph.mainLoop);
    for (const origin of main) {
      for (const fork of graph.adjacency.get(origin)?.slice(1) ?? []) {
        const path = [fork], seen = new Set([origin]);
        let next = graph.edges[fork].to;
        while (!main.has(next) && !seen.has(next)) {
          seen.add(next);
          const edge = graph.adjacency.get(next)?.[0];
          if (edge === undefined) break;
          path.push(edge);
          next = graph.edges[edge].to;
        }
        if (!main.has(next) || next === origin) continue;
        let offset = progress.get(origin)!;
        const span = (progress.get(next)! - offset + graph.lapLength) % graph.lapLength;
        const length = path.reduce((total, index) => total + graph.edges[index].length, 0);
        for (const index of path) {
          const edge = graph.edges[index];
          const section = edge.length * span / length;
          progress.set(edge.from, offset % graph.lapLength);
          timed.set(index, section);
          offset += section;
        }
      }
    }
  }
  return { progress, timed, scans };
}

if (stage === 'all' || stage === 'shortcuts') {
  const variants = trackVariants();
  const custom = fixture();
  const template = custom.raceGraph.nodes[0];
  for (let i = 5; i <= 11; i++) {
    custom.raceGraph.nodes.push({ ...template, index: i, x: (i % 3) * 7, y: i * 6, z: (i % 3) * 3 });
  }
  custom.raceGraph.edges.push([6, 8], [0, 5], [5, 7], [7, 8], [2, 6], [8, 3], [9, 10], [10, 9]);
  // Both entry paths reach node 8 in different scans despite the earlier [6, 8] edge.
  variants.push({ label: 'multi-entry and unreachable', meta: custom });
  const backwards = structuredClone(custom);
  reverseTrackMeta(backwards);
  variants.push({ label: 'multi-entry reversed', meta: backwards });
  for (let seed = 0; seed < 80; seed++) {
    const random = structuredClone(custom);
    let value = seed;
    for (let i = 5; i < random.raceGraph.edges.length; i++) {
      value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
      const j = 5 + (value % (random.raceGraph.edges.length - 5));
      [random.raceGraph.edges[i], random.raceGraph.edges[j]] = [random.raceGraph.edges[j], random.raceGraph.edges[i]];
    }
    if (seed % 2) for (const node of random.raceGraph.nodes) delete node.y;
    variants.push({ label: `ordered merge ${seed}`, meta: random });
  }
  let oldScans = 0;
  for (const { label, meta } of variants) {
    const graph = new RaceGraph(meta);
    const legacy = legacyProgress(graph);
    assert.deepEqual([...graph.nodeS], [...legacy.progress], label);
    const timed = (graph as unknown as { timedEdgeLengths: Map<number, number> }).timedEdgeLengths;
    assert.deepEqual(timed, legacy.timed, label);
    oldScans += legacy.scans;
  }
  assert.equal(new RaceGraph(custom).nodeS.get(9), undefined);
  console.log(`Shortcut ordering and elevation: ${variants.length} graphs match the ${oldScans} legacy edge inspections`);
}

if (stage === 'all' || stage === 'graph') {
  let queries = 0;
  const variants = trackVariants();
  const vector = new Vector3();
  const output = { pos: vector, tangentX: 0, tangentZ: 0 };
  for (const { label, meta } of variants) {
    const graph = new RaceGraph(meta);
    const length = graph.lapLength;
    const positions = [0, -0, -1, length, -length, 3 * length + .13, -4 * length - .83, NaN, Infinity];
    for (const node of graph.mainLoop) {
      const start = graph.nodeS.get(node)!;
      positions.push(start, start - 1e-9, start + 1e-9, start + 2 * length, start - 3 * length);
    }
    for (const s of positions) {
      const expected = scanPoint(graph, s);
      const point = graph.getMainLoopPointAtS(s, output);
      assert.equal(point, output);
      assert.equal(point.pos, vector);
      assert.deepEqual([vector.x, vector.y, vector.z, point.tangentX, point.tangentZ], expected, `${label}: ${s}`);
      queries++;
    }
    const first = graph.getMainLoopPointAtS(1);
    const second = graph.getMainLoopPointAtS(2, new Vector3());
    const retained = first.pos.toArray();
    second.pos.set(999, 999, 999);
    graph.getMainLoopPointAtS(8, output);
    assert.deepEqual(first.pos.toArray(), retained);
  }
  console.log(`Main-loop seams, wraps and output ownership: ${queries} checks across ${variants.length} variants`);
}

if (stage === 'all' || stage === 'merge') {
  let fingerprints = 0;
  const item = (id: string, x: number): PlacedTrackPart => {
    const anchor: [number, number, number] = [x, 0, 0];
    return {
      id, kind: 'item', get anchor() { fingerprints++; return anchor; },
      yaw: 0, width: 1, length: 1, rise: 1, distance: 0, arc: 1, landingOffset: 0,
    };
  };
  const draft = (parts: PlacedTrackPart[], x?: number): TrackPlacementLayout => ({
    version: 1, trackId: 'port', reversed: false, mirrored: false, parts,
    ...(x === undefined ? {} : { start: { anchor: [x, 0, 0], yaw: 25 } }),
  });
  const original = draft([item('a', 1), item('b', 2), item('c', 2), item('d', 4)], 0);
  const imported = [
    draft([item('a', 5), item('new', 2), item('d', 2), item('e', 6)], 0),
    draft([item('a', 6), item('b', 7), item('f', 2), item('a', 8)], 1),
  ];
  const preview = planMerge(original, imported, false);
  assert.deepEqual(preview.draft.parts.map(p => p.id), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(preview.startChanges.map(c => c.type), ['duplicate', 'conflict']);
  assert.deepEqual(preview.draft.start, original.start);
  const merged = planMerge(original, imported, true);
  assert.deepEqual(merged.draft.parts.map(p => [p.id, p.anchor[0]]), [['b', 7], ['c', 2], ['e', 6], ['a', 8]]);
  assert.deepEqual(merged.changes.map(c => c.type),
    ['conflict', 'duplicate', 'conflict', 'add', 'conflict', 'conflict', 'duplicate', 'add']);
  assert.equal(merged.changes[4].previous, imported[0].parts[0]);
  assert.equal(merged.draft.start, imported[1].start);
  assert.throws(() => planMerge(original, [{ ...imported[0], reversed: true }], true), /direction/);

  const base = draft(Array.from({ length: 200 }, (_, i) => item(`base-${i}`, i)));
  const additional = Array.from({ length: 3 }, (_, n) =>
    draft(Array.from({ length: 200 }, (_, i) => item(`old-${n}-${i}`, 200 * (n + 1) + i))));
  fingerprints = 0;
  const large = planMerge(base, additional, true);
  const indexed = fingerprints;
  assert.equal(indexed, 800);
  fingerprints = 0;
  const scanning = [...base.parts];
  for (const { parts } of additional) {
    for (const part of parts) {
      assert(!scanning.some(existing => existing.anchor[0] === part.anchor[0]));
      scanning.push(part);
    }
  }
  const prior = fingerprints;
  assert.deepEqual(large.draft.parts, scanning);
  console.log(`Legacy layout preview, overwrite, and ordered imports: ${prior} → ${indexed} fingerprint-equivalent reads`);
}

if (stage === 'all' || stage === 'garage') {
  const contents = new Map<string, string>();
  const stored = {
    getItem: (key: string) => contents.get(key) ?? null,
    setItem: (key: string, value: string) => contents.set(key, value),
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: stored });
  try {
    // Both UI handlers share one garage instance in a running game.
    const garage = new KartProgress();
    const pending = [
      () => garage.award('mk1-car', 1, 6),
      () => garage.rollAccessory(() => 0),
      () => garage.award('mk2-car', 6, 6),
      () => garage.award('mk1-car', 1, 6),
    ];
    await Promise.all(pending.map(update => Promise.resolve().then(update)));
    const reloaded = new KartProgress();
    assert.equal(reloaded.xp('mk1-car'), 300);
    assert.equal(reloaded.xp('mk2-car'), 25);
    assert.equal(reloaded.unlocked('body'), 1);
    console.log('Garage: overlapping award and accessory handlers in one game session survive reload');
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
}
