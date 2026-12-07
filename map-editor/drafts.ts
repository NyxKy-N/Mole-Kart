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

export function planMerge(base: TrackPlacementLayout, imports: TrackPlacementLayout[], replace: boolean) {
  let parts = [...base.parts];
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
      const current = parts.find(existing => existing.id === part.id);
      const identical = parts.find(existing => fingerprint(existing) === fingerprint(part));
      if (current && fingerprint(current) !== fingerprint(part)) {
        changes.push({ part, previous: current, type: 'conflict' });
        if (replace) {
          parts = identical ? parts.filter(existing => existing.id !== part.id) :
            parts.map(existing => existing.id === part.id ? part : existing);
        }
      } else if (identical) {
        changes.push({ part, type: 'duplicate' });
      } else {
        parts.push(part);
        changes.push({ part, type: 'add' });
      }
    }
  }
  return { draft: { ...base, parts, ...(start ? { start } : {}) }, changes, startChanges };
}
