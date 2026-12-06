import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import catalog from './track-placement-models.json';
import { prepareCreature } from './TrackCreatureAssets';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';

const creatureNames: Record<string, string> = {
  bear: '北极熊', cow: '奶牛', dog: '恶犬', ghost: '幽灵', horse: '马', mole: '地鼠',
  octopus: '章鱼', pirate: '海盗', plant: '植物怪', pterosaur: '翼龙', qiqi: '蘑菇精灵',
  remains_monster: '遗迹巨兽', robber: '强盗', robot: '机器人', rock: '石头怪',
  seal: '海豹', shark: '鲨鱼', stone_man: '石像',
};

export const PLACEMENT_MODEL_GROUPS = Object.entries(catalog).map(([category, ids]) => ({
  category,
  label: ({ characters: '角色', karts: '赛车', props: '道具模型', 'track-actors': '赛道生物' })[category],
  models: ids.map(id => ({
    path: `${category}/${id}`, label: category === 'track-actors' ? creatureNames[id] ?? id : id,
  })),
}));
export const PLACEMENT_MODEL_LABELS = new Map(PLACEMENT_MODEL_GROUPS.flatMap(group =>
  group.models.map(({ path, label }) => [path, label] as const)));
export const ITEM_BOX_MODEL = 'props/prop_box';

export async function makePlacementModel(path: string, load: (url: string) => Promise<GLTF>): Promise<THREE.Group> {
  if (!PLACEMENT_MODEL_LABELS.has(path)) throw new Error('Unknown placement model');
  const gltf = await load(`assets/models/${path}.glb`);
  const holder = new THREE.Group();
  if (path.startsWith('track-actors/')) {
    const model = prepareCreature(gltf, path.split('/')[1], false);
    const mixer = new THREE.AnimationMixer(model.model);
    const idle = model.clips.find(clip => /idle/i.test(clip.name)) ?? model.clips[0];
    if (idle) {
      mixer.clipAction(idle).play();
      mixer.update(0);
    }
    holder.add(model.model);
    return holder;
  }
  const model = clone(gltf.scene);
  const bounds = new THREE.Box3().setFromObject(model, true);
  if (!bounds.isEmpty()) {
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    const span = Math.max(size.x, size.y, size.z);
    const goal = path.startsWith('karts/') ? 3.5 : path.startsWith('characters/') ? 2.5 : 2;
    const factor = span > 0 ? goal / span : 1;
    model.scale.multiplyScalar(factor);
    model.position.multiplyScalar(factor).sub(new THREE.Vector3(center.x, bounds.min.y, center.z).multiplyScalar(factor));
  }
  holder.add(model);
  return holder;
}
