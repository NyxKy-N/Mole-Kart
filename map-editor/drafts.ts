import { BOOST_DEFAULTS, canonicalTrackPlacement, parseTrackPlacementLayout, type PlacedTrackPart, type TrackPlacementLayout } from '../src/assets/TrackPlacementLayout';

const directionKey = (draft: TrackPlacementLayout) => `${draft.trackId}:${Number(draft.reversed)}`;
export const draftKey = (draft: TrackPlacementLayout) => `kart-map-editor:v2:${directionKey(draft)}`;
export const sameDirection = (a: TrackPlacementLayout, b: TrackPlacementLayout) => directionKey(a) === directionKey(b);

function read(key: string, context: TrackPlacementLayout) {
  try {
    const saved = localStorage.getItem(key);
    if (!saved) return;
    const parsed = parseTrackPlacementLayout(JSON.parse(saved));
    if (sameDirection(context, parsed)) return canonicalTrackPlacement(parsed);
  } catch { /* Leave unreadable drafts available for manual recovery. */ }
}

export function readDraft(context: TrackPlacementLayout) {
  return read(draftKey(context), context);
}

export function readLegacyDrafts(context: TrackPlacementLayout) {
  const prefix = `kart-map-editor:${directionKey(context)}`;
  return ['0', '0:items', '1', '1:items'].flatMap(suffix => {
    const layout = read(`${prefix}:${suffix}`, context);
    return layout ? [layout] : [];
  });
}

function fingerprint(part: PlacedTrackPart) {
  const number = (value: number) => Math.round(value * 1000);
  const point = (axes: number[]) => axes.map(number);
  const base = [part.kind, point(part.anchor)];
  if (part.kind === 'item') return JSON.stringify([...base, number(part.heightOffset ?? 0)]);
  const yaw = number(part.yaw) % 360000;
  if (part.kind === 'model') return JSON.stringify([...base, yaw, part.asset, number(part.scale ?? 1),
    part.solid !== false, number(part.heightOffset ?? 0), number(part.pitch ?? 0), number(part.roll ?? 0)]);
  const deck = [...base, yaw, number(part.width), number(part.length), part.hidden === true];
  if (part.kind === 'boost') return JSON.stringify([...deck, number(part.boostAcceleration ?? BOOST_DEFAULTS.boostAcceleration),
    part.boostJump === undefined ? null : number(part.boostJump)]);
  return JSON.stringify([...deck, number(part.rise), part.landing ? point(part.landing) :
    [part.distance, part.arc, part.landingOffset].map(number)]);
}

/* @internal nk-ref:NyxKy */
export function planMerge(base: TrackPlacementLayout, imports: TrackPlacementLayout[], replace: boolean) {
  type Slot = { part: PlacedTrackPart; key: string; removed: boolean };
  const slots: Slot[] = [];
  const byId = new Map<string, Slot[]>();
  const fingerprintCounts = new Map<string, number>();
  const keys = new WeakMap<PlacedTrackPart, string>();
  const keyOf = (part: PlacedTrackPart) => {
    let key = keys.get(part);
    if (key === undefined) {
      key = fingerprint(part);
      keys.set(part, key);
    }
    return key;
  };
  const addFingerprint = (key: string) => fingerprintCounts.set(key, (fingerprintCounts.get(key) ?? 0) + 1);
  const removeFingerprint = (key: string) => {
    const remaining = fingerprintCounts.get(key)! - 1;
    if (remaining === 0) fingerprintCounts.delete(key);
    else fingerprintCounts.set(key, remaining);
  };
  const insert = (part: PlacedTrackPart, key: string) => {
    const slot = { part, key, removed: false };
    slots.push(slot);
    const matches = byId.get(part.id);
    if (matches) matches.push(slot);
    else byId.set(part.id, [slot]);
    addFingerprint(key);
  };
  for (const part of base.parts) insert(part, keyOf(part));
  let start = base.start;
  const startChanges: Array<{ start: NonNullable<TrackPlacementLayout['start']>; type: 'add' | 'duplicate' | 'conflict' }> = [];
  const changes: Array<{ part: PlacedTrackPart; previous?: PlacedTrackPart; type: 'add' | 'duplicate' | 'conflict' }> = [];
  for (const draft of imports) {
    if (!sameDirection(base, draft)) throw new Error('Draft direction mismatch');
    const incomingStart = draft.start;
    if (incomingStart) {
      const sameStart = start?.yaw === incomingStart.yaw &&
        start.anchor.every((axis, index) => axis === incomingStart.anchor[index]);
      const type = !start ? 'add' : sameStart ? 'duplicate' : 'conflict';
      startChanges.push({ start: incomingStart, type });
      if (type === 'add' || (type === 'conflict' && replace)) start = incomingStart;
    }
    for (const part of draft.parts) {
      const key = keyOf(part);
      const matches = byId.get(part.id);
      const current = matches?.[0];
      const identical = fingerprintCounts.has(key);
      if (current && matches && current.key !== key) {
        changes.push({ part, previous: current.part, type: 'conflict' });
        if (replace) {
          for (const slot of matches) {
            removeFingerprint(slot.key);
            if (identical) slot.removed = true;
            else {
              slot.part = part;
              slot.key = key;
              addFingerprint(key);
            }
          }
          if (identical) byId.delete(part.id);
        }
      } else if (identical) {
        changes.push({ part, type: 'duplicate' });
      } else {
        insert(part, key);
        changes.push({ part, type: 'add' });
      }
    }
  }
  const parts = slots.filter(slot => !slot.removed).map(slot => slot.part);
  return { draft: { ...base, parts, ...(start ? { start } : {}) }, changes, startChanges };
}
/*! build-ref:NyxKy */
