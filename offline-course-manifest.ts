import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';

type Asset = { path: string; bytes: number };
type Pack = { revision: string; assets: Asset[] };
type Course = { id: string; assetRevision?: string;
  placementLayouts?: { forward?: string; reverse?: string } };

const publicRoot = new URL('./public/', import.meta.url);
const disk = (path: string) => new URL(path.split('?')[0], publicRoot);

function files(directory: string): string[] {
  return readdirSync(disk(directory), { withFileTypes: true })
    .flatMap(file => file.isDirectory() ? files(`${directory}/${file.name}`) : [`${directory}/${file.name}`]);
}

function collectPack(paths: string[]): Pack {
  const hash = createHash('sha256');
  const assets = [...new Set(paths)].sort().map(path => {
    const url = disk(path);
    hash.update(path);
    hash.update(readFileSync(url));
    return { path, bytes: statSync(url).size };
  });
  return { revision: hash.digest('hex').slice(0, 12), assets };
}

export function createOfflineCourseManifest(): string {
  const { tracks } = JSON.parse(readFileSync(disk('assets/data/game_config.json'), 'utf8')) as { tracks: Course[] };
  const models = files('assets/models').filter(path => /\.glb$/i.test(path));
  const shared = collectPack([
    ...models, ...files('assets/fonts'), ...files('assets/ui'),
    ...files('assets/audio').filter(path => !path.endsWith('.json')),
  ]);
  const layoutVersions: Record<string, { forward: string; reverse: string }> = {};
  const courses = Object.fromEntries(tracks.map(track => {
    const directory = `assets/tracks/${track.id}`;
    const query = track.assetRevision ? `?v=${encodeURIComponent(track.assetRevision)}&opt=6` : '?opt=6';
    const layoutFiles = Object.values(track.placementLayouts ?? {}).filter((value): value is string => !!value);
    const meta = JSON.parse(readFileSync(disk(`${directory}/meta.json`), 'utf8'));
    const layoutHash = (direction: 'forward' | 'reverse') => {
      const file = track.placementLayouts?.[direction];
      const layout = file ? JSON.parse(readFileSync(disk(`${directory}/${file}`), 'utf8').replace(/^\uFEFF/, '')) : null;
      return createHash('sha256').update(JSON.stringify([direction, track.assetRevision, meta, layout])).digest('hex').slice(0, 10);
    };
    layoutVersions[track.id] = { forward: layoutHash('forward'), reverse: layoutHash('reverse') };
    const dependencies: string[] = [];
    for (const file of layoutFiles) {
      const { parts } = JSON.parse(readFileSync(disk(`${directory}/${file}`), 'utf8').replace(/^\uFEFF/, '')) as { parts: { asset?: string }[] };
      for (const part of parts) {
        const source = /^track-meshes\/([a-z0-9_]+)\//.exec(part.asset ?? '')?.[1];
        if (source) dependencies.push(`assets/tracks/${source}/visual.glb`);
      }
    }
    const sky = Object.values(meta.renderSettings?.skybox ?? {}).filter((file): file is string => typeof file === 'string' && !!file);
    return [track.id, collectPack([
      ...['meta.json', 'visual.glb', 'collision.glb'].map(file => `${directory}/${file}${query}`),
      ...layoutFiles.map(file => `${directory}/${file}?layout=2`),
      ...sky.map(file => `assets/skyboxes/${file}`),
      ...dependencies,
    ])];
  }));
  return JSON.stringify({ shared, courses, layoutVersions });
}
