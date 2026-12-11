import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import catalog from './track-placement-models.json';
import trackMeshes from './track-mesh-catalog.json';
import { prepareCreature } from './TrackCreatureAssets';
import { isMushroomMeshName } from './MushroomCollision';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { PROP_LABELS, type GameConfig } from '../types';

const creatureNames: Record<string, string> = {
  bear: '北极熊', cow: '奶牛', dog: '恶犬', ghost: '幽灵', horse: '马', mole: '地鼠',
  octopus: '章鱼', pirate: '海盗', plant: '植物怪', pterosaur: '吐火翼龙', qiqi: '蘑菇精灵',
  remains_monster: '遗迹巨兽', robber: '强盗', robot: '机器人', rock: '石头怪',
  seal: '海豹', shark: '鲨鱼', stone_man: '石像',
};

const propNames: Record<string, string> = {
  cannonball: '炮弹', cannonball_p02: '海盗船炮弹', prop_banana: PROP_LABELS.BANANA,
  prop_blue_tortoise: PROP_LABELS.TORTOISE_BLUE, prop_bomb: PROP_LABELS.BOMB, prop_box: '道具箱',
  prop_cheat_box: PROP_LABELS.CHEAT_BOX, prop_green_tortoise: PROP_LABELS.TORTOISE_GREEN,
  prop_missile: PROP_LABELS.MISSILE, prop_mushroom: '加速蘑菇', prop_red_tortoise: PROP_LABELS.TORTOISE_RED,
  prop_sphere: '护盾球', prop_thundercloud: PROP_LABELS.THUNDER_CLOUD,
};

export const MODEL_KIND_LABELS = {
  vegetation: '树木与植被', rocks: '岩石与矿晶', structures: '建筑与构筑物', course: '路面与赛道设施',
  props: '场景道具', terrain: '地形与环境', actors: '角色与生物', vehicles: '赛车与载具',
  items: '比赛道具', effects: '效果与标记', other: '其他网格',
} as const;
type ModelKind = keyof typeof MODEL_KIND_LABELS;

const scenery: Record<string, { label: string; height: number; kind: ModelKind; keywords?: string }> = {
  'farm-tree': { label: '牧场绿树', height: 7, kind: 'vegetation' },
  'harbor-palm': { label: '海湾棕榈树', height: 9, kind: 'vegetation', keywords: '椰子树' },
  'maple-tree': { label: '山谷绿树', height: 10, kind: 'vegetation', keywords: '枫叶山谷' },
  'golden-maple': { label: '山谷秋叶树', height: 10, kind: 'vegetation', keywords: '枫叶山谷' },
  'wooden-crate': { label: '牧场木箱', height: 2.8, kind: 'props', keywords: '箱子 货箱' },
  'wooden-barrel': { label: '牧场木桶', height: 2.7, kind: 'props' },
  'pirate-cage': { label: '海盗船铁笼', height: 3.2, kind: 'props' },
  'cavern-boulder': { label: '洞穴岩石', height: 3.4, kind: 'rocks', keywords: '石头 岩块' },
  'cavern-rock-spire': { label: '洞穴岩柱', height: 6, kind: 'rocks', keywords: '石头 石柱 岩石' },
  'forest-crystal': { label: '蘑菇林水晶', height: 3.5, kind: 'rocks', keywords: '矿石 晶体' },
};

interface ModelGroup {
  category: string;
  label?: string;
  models: Array<{ path: string; label: string; kind: ModelKind; keywords?: string; track?: string }>;
}

const extracted = Object.entries(trackMeshes).flatMap(([track, entries]) =>
  entries.map(entry => ({
    ...entry,
    path: `track-meshes/${track}/${entry.mesh}`,
    track,
    kind: Object.hasOwn(MODEL_KIND_LABELS, entry.kind) ? entry.kind as ModelKind : 'other' as const,
  })));
/* @internal provenance:NyxKy */
const extractedById = new Map(extracted.map(model => [model.path, model]));

