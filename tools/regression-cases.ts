/* @module-meta NyxKy:rev1 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { Group, MathUtils, Mesh, MeshBasicMaterial, PlaneGeometry, Vector3 } from 'three';
import { RaceGraph, reverseTrackMeta } from '../src/game/RaceGraph';
import { TrackCollision, type GroundHit } from '../src/game/TrackCollision';
import { resolveCenteredTrackRecovery } from '../src/game/TrackRecovery';
import type { TrackMeta } from '../src/types';
import { planMerge } from '../map-editor/drafts';
import type { PlacedTrackPart, TrackPlacementLayout } from '../src/assets/TrackPlacementLayout';
import { KartProgress } from '../src/ui/KartProgress';
import { encodeGhostChallenge, GhostSystem, isValidGhostSamples } from '../src/game/GhostSystem';
import { wrapAngleRad } from '../src/game/KartPhysics';
import { normalizeAngleDelta } from '../src/ui/MobileSensors';
import { COURSE_CATALOG, VALID_CAR_KEYS, VALID_CHAR_KEYS } from '../api/_lib/courseCatalog';
import { createLeaderboardHandler, MAX_BUCKET_ENTRIES } from '../api/_lib/leaderboardHandler';
import { InMemoryLeaderboardStore } from '../api/_lib/leaderboardStore';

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
    contents.set('mole-kart:growth:v1', JSON.stringify({
      experience: { 'mk1-car': 5000 }, inventory: { body: 3 },
    }));
    // Both UI handlers share one garage instance in a running game.
    const garage = new KartProgress();
    assert.equal(garage.level('mk1-car'), 1);
    assert.equal(garage.xp('mk1-car'), 0);
    assert.equal(garage.unlocked('mk1-car', 'body'), 0);
    assert.equal(garage.rollAccessory('mk1-car', () => 0.01), undefined);
    const pending = [
      () => garage.award('mk1-car', 1, 6),
      () => garage.rollAccessory('mk1-car', () => 0.00999),
      () => garage.award('mk2-car', 6, 6),
      () => garage.award('mk1-car', 1, 6),
    ];
    await Promise.all(pending.map(update => Promise.resolve().then(update)));
    garage.equip('mk1-car', 'body', 1);
    garage.equip('mk2-car', 'body', 1);
    for (let race = 0; race < 5; race++) garage.award('mk1-car', 1, 6);
    const reloaded = new KartProgress();
    assert.equal(reloaded.xp('mk1-car'), 1050);
    assert.equal(reloaded.level('mk1-car'), 2);
    assert.equal(reloaded.xp('mk2-car'), 25);
    assert.equal(reloaded.level('mk2-car'), 1);
    assert.equal(reloaded.unlocked('mk1-car', 'body'), 1);
    assert.equal(reloaded.equipment('mk1-car').body, 1);
    assert.equal(reloaded.unlocked('mk2-car', 'body'), 0);
    assert.equal(reloaded.equipment('mk2-car').body, 0);
    assert.equal(reloaded.rollAccessory('mk1-car', () => 0)?.level, 2);
    assert.equal(reloaded.rollAccessory('mk2-car', () => 0)?.level, 1);
    console.log('Garage: legacy reset, 1% boundary, isolated XP and equipment, sequential drops, and reload');
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
}

if (stage === 'all' || stage === 'leaderboard') {
  const gameConfig = JSON.parse(readFileSync('public/assets/data/game_config.json', 'utf8')) as {
    tracks: Array<{ id: string; assetRevision?: string; placementLayouts?: { forward?: string; reverse?: string } }>;
    characters: Array<{ key: string; carKey: string }>;
    cars: Array<{ key: string }>;
  };
  assert.equal(Object.keys(COURSE_CATALOG).length, gameConfig.tracks.length);
  for (const t of gameConfig.tracks) {
    const dir = `public/assets/tracks/${t.id}`;
    const meta = JSON.parse(readFileSync(`${dir}/meta.json`, 'utf8'));
    const hashDir = (direction: 'forward' | 'reverse') => {
      const f = t.placementLayouts?.[direction];
      const layout = f ? JSON.parse(readFileSync(`${dir}/${f}`, 'utf8').replace(/^\uFEFF/, '')) : null;
      return createHash('sha256').update(JSON.stringify([direction, t.assetRevision, meta, layout])).digest('hex').slice(0, 10);
    };
    const expectedLayouts = { forward: hashDir('forward'), reverse: hashDir('reverse') };
    assert.deepEqual(COURSE_CATALOG[t.id]?.layouts, expectedLayouts, `layout sync mismatch for ${t.id}`);
    assert(t.id === 'abyss' ? COURSE_CATALOG[t.id].maxLaps === 1 : COURSE_CATALOG[t.id].maxLaps === 5);
  }
  for (const c of gameConfig.characters) {
    assert(VALID_CHAR_KEYS.has(c.key));
    assert(VALID_CAR_KEYS.has(c.carKey));
  }

  // Verify GhostSystem separates slower current-run recording from faster local PB
  const contents = new Map<string, string>();
  const stored = {
    get length() { return contents.size; },
    key: (idx: number) => [...contents.keys()][idx] ?? null,
    getItem: (key: string) => contents.get(key) ?? null,
    setItem: (key: string, value: string) => { contents.set(key, value); },
    removeItem: (key: string) => { contents.delete(key); },
  };
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: stored });
  try {
    GhostSystem.saveGhost('port', false, 3, {
      totalTime: 20.0,
      charKey: 'molele',
      carKey: 'molelecar01',
      recordedAtMs: 1000,
      samples: [[0, 0, 0, 0, 0], [10, 50, 0, 0, 0], [20, 100, 0, 0, 0]],
    });
    const ghostSys = new GhostSystem(new Group() as unknown as never, {} as unknown as never);
    ghostSys.startRecording('port', false, 3, 'molele', 'molelecar01');
    const mockKart = { pos: new Vector3(0, 0, 0), yaw: 0 } as unknown as never;
    ghostSys.recordFrame(0, mockKart);
    (mockKart as unknown as { pos: Vector3 }).pos.set(40, 0, 10);
    ghostSys.recordFrame(15, mockKart);
    (mockKart as unknown as { pos: Vector3 }).pos.set(100, 0, 20);
    const savedPb = ghostSys.finishRecording(35.5, mockKart);
    assert.equal(savedPb, false, 'slower run must not overwrite faster local PB');
    assert.equal(GhostSystem.loadGhost('port', false, 3)?.totalTime, 20.0);
    assert.equal(ghostSys.getLastFinishedRecord()?.totalTime, 35.5);
  } finally {
    GhostSystem.flushPendingSaves();
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }

  // Test server handler validation, rate limit, idempotency, failure atomicity, tie-breaking, capacity cap, expiry & CORS
  let fakeNowMs = 1_765_200_000_000;
  const invoke = async (
    h: ReturnType<typeof createLeaderboardHandler>,
    method: string,
    urlPath: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) => {
    let statusCode = 200;
    const outHeaders: Record<string, string> = {};
    let payloadText = '';
    await h(
      {
        method,
        url: urlPath,
        headers: { host: 'kdcw.example.com', ...headers },
        body,
      },
      {
        setHeader(k, v) { outHeaders[k.toLowerCase()] = v; },
        status(code) { statusCode = code; return this; },
        json(obj) { payloadText = obj === null ? '' : JSON.stringify(obj); return this; },
        end(txt) { payloadText = txt ?? ''; },
      },
    );
    return { status: statusCode, headers: outHeaders, json: payloadText ? JSON.parse(payloadText) : null };
  };

  // Unconfigured mode
  const unconfHandler = createLeaderboardHandler({ store: null, now: () => fakeNowMs });
  assert.equal((await invoke(unconfHandler, 'GET', '/api/leaderboard?track=port&dir=forward&mirror=0&laps=3&period=all')).json.status, 'unconfigured');
  assert.equal((await invoke(unconfHandler, 'POST', '/api/leaderboard', { trackId: 'port' })).status, 503);

  const memStore = new InMemoryLeaderboardStore(() => fakeNowMs);
  const handler = createLeaderboardHandler({
    store: memStore,
    now: () => fakeNowMs,
    rateLimitPerMinute: 6,
    allowedOrigins: ['https://allowed.example.com'],
  });

  // CORS preflight & rejection
  const preflightOk = await invoke(handler, 'OPTIONS', '/api/leaderboard', undefined, { origin: 'https://allowed.example.com' });
  assert.equal(preflightOk.status, 204);
  assert.equal(preflightOk.headers['access-control-allow-origin'], 'https://allowed.example.com');
  const corsDenied = await invoke(handler, 'OPTIONS', '/api/leaderboard', undefined, { origin: 'https://evil.example.com' });
  assert.equal(corsDenied.status, 403);

  // Validation failures
  assert.equal((await invoke(handler, 'POST', '/api/leaderboard', { trackId: 'nope', reversed: false, mirrored: false, laps: 3, time: 50, playerName: 'A', charKey: 'molele', carKey: 'molelecar01' })).status, 400);
  assert.equal((await invoke(handler, 'POST', '/api/leaderboard', { trackId: 'abyss', reversed: false, mirrored: false, laps: 2, time: 180, playerName: 'A', charKey: 'molele', carKey: 'molelecar01' })).status, 400);
  assert.equal((await invoke(handler, 'POST', '/api/leaderboard', { trackId: 'port', reversed: false, mirrored: false, laps: 3, time: 5, playerName: 'A', charKey: 'molele', carKey: 'molelecar01' })).status, 400);
  assert.equal((await invoke(handler, 'POST', '/api/leaderboard', { trackId: 'port', reversed: false, mirrored: false, laps: 3, time: 50, playerName: 'A', charKey: 'molele', carKey: 'bogus_car' })).status, 400);
  assert.equal((await invoke(handler, 'POST', '/api/leaderboard', 'x'.repeat(100_000))).status, 413);

  const mismatchedGhost = await encodeGhostChallenge({
    track: 'port',
    mirrored: false,
    reversed: false,
    laps: 3,
    record: {
      totalTime: 30.0,
      charKey: 'molele',
      carKey: 'molelecar01',
      recordedAtMs: fakeNowMs,
      samples: [[0, 0, 0, 0, 0], [15, 10, 0, 0, 0], [30.0, 20, 0, 0, 0]],
    },
  });
  const ghostMismatchRes = await invoke(handler, 'POST', '/api/leaderboard', {
    trackId: 'port', reversed: false, mirrored: false, laps: 3, time: 55.0,
    playerName: 'SlowRun', charKey: 'molele', carKey: 'molelecar01', ghostCode: mismatchedGhost,
  });
  assert.equal(ghostMismatchRes.status, 400);

  // Valid ghost submission + idempotent retry
  const validGhost = await encodeGhostChallenge({
    track: 'port',
    mirrored: false,
    reversed: false,
    laps: 3,
    record: {
      totalTime: 48.25,
      charKey: 'molele',
      carKey: 'molelecar01',
      recordedAtMs: fakeNowMs,
      samples: [[0, 0, 0, 0, 0], [24, 50, 0, 0, 0], [48.25, 100, 0, 0, 0]],
    },
  });
  const sub1 = await invoke(handler, 'POST', '/api/leaderboard', {
    trackId: 'port', reversed: false, mirrored: false, laps: 3, time: 48.25,
    playerName: 'Driver1', charKey: 'molele', carKey: 'molelecar01',
    clientSubmissionId: 'run_retry_1', ghostCode: validGhost,
  }, { 'x-client-id': 'anon_tester_1' });
  assert.equal(sub1.status, 200);
  assert.equal(sub1.json.deduplicated, false);
  assert.equal(sub1.json.entry.verification, 'client_reported');

  const retry1 = await invoke(handler, 'POST', '/api/leaderboard', {
    trackId: 'port', reversed: false, mirrored: false, laps: 3, time: 48.25,
    playerName: 'Driver1', charKey: 'molele', carKey: 'molelecar01',
    clientSubmissionId: 'run_retry_1', ghostCode: validGhost,
  }, { 'x-client-id': 'anon_tester_1' });
  assert.equal(retry1.status, 200);
  assert.equal(retry1.json.deduplicated, true);
  assert.equal(retry1.json.entry.id, sub1.json.entry.id);

  // Simulated write failure leaves zero orphans in ZSET/hash
  memStore.failNextWrite = true;
  const failedWrite = await invoke(handler, 'POST', '/api/leaderboard', {
    trackId: 'port', reversed: false, mirrored: false, laps: 3, time: 49.0,
    playerName: 'OrphanTest', charKey: 'molele', carKey: 'molelecar01',
    clientSubmissionId: 'run_fail_1',
  }, { 'x-client-id': 'anon_tester_fail' });
  assert.equal(failedWrite.status, 500);
  const dumpAfterFail = memStore.debugDumpBucket('lb:port:f:n:3:all');
  assert.deepEqual(dumpAfterFail.zsetIds, [sub1.json.entry.id]);
  assert.deepEqual(dumpAfterFail.metaIds, [sub1.json.entry.id]);

  // Identical finish time tie-breaking: earlier submission stays ranked ahead
  fakeNowMs += 500;
  const tieEarlier = await invoke(handler, 'POST', '/api/leaderboard', {
    trackId: 'port', reversed: false, mirrored: false, laps: 3, time: 45.0,
    playerName: 'TieFirst', charKey: 'molele', carKey: 'molelecar01',
    clientSubmissionId: 'tie_first_1',
  }, { 'x-client-id': 'anon_tie_1' });
  fakeNowMs += 500;
  const tieLater = await invoke(handler, 'POST', '/api/leaderboard', {
    trackId: 'port', reversed: false, mirrored: false, laps: 3, time: 45.0,
    playerName: 'TieSecond', charKey: 'molele', carKey: 'molelecar01',
    clientSubmissionId: 'tie_second_2',
  }, { 'x-client-id': 'anon_tie_2' });
  assert.equal(tieEarlier.status, 200);
  assert.equal(tieLater.status, 200);
  const tieList = await invoke(handler, 'GET', '/api/leaderboard?track=port&dir=forward&mirror=0&laps=3&period=all');
  assert.equal(tieList.json.entries[0].playerName, 'TieFirst');
  assert.equal(tieList.json.entries[1].playerName, 'TieSecond');

  // Rate limiting
  for (let i = 0; i < 6; i++) {
    const okRes = await invoke(handler, 'POST', '/api/leaderboard', {
      trackId: 'ice', reversed: false, mirrored: false, laps: 3, time: 60 + i,
      playerName: `Spam${i}`, charKey: 'molele', carKey: 'molelecar01',
      clientSubmissionId: `spam_${i}_${Date.now()}`,
    }, { 'x-client-id': 'anon_spammer' });
    assert.equal(okRes.status, 200);
  }
  const rlRes = await invoke(handler, 'POST', '/api/leaderboard', {
    trackId: 'ice', reversed: false, mirrored: false, laps: 3, time: 70,
    playerName: 'SpamBlocked', charKey: 'molele', carKey: 'molelecar01',
    clientSubmissionId: `spam_blocked_${Date.now()}`,
  }, { 'x-client-id': 'anon_spammer' });
  assert.equal(rlRes.status, 429);
  assert(Number(rlRes.headers['retry-after']) >= 1);

  // 60-day ghost expiration preserves record in all-time list with expired state
  fakeNowMs += 61 * 86_400 * 1000;
  const expiredList = await invoke(handler, 'GET', '/api/leaderboard?track=port&dir=forward&mirror=0&laps=3&period=all');
  const drvRow = expiredList.json.entries.find((e: { id: string }) => e.id === sub1.json.entry.id);
  assert.equal(drvRow.ghostStatus, 'expired');
  const expiredGhostRes = await invoke(handler, 'GET', `/api/leaderboard?ghostId=${sub1.json.entry.id}`);
  assert.equal(expiredGhostRes.json.status, 'expired');
  assert.equal(expiredGhostRes.json.ghostCode, null);

  // Capacity limit trimming (MAX_BUCKET_ENTRIES = 200)
  for (let i = 0; i < MAX_BUCKET_ENTRIES + 12; i++) {
    fakeNowMs += 10;
    const capRes = await invoke(handler, 'POST', '/api/leaderboard', {
      trackId: 'novice', reversed: false, mirrored: false, laps: 3, time: 50 + i * 0.1,
      playerName: `Cap${i}`, charKey: 'molele', carKey: 'molelecar01',
      clientSubmissionId: `cap_${i}`,
    }, { 'x-client-id': `anon_cap_${i}` });
    assert.equal(capRes.status, 200);
  }
  const capDump = memStore.debugDumpBucket('lb:novice:f:n:3:all');
  assert.equal(capDump.zsetIds.length, MAX_BUCKET_ENTRIES);
  assert.equal(capDump.metaIds.length, MAX_BUCKET_ENTRIES);

  console.log('Leaderboard: catalog sync, same-run vs PB separation, server validation, atomic store, capacity & expiry');
}

if (stage === 'all' || stage === 'collision') {
  const scene = new Group();
  const mat = new MeshBasicMaterial();
  const planeGeo = new PlaneGeometry(10, 10).rotateX(-Math.PI / 2);
  const addQuad = (name: string, x: number, y: number, z: number) => {
    const mesh = new Mesh(planeGeo, mat);
    mesh.name = name;
    mesh.position.set(x, y, z);
    scene.add(mesh);
  };
  const platform = (id: string, x: number, topY: number, z: number, yaw = 0) => ({
    id,
    center: [x, topY - 0.5, z] as [number, number, number],
    half: [3, 0.5, 3] as [number, number, number],
    yaw,
    pitch: 0,
    roll: 0,
  });

  // Zones: (0,0)=shallow tie, (20,0)=deep tie, (40,0)=death tie,
  // (60,0)=rotated platform tie over deep water, (80,0)=platform +0.05 over death,
  // (100,0)=platform -0.05 under shallow water, (120,0)=road/boost/offroad/platform ties + raised boost,
  // (140,0)=multi-level bridge at y=0 and y=10, (160,0)=jump platform y=2 over death y=0 & death y=2
  addQuad('water_shallow__tie', 0, 2.0, 0);
  addQuad('water_deep__tie', 20, 2.0, 0);
  addQuad('death__tie', 40, 2.0, 0);
  addQuad('water_deep__rot', 60, 2.0, 0);
  addQuad('death__under', 80, 2.0, 0);
  addQuad('water_shallow__over', 100, 2.0, 0);

  addQuad('road__tie', 120, 2.0, 0);
  addQuad('boost__tie', 120, 2.0, 0);
  addQuad('offroad__tie', 120, 2.0, 0);
  addQuad('boost__higher', 140, 2.05, 0);
  addQuad('road__under_boost', 140, 2.0, 0);
  addQuad('boost__over_offroad', 160, 2.0, 0);
  addQuad('offroad__under_boost', 160, 2.0, 0);
  addQuad('offroad__over_platform', 180, 2.0, 0);

  addQuad('road__lower', 200, 0.0, 0);
  addQuad('road__upper', 200, 10.0, 0);

  addQuad('death__jump_tie', 220, 2.0, 0);
  addQuad('death__jump_below', 220, 0.0, 0);
  addQuad('death__cap', 240, 0.0, 0);
  addQuad('road__mushroom_cap_0', 260, 4.0, 0);
  addQuad('road__mushroom_cap_1', 280, 6.0, 0);

  const meta = {
    ...fixture(),
    id: 'collision_regression',
    placedSolids: [
      platform('p-shallow', 0, 2.0, 0),
      platform('p-deep', 20, 2.0, 0),
      platform('p-death', 40, 2.0, 0),
      platform('p-rot', 60, 2.0, 0, 0.63),
      platform('p-higher', 80, 2.05, 0),
      platform('p-lower', 100, 1.95, 0),
      platform('p-road-tie', 120, 2.0, 0),
      platform('p-boost-tie', 160, 2.0, 0),
      platform('p-offroad-tie', 180, 2.0, 0),
      platform('p-jump', 220, 2.0, 0),
      platform('p-cap', 240, 2.0, 0),
    ],
  } as unknown as TrackMeta;

  const col = new TrackCollision(scene, meta);
  try {
    const shallowTie = col.raycastGround(0, 2.05, 0);
    assert.equal(shallowTie.hit, true);
    assert.equal(shallowTie.surface, 'offroad');
    assert(Math.abs(shallowTie.y - 2.0) < 1e-4);

    const deepTie = col.raycastGround(20, 2.05, 0);
    assert.equal(deepTie.surface, 'offroad');
    assert(Math.abs(deepTie.y - 2.0) < 1e-4);

    const deathTie = col.raycastGround(40, 2.05, 0);
    assert.equal(deathTie.surface, 'offroad');
    assert(Math.abs(deathTie.y - 2.0) < 1e-4);

    const rotTie = col.raycastGround(60, 2.05, 0);
    assert.equal(rotTie.surface, 'offroad');
    assert(Math.abs(rotTie.y - 2.0) < 1e-4);

    const slightlyHigher = col.raycastGround(80, 2.05, 0);
    assert.equal(slightlyHigher.surface, 'offroad');
    assert(Math.abs(slightlyHigher.y - 2.05) < 1e-4);

    const slightlyLower = col.raycastGround(100, 2.05, 0);
    assert.equal(slightlyLower.surface, 'water_shallow');
    assert(Math.abs(slightlyLower.y - 2.0) < 1e-4);

    const roadPriorityTie = col.raycastGround(120, 2.05, 0);
    assert.equal(roadPriorityTie.surface, 'road');
    assert(Math.abs(roadPriorityTie.y - 2.0) < 1e-4);

    const boostHigher = col.raycastGround(140, 2.05, 0);
    assert.equal(boostHigher.surface, 'boost');
    assert(Math.abs(boostHigher.y - 2.05) < 1e-4);

    const boostTie = col.raycastGround(160, 2.05, 0);
    assert.equal(boostTie.surface, 'boost');
    assert(Math.abs(boostTie.y - 2.0) < 1e-4);

    const offroadTie = col.raycastGround(180, 2.05, 0);
    assert.equal(offroadTie.surface, 'offroad');
    assert(Math.abs(offroadTie.y - 2.0) < 1e-4);

    const upperDeck = col.raycastGround(200, 10.2, 0);
    assert.equal(upperDeck.surface, 'road');
    assert(Math.abs(upperDeck.y - 10.0) < 1e-4);

    const lowerDeck = col.raycastGround(200, 0.3, 0);
    assert.equal(lowerDeck.surface, 'road');
    assert(Math.abs(lowerDeck.y - 0.0) < 1e-4);

    // Jump landing onto placed platform over death at same height y=2 and base y=0
    for (const ky of [4.0, 2.1, 2.0, 1.95]) {
      const landing = col.raycastGround(220, ky, 0);
      assert.equal(landing.surface, 'offroad', `expected platform offroad at ky=${ky}, got ${landing.surface}`);
      assert(Math.abs(landing.y - 2.0) < 1e-4);
    }
    // Under the y + 0.18 cap below platform y=2.0, kart at y=1.0 hits the lower plane instead of snapping up
    const underCap = col.raycastGround(240, 1.0, 0);
    assert.equal(underCap.surface, 'death');
    assert(Math.abs(underCap.y - 0.0) < 1e-4);

    // Sweep mushroom landing without output must allocate independent point vectors; with output it reuses in place
    const m1 = col.sweepMushroomLanding(new Vector3(260, 5.0, 0), new Vector3(260, 3.0, 0));
    const m2 = col.sweepMushroomLanding(new Vector3(280, 7.0, 0), new Vector3(280, 5.0, 0));
    assert(m1 && m2);
    assert.notEqual(m1.point, m2.point);
    const savedM2 = m2.point.toArray();
    m1.point.set(999, 999, 999);
    assert.deepEqual(m2.point.toArray(), savedM2);
    const reusedOut: GroundHit & { point: Vector3 } = {
      hit: false, y: -999, surface: 'air', normal: new Vector3(), point: new Vector3(),
    };
    const m3 = col.sweepMushroomLanding(new Vector3(260, 5.0, 0), new Vector3(260, 3.0, 0), reusedOut);
    assert.equal(m3, reusedOut);
    assert.deepEqual(m2.point.toArray(), savedM2);

    console.log('Collision: same-height surface priority, slope/elevation ordering, multi-level bridges, and jump platform landing');
  } finally {
    col.dispose();
    planeGeo.dispose();
    mat.dispose();
  }

  // TrackRecovery centered-respawn unit tests
  {
    const disposables: PlaneGeometry[] = [];
    const makeRecoveryFixture = (opts: {
      roadMinX: number;
      roadMaxX: number;
      hasDivider?: boolean;
      upperY?: number;
      nodeY?: number;
      nodeWidth?: number;
    }) => {
      const rScene = new Group();
      const rMat = new MeshBasicMaterial();
      const width = opts.roadMaxX - opts.roadMinX;
      const centerX = (opts.roadMinX + opts.roadMaxX) * 0.5;
      const roadGeo = new PlaneGeometry(width, 60).rotateX(-Math.PI / 2);
      disposables.push(roadGeo);
      const lowerMesh = new Mesh(roadGeo, rMat);
      lowerMesh.name = 'road__main';
      lowerMesh.position.set(centerX, 0, 0);
      rScene.add(lowerMesh);

      if (opts.upperY !== undefined) {
        const upperMesh = new Mesh(roadGeo, rMat);
        upperMesh.name = 'road__upper';
        upperMesh.position.set(centerX, opts.upperY, 0);
        rScene.add(upperMesh);
      }

      if (opts.hasDivider) {
        const wallGeo = new PlaneGeometry(60, 2).rotateY(Math.PI / 2);
        disposables.push(wallGeo);
        const wallMesh = new Mesh(wallGeo, rMat);
        wallMesh.name = 'wall__divider';
        wallMesh.position.set(0, 1, 0);
        rScene.add(wallMesh);
      }

      const ny = opts.nodeY;
      const nw = opts.nodeWidth ?? 10;
      const rMeta = {
        ...fixture(),
        id: 'recovery_regression',
        raceGraph: {
          nodes: [
            { index: 0, x: 0, ...(ny !== undefined ? { y: ny } : {}), z: -25, lwidth: nw, rwidth: nw },
            { index: 1, x: 0, ...(ny !== undefined ? { y: ny } : {}), z: 25, lwidth: nw, rwidth: nw },
          ],
          edges: [[0, 1], [1, 0]],
          crossOver: null,
          time1: [0],
          time2: [1],
        },
      } as unknown as TrackMeta;

      const rGraph = new RaceGraph(rMeta);
      const rCol = new TrackCollision(rScene, rMeta, rGraph);
      return {
        graph: rGraph,
        col: rCol,
        cleanup: () => {
          rCol.dispose();
          rMat.dispose();
        },
      };
    };

    try {
      // 1. Wide road [-10, 10]: left edge, right edge, and nearby offroad all recover to center x=0
      const straight = makeRecoveryFixture({ roadMinX: -10, roadMaxX: 10 });
      try {
        for (const seedX of [-9.2, 9.0, 12.5]) {
          const res = resolveCenteredTrackRecovery(new Vector3(seedX, 0, 0), straight.graph, straight.col);
          assert(res !== null, `expected centered recovery for seedX=${seedX}`);
          assert(Math.abs(res.target.x) < 0.45, `seedX=${seedX} expected center ~0, got ${res.target.x}`);
        }
        // 4. Central hazard at x=0 within radius 2.0 forces a safe off-center road spot
        const hazardRes = resolveCenteredTrackRecovery(
          new Vector3(-8.0, 0, 0),
          straight.graph,
          straight.col,
          (pos) => Math.hypot(pos.x, pos.z) < 2.0,
        );
        assert(hazardRes !== null, 'expected recovery outside central hazard');
        assert(Math.abs(hazardRes.target.x) >= 1.9, `expected off-center around hazard, got x=${hazardRes.target.x}`);
        assert(Math.abs(hazardRes.target.x) <= 9.0, `expected on road, got x=${hazardRes.target.x}`);
      } finally {
        straight.cleanup();
      }

      // 2. Asymmetric road [-4, 14] (physical center x=5 while graph centerline is x=0)
      const asym = makeRecoveryFixture({ roadMinX: -4, roadMaxX: 14 });
      try {
        const res = resolveCenteredTrackRecovery(new Vector3(-3.0, 0, 0), asym.graph, asym.col);
        assert(res !== null);
        assert(Math.abs(res.target.x - 5.0) < 0.45, `expected asymmetric center ~5.0, got ${res.target.x}`);
      } finally {
        asym.cleanup();
      }

      // 3. Split road with divider wall at x=0: each branch centers in its own lane
      const split = makeRecoveryFixture({ roadMinX: -10, roadMaxX: 10, hasDivider: true });
      try {
        const leftBranch = resolveCenteredTrackRecovery(new Vector3(-8.5, 0, 0), split.graph, split.col);
        const rightBranch = resolveCenteredTrackRecovery(new Vector3(8.5, 0, 0), split.graph, split.col);
        assert(leftBranch !== null && rightBranch !== null);
        assert(Math.abs(leftBranch.target.x - (-5.0)) < 0.55, `left branch expected ~-5, got ${leftBranch.target.x}`);
        assert(Math.abs(rightBranch.target.x - 5.0) < 0.55, `right branch expected ~5, got ${rightBranch.target.x}`);
      } finally {
        split.cleanup();
      }

      // 5. Multi-level bridge: seeding near upper deck edge stays on y=10 upper deck and centers in X
      const bridge = makeRecoveryFixture({ roadMinX: -10, roadMaxX: 10, upperY: 10, nodeY: 10 });
      try {
        const res = resolveCenteredTrackRecovery(new Vector3(-8.5, 10, 0), bridge.graph, bridge.col);
        assert(res !== null);
        assert(Math.abs(res.target.y - 10.14) < 0.1, `expected upper deck ~10.14, got ${res.target.y}`);
        assert(Math.abs(res.target.x) < 0.45, `expected centered x ~0 on bridge, got ${res.target.x}`);
      } finally {
        bridge.cleanup();
      }

      // 6. Wide road [-16, 16] (32m) with understated RaceGraph roadWidth=5 recovers from both edges to x=0
      const wide = makeRecoveryFixture({ roadMinX: -16, roadMaxX: 16, nodeWidth: 5 });
      try {
        for (const seedX of [-15.0, 15.0]) {
          const res = resolveCenteredTrackRecovery(new Vector3(seedX, 0, 0), wide.graph, wide.col);
          assert(res !== null, `expected wide recovery for seedX=${seedX}`);
          assert(Math.abs(res.target.x) < 0.45, `wide seedX=${seedX} expected center ~0, got ${res.target.x}`);
        }
      } finally {
        wide.cleanup();
      }

      console.log('Recovery: straight/offroad centering, asymmetric lanes, split-wall branches, hazard avoidance, and multi-level deck');
    } finally {
      for (const g of disposables) g.dispose();
    }
  }
}

if (stage === 'all' || stage === 'freeze') {
  for (const val of [Infinity, -Infinity, NaN, 1e12, -1e12, 0, Math.PI, -Math.PI, Math.PI * 5.25]) {
    const wrappedRad = wrapAngleRad(val);
    assert(Number.isFinite(wrappedRad) && wrappedRad >= -Math.PI && wrappedRad <= Math.PI);
    const wrappedDeg = normalizeAngleDelta(val, 0);
    assert(Number.isFinite(wrappedDeg) && wrappedDeg >= -180 && wrappedDeg <= 180);
  }
  assert.equal(isValidGhostSamples([[0, 0, 0, 0, 0], [1, 1, 0, 1, Infinity]]), false);
  assert.equal(isValidGhostSamples([[0, 0, 0, 0, 0], [1, 1, 0, 1, NaN]]), false);
  assert.equal(isValidGhostSamples([[1, 0, 0, 0, 0], [0.5, 1, 0, 1, 0]]), false);

  const contents = new Map<string, string>();
  const stored = {
    get length() { return contents.size; },
    key: (idx: number) => [...contents.keys()][idx] ?? null,
    getItem: (key: string) => contents.get(key) ?? null,
    setItem: (key: string, value: string) => { contents.set(key, value); },
    removeItem: (key: string) => { contents.delete(key); },
  };
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: stored });
  try {
    const badKey = GhostSystem.buildKey('port', false, 3);
    contents.set(badKey, JSON.stringify({
      totalTime: 10,
      charKey: 'momo',
      carKey: 'momocar01',
      recordedAtMs: 1,
      samples: [[0, 0, 0, 0, 0], [1, 1, 0, 1, 1e8]],
    }));
    assert.equal(GhostSystem.loadGhost('port', false, 3), null);

    contents.delete(badKey);
    const record = {
      totalTime: 12.34,
      charKey: 'momo',
      carKey: 'momocar01',
      recordedAtMs: 1000,
      samples: [[0, 0, 0, 0, 0], [6, 10, 0, 10, 1], [12.34, 20, 0, 20, 2]] as [number, number, number, number, number][],
    };
    assert.equal(GhostSystem.scheduleSaveGhost('port', false, 3, record), true);
    assert.equal(GhostSystem.loadGhost('port', false, 3)?.totalTime, 12.34);
    assert.equal(contents.has(badKey), false);
    GhostSystem.flushPendingSaves();
    assert.equal(contents.has(badKey), true);
    assert.equal(GhostSystem.loadGhost('port', false, 3)?.totalTime, 12.34);
    console.log('Freeze guards: finite angle wrapping, corrupted ghost rejection, and deferred ghost persistence');
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
}

if (stage === 'all' || stage === 'leaderboard') {
  const gameConfig = JSON.parse(readFileSync('public/assets/data/game_config.json', 'utf8')) as {
    tracks: Array<{ id: string; assetRevision?: string; placementLayouts?: { forward?: string; reverse?: string } }>;
    characters: Array<{ key: string; carKey: string }>;
    cars: Array<{ key: string }>;
  };
  assert.equal(Object.keys(COURSE_CATALOG).length, gameConfig.tracks.length);
  for (const t of gameConfig.tracks) {
    const dir = `public/assets/tracks/${t.id}`;
    const meta = JSON.parse(readFileSync(`${dir}/meta.json`, 'utf8'));
    const hashDir = (direction: 'forward' | 'reverse') => {
      const f = t.placementLayouts?.[direction];
      const layout = f ? JSON.parse(readFileSync(`${dir}/${f}`, 'utf8').replace(/^\uFEFF/, '')) : null;
      return createHash('sha256').update(JSON.stringify([direction, t.assetRevision, meta, layout])).digest('hex').slice(0, 10);
    };
    const expectedLayouts = { forward: hashDir('forward'), reverse: hashDir('reverse') };
    assert.deepEqual(COURSE_CATALOG[t.id]?.layouts, expectedLayouts, `layout sync mismatch for ${t.id}`);
    assert(t.id === 'abyss' ? COURSE_CATALOG[t.id].maxLaps === 1 : COURSE_CATALOG[t.id].maxLaps === 5);
  }
  for (const c of gameConfig.characters) {
    assert(VALID_CHAR_KEYS.has(c.key));
    assert(VALID_CAR_KEYS.has(c.carKey));
  }

  // Verify GhostSystem separates slower current-run recording from faster local PB
  const contents = new Map<string, string>();
  const stored = {
    get length() { return contents.size; },
    key: (idx: number) => [...contents.keys()][idx] ?? null,
    getItem: (key: string) => contents.get(key) ?? null,
    setItem: (key: string, value: string) => { contents.set(key, value); },
    removeItem: (key: string) => { contents.delete(key); },
  };
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: stored });
  try {
    GhostSystem.saveGhost('port', false, 3, {
      totalTime: 20.0,
      charKey: 'molele',
      carKey: 'molelecar01',
      recordedAtMs: 1000,
      samples: [[0, 0, 0, 0, 0], [10, 50, 0, 0, 0], [20, 100, 0, 0, 0]],
    });
    const ghostSys = new GhostSystem(new Group() as unknown as never, {} as unknown as never);
    ghostSys.startRecording('port', false, 3, 'molele', 'molelecar01');
    const mockKart = { pos: new Vector3(0, 0, 0), yaw: 0 } as unknown as never;
    ghostSys.recordFrame(0, mockKart);
    (mockKart as unknown as { pos: Vector3 }).pos.set(40, 0, 10);
    ghostSys.recordFrame(15, mockKart);
    (mockKart as unknown as { pos: Vector3 }).pos.set(100, 0, 20);
    const savedPb = ghostSys.finishRecording(35.5, mockKart);
    assert.equal(savedPb, false, 'slower run must not overwrite faster local PB');
    assert.equal(GhostSystem.loadGhost('port', false, 3)?.totalTime, 20.0);
    assert.equal(ghostSys.getLastFinishedRecord()?.totalTime, 35.5);
  } finally {
    GhostSystem.flushPendingSaves();
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }

  // Test server handler validation, rate limit, idempotency, failure atomicity, tie-breaking, capacity cap, expiry & CORS
  let fakeNowMs = 1_765_200_000_000;
  const invoke = async (
    h: ReturnType<typeof createLeaderboardHandler>,
    method: string,
    urlPath: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) => {
    let statusCode = 200;
    const outHeaders: Record<string, string> = {};
    let payloadText = '';
    await h(
      {
        method,
        url: urlPath,
        headers: { host: 'kdcw.example.com', ...headers },
        body,
      },
      {
        setHeader(k, v) { outHeaders[k.toLowerCase()] = v; },
        status(code) { statusCode = code; return this; },
        json(obj) { payloadText = obj === null ? '' : JSON.stringify(obj); return this; },
        end(txt) { payloadText = txt ?? ''; },
      },
    );
    return { status: statusCode, headers: outHeaders, json: payloadText ? JSON.parse(payloadText) : null };
  };

  // Unconfigured mode
  const unconfHandler = createLeaderboardHandler({ store: null, now: () => fakeNowMs });
  assert.equal((await invoke(unconfHandler, 'GET', '/api/leaderboard?track=port&dir=forward&mirror=0&laps=3&period=all')).json.status, 'unconfigured');
  assert.equal((await invoke(unconfHandler, 'POST', '/api/leaderboard', { trackId: 'port' })).status, 503);

  const memStore = new InMemoryLeaderboardStore(() => fakeNowMs);
  const handler = createLeaderboardHandler({
    store: memStore,
    now: () => fakeNowMs,
    rateLimitPerMinute: 6,
    allowedOrigins: ['https://allowed.example.com'],
  });

  // CORS preflight & rejection
  const preflightOk = await invoke(handler, 'OPTIONS', '/api/leaderboard', undefined, { origin: 'https://allowed.example.com' });
  assert.equal(preflightOk.status, 204);
  assert.equal(preflightOk.headers['access-control-allow-origin'], 'https://allowed.example.com');
  const corsDenied = await invoke(handler, 'OPTIONS', '/api/leaderboard', undefined, { origin: 'https://evil.example.com' });
  assert.equal(corsDenied.status, 403);

  // Validation failures
  assert.equal((await invoke(handler, 'POST', '/api/leaderboard', { trackId: 'nope', reversed: false, mirrored: false, laps: 3, time: 50, playerName: 'A', charKey: 'molele', carKey: 'molelecar01' })).status, 400);
  assert.equal((await invoke(handler, 'POST', '/api/leaderboard', { trackId: 'abyss', reversed: false, mirrored: false, laps: 2, time: 180, playerName: 'A', charKey: 'molele', carKey: 'molelecar01' })).status, 400);
  assert.equal((await invoke(handler, 'POST', '/api/leaderboard', { trackId: 'port', reversed: false, mirrored: false, laps: 3, time: 5, playerName: 'A', charKey: 'molele', carKey: 'molelecar01' })).status, 400);
  assert.equal((await invoke(handler, 'POST', '/api/leaderboard', { trackId: 'port', reversed: false, mirrored: false, laps: 3, time: 50, playerName: 'A', charKey: 'molele', carKey: 'bogus_car' })).status, 400);
  assert.equal((await invoke(handler, 'POST', '/api/leaderboard', 'x'.repeat(100_000))).status, 413);

  const mismatchedGhost = await encodeGhostChallenge({
    track: 'port',
    mirrored: false,
    reversed: false,
    laps: 3,
    record: {
      totalTime: 30.0,
      charKey: 'molele',
      carKey: 'molelecar01',
      recordedAtMs: fakeNowMs,
      samples: [[0, 0, 0, 0, 0], [15, 10, 0, 0, 0], [30.0, 20, 0, 0, 0]],
    },
  });
  const ghostMismatchRes = await invoke(handler, 'POST', '/api/leaderboard', {
    trackId: 'port', reversed: false, mirrored: false, laps: 3, time: 55.0,
    playerName: 'SlowRun', charKey: 'molele', carKey: 'molelecar01', ghostCode: mismatchedGhost,
  });
  assert.equal(ghostMismatchRes.status, 400);

  // Valid ghost submission + idempotent retry
  const validGhost = await encodeGhostChallenge({
    track: 'port',
    mirrored: false,
    reversed: false,
    laps: 3,
    record: {
      totalTime: 48.25,
      charKey: 'molele',
      carKey: 'molelecar01',
      recordedAtMs: fakeNowMs,
      samples: [[0, 0, 0, 0, 0], [24, 50, 0, 0, 0], [48.25, 100, 0, 0, 0]],
    },
  });
  const sub1 = await invoke(handler, 'POST', '/api/leaderboard', {
    trackId: 'port', reversed: false, mirrored: false, laps: 3, time: 48.25,
    playerName: 'Driver1', charKey: 'molele', carKey: 'molelecar01',
    clientSubmissionId: 'run_retry_1', ghostCode: validGhost,
  }, { 'x-client-id': 'anon_tester_1' });
  assert.equal(sub1.status, 200);
  assert.equal(sub1.json.deduplicated, false);
  assert.equal(sub1.json.entry.verification, 'client_reported');

  const retry1 = await invoke(handler, 'POST', '/api/leaderboard', {
    trackId: 'port', reversed: false, mirrored: false, laps: 3, time: 48.25,
    playerName: 'Driver1', charKey: 'molele', carKey: 'molelecar01',
    clientSubmissionId: 'run_retry_1', ghostCode: validGhost,
  }, { 'x-client-id': 'anon_tester_1' });
  assert.equal(retry1.status, 200);
  assert.equal(retry1.json.deduplicated, true);
  assert.equal(retry1.json.entry.id, sub1.json.entry.id);

  // Simulated write failure leaves zero orphans in ZSET/hash
  memStore.failNextWrite = true;
  const failedWrite = await invoke(handler, 'POST', '/api/leaderboard', {
    trackId: 'port', reversed: false, mirrored: false, laps: 3, time: 49.0,
    playerName: 'OrphanTest', charKey: 'molele', carKey: 'molelecar01',
    clientSubmissionId: 'run_fail_1',
  }, { 'x-client-id': 'anon_tester_fail' });
  assert.equal(failedWrite.status, 500);
  const dumpAfterFail = memStore.debugDumpBucket('lb:port:f:n:3:all');
  assert.deepEqual(dumpAfterFail.zsetIds, [sub1.json.entry.id]);
  assert.deepEqual(dumpAfterFail.metaIds, [sub1.json.entry.id]);

  // Identical finish time tie-breaking: earlier submission stays ranked ahead
  fakeNowMs += 500;
  const tieEarlier = await invoke(handler, 'POST', '/api/leaderboard', {
    trackId: 'port', reversed: false, mirrored: false, laps: 3, time: 45.0,
    playerName: 'TieFirst', charKey: 'molele', carKey: 'molelecar01',
    clientSubmissionId: 'tie_first_1',
  }, { 'x-client-id': 'anon_tie_1' });
  fakeNowMs += 500;
  const tieLater = await invoke(handler, 'POST', '/api/leaderboard', {
    trackId: 'port', reversed: false, mirrored: false, laps: 3, time: 45.0,
    playerName: 'TieSecond', charKey: 'molele', carKey: 'molelecar01',
    clientSubmissionId: 'tie_second_2',
  }, { 'x-client-id': 'anon_tie_2' });
  assert.equal(tieEarlier.status, 200);
  assert.equal(tieLater.status, 200);
  const tieList = await invoke(handler, 'GET', '/api/leaderboard?track=port&dir=forward&mirror=0&laps=3&period=all');
  assert.equal(tieList.json.entries[0].playerName, 'TieFirst');
  assert.equal(tieList.json.entries[1].playerName, 'TieSecond');

  // Rate limiting
  for (let i = 0; i < 6; i++) {
    const okRes = await invoke(handler, 'POST', '/api/leaderboard', {
      trackId: 'ice', reversed: false, mirrored: false, laps: 3, time: 60 + i,
      playerName: `Spam${i}`, charKey: 'molele', carKey: 'molelecar01',
      clientSubmissionId: `spam_${i}_${Date.now()}`,
    }, { 'x-client-id': 'anon_spammer' });
    assert.equal(okRes.status, 200);
  }
  const rlRes = await invoke(handler, 'POST', '/api/leaderboard', {
    trackId: 'ice', reversed: false, mirrored: false, laps: 3, time: 70,
    playerName: 'SpamBlocked', charKey: 'molele', carKey: 'molelecar01',
    clientSubmissionId: `spam_blocked_${Date.now()}`,
  }, { 'x-client-id': 'anon_spammer' });
  assert.equal(rlRes.status, 429);
  assert(Number(rlRes.headers['retry-after']) >= 1);

  // 60-day ghost expiration preserves record in all-time list with expired state
  fakeNowMs += 61 * 86_400 * 1000;
  const expiredList = await invoke(handler, 'GET', '/api/leaderboard?track=port&dir=forward&mirror=0&laps=3&period=all');
  const drvRow = expiredList.json.entries.find((e: { id: string }) => e.id === sub1.json.entry.id);
  assert.equal(drvRow.ghostStatus, 'expired');
  const expiredGhostRes = await invoke(handler, 'GET', `/api/leaderboard?ghostId=${sub1.json.entry.id}`);
  assert.equal(expiredGhostRes.json.status, 'expired');
  assert.equal(expiredGhostRes.json.ghostCode, null);

  // Capacity limit trimming (MAX_BUCKET_ENTRIES = 200)
  for (let i = 0; i < MAX_BUCKET_ENTRIES + 12; i++) {
    fakeNowMs += 10;
    const capRes = await invoke(handler, 'POST', '/api/leaderboard', {
      trackId: 'novice', reversed: false, mirrored: false, laps: 3, time: 50 + i * 0.1,
      playerName: `Cap${i}`, charKey: 'molele', carKey: 'molelecar01',
      clientSubmissionId: `cap_${i}`,
    }, { 'x-client-id': `anon_cap_${i}` });
    assert.equal(capRes.status, 200);
  }
  const capDump = memStore.debugDumpBucket('lb:novice:f:n:3:all');
  assert.equal(capDump.zsetIds.length, MAX_BUCKET_ENTRIES);
  assert.equal(capDump.metaIds.length, MAX_BUCKET_ENTRIES);

  console.log('Leaderboard: catalog sync, same-run vs PB separation, server validation, atomic store, capacity & expiry');
}
/*! build-ref:NyxKy */
