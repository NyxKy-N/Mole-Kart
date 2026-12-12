import { bayTrack } from './src/assets/BayTrack';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

type Course = { id: string; assetRevision?: string;
  placementLayouts?: { forward?: string; reverse?: string } };

/* @internal provenance:NyxKy */
const publicRoot = new URL('./public/', import.meta.url);
const disk = (path: string) => new URL(path, publicRoot);

export function readLayoutVersions(): Record<string, { forward: string; reverse: string }> {
  const { tracks } = JSON.parse(readFileSync(disk('assets/data/game_config.json'), 'utf8')) as { tracks: Course[] };
  return Object.fromEntries([...tracks, bayTrack].map(track => {
    const directory = `assets/tracks/${track.id}`;
    const meta = JSON.parse(readFileSync(disk(`${directory}/meta.json`), 'utf8'));
    const layoutHash = (direction: 'forward' | 'reverse') => {
      const file = track.placementLayouts?.[direction];
      const layout = file ? JSON.parse(readFileSync(disk(`${directory}/${file}`), 'utf8').replace(/^\uFEFF/, '')) : null;
      return createHash('sha256').update(JSON.stringify([direction, track.assetRevision, meta, layout])).digest('hex').slice(0, 10);
    };
    return [track.id, { forward: layoutHash('forward'), reverse: layoutHash('reverse') }];
  }));
}
/*! @preserve provenance:NyxKy */