export function cacheTrackMeshSources(load: (url: string) => Promise<GLTF>, release?: (model: GLTF) => void) {
  const tracks = new Map<string, Promise<GLTF>>();
  return (url: string) => {
    const cleanUrl = url.replace(/^\.\//, '');
    const cacheKey = cleanUrl.split('?')[0];
    if (!cacheKey.startsWith('assets/tracks/')) return load(url);
    let flight = tracks.get(cacheKey);
    if (flight) tracks.delete(cacheKey);
    else {
      flight = load(cleanUrl).catch(error => {
        if (tracks.get(cacheKey) === flight) tracks.delete(cacheKey);
        throw error;
      });
    }
    tracks.set(cacheKey, flight);
    if (tracks.size > 2) {
      const [oldUrl, oldModel] = tracks.entries().next().value!;
      tracks.delete(oldUrl);
      if (release) void oldModel.then(release, () => undefined);
    }
    return flight;
  };
}

export const PLACEMENT_MODEL_GROUPS: ModelGroup[] = [
  ...Object.entries(catalog).map(([category, ids]) => ({
    category,
    label: ({ characters: '角色', karts: '赛车', props: '道具模型', 'track-actors': '赛道生物' })[category],
    models: ids.map(id => ({
      path: `${category}/${id}`, label: (category === 'track-actors' ? creatureNames[id] :
        category === 'props' ? propNames[id] : undefined) ?? id,
      kind: category === 'props' ? 'items' as const : category === 'karts' ? 'vehicles' as const : 'actors' as const,
    })),
  })),
  {
    category: 'scenery', label: '场景摆件',
    models: Object.entries(scenery).map(([id, model]) => ({
      path: `scenery/${id}`, label: model.label, kind: model.kind, keywords: model.keywords,
    })),
  },
  { category: 'track-meshes', label: '赛道原始模型', models: extracted.map(entry =>
    isMushroomMeshName(entry.label) ? { ...entry, label: '弹跳大蘑菇' } : entry) },
];
export const PLACEMENT_MODEL_LABELS = new Map(PLACEMENT_MODEL_GROUPS.flatMap(group =>
  group.models.map(({ path, label }) => [path, label] as const)));
export const ITEM_BOX_MODEL = 'props/prop_box';

export function isTrackActorPlacement(asset?: string): boolean {
  return asset?.startsWith('track-actors/') ?? false;
}

export function isMushroomPlacement(asset?: string): boolean {
  const entry = asset ? extractedById.get(asset) : undefined;
  return entry ? isMushroomMeshName(entry.label) : false;
}

export function placementModelName(path: string, config?: Pick<GameConfig, 'characters' | 'cars'>) {
  const [category, key] = path.split('/');
  if (isMushroomPlacement(path)) return '弹跳大蘑菇';
  if (category === 'characters') {
    const character = config?.characters.find(entry => entry.key === key);
    if (character) return key.startsWith('evo_') ? `${character.name}（进化版）` : character.name;
  }
  if (category === 'karts') {
    const car = config?.cars?.find(entry => entry.key === key);
    if (car) return car.name;
  }
  return PLACEMENT_MODEL_LABELS.get(path) ?? key;
}

function pickTrackMesh(gltf: GLTF, entry: typeof extracted[number]): THREE.Object3D {
  const association = (object: THREE.Object3D) => gltf.parser.associations.get(object) as { nodes?: number } | undefined;
  let node: THREE.Object3D | undefined;
  gltf.scene.traverse(object => {
    if (association(object)?.nodes === entry.node) node = object;
  });
  const definition = gltf.parser.json.nodes[entry.node];
  if (!node || definition?.mesh !== entry.mesh || (definition.name && definition.name !== entry.label)) {
    throw new Error('Track mesh no longer matches the catalog');
  }
  gltf.scene.updateMatrixWorld(true);
  const model = node.clone(false);
  // Several glTF primitives can belong to one mesh. Child glTF nodes belong to separate models.
  for (const child of node.children) {
    if (association(child)?.nodes === undefined) model.add(child.clone(true));
  }
  node.matrixWorld.clone().setPosition(0, 0, 0).decompose(model.position, model.quaternion, model.scale);
  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    object.geometry = object.geometry.clone();
    object.material = Array.isArray(object.material)
      ? object.material.map(m => m.clone())
      : object.material.clone();
  });
  return model;
}

export async function makePlacementModel(path: string, load: (url: string) => Promise<GLTF>): Promise<THREE.Group> {
  if (!PLACEMENT_MODEL_LABELS.has(path)) throw new Error('Unknown placement model');
  const entry = extractedById.get(path);
  const gltf = await load(entry ? `assets/tracks/${entry.track}/visual.glb` : `assets/models/${path}.glb`);
  const holder = new THREE.Group();
  if (isTrackActorPlacement(path)) {
    const model = prepareCreature(gltf, path.split('/')[1], false);
    const mixer = new THREE.AnimationMixer(model.model);
    const idle = model.clips.find(clip => /idle/i.test(clip.name)) ?? model.clips[0];
    if (idle) {
      mixer.clipAction(idle).play();
      mixer.update(0);
    }
    mixer.uncacheRoot(model.model);
    holder.add(model.model);
    return holder;
  }
  const model = entry ? pickTrackMesh(gltf, entry) : clone(gltf.scene);
  const bounds = new THREE.Box3().setFromObject(model, true);
  if (!bounds.isEmpty()) {
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    const span = Math.max(size.x, size.y, size.z);
    const sceneryHeight = path.startsWith('scenery/') ? scenery[path.split('/')[1]].height : undefined;
    const goal = entry ? 6 : path.startsWith('karts/') ? 3.5 : path.startsWith('characters/') ? 2.5 : 2;
    const factor = sceneryHeight && size.y > 0 ? sceneryHeight / size.y : span > 0 ? goal / span : 1;
    model.scale.multiplyScalar(factor);
    model.position.multiplyScalar(factor).sub(new THREE.Vector3(center.x, bounds.min.y, center.z).multiplyScalar(factor));
  }
  holder.add(model);
  return holder;
}
/*! nk-origin:NyxKy */
