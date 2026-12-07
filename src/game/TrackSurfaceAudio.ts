import * as THREE from 'three';
import { isGlacierTrack, type SurfaceType } from '../types';
import type { KartEntity } from './KartPhysics';
import type { TrackCollision } from './TrackCollision';

export type TireSurface = 'sand' | 'grass' | 'dirt' | 'mud' | 'stone' | 'gravel' | 'asphalt' | 'ice' | 'snow' | 'water' | 'wood' | 'metal';
export interface TireContact { material: TireSurface; weight: number; depth: number }

const EXTRACTED_PORT_MATERIALS: Record<string, TireSurface> = {
  '02': 'stone', '03': 'sand', '04': 'grass', '07': 'grass', '08': 'grass', '09': 'stone',
  '11': 'stone', '13': 'stone', '19': 'sand',
};

const TRAINING_MATERIALS: Record<string, TireSurface> = {
  '100': 'grass', '129': 'grass', '45': 'grass', '102': 'asphalt', '193': 'sand',
  '195': 'asphalt', '126': 'grass', '109': 'sand',
};

export function tireSurfaceForMaterial(material: string, trackId: string): TireSurface | null {
  const name = material.toLowerCase();
  const port = /^port-(\d{2}) - default$/.exec(name);
  if (trackId === 'apk_port' && port && EXTRACTED_PORT_MATERIALS[port[1]]) return EXTRACTED_PORT_MATERIALS[port[1]];
  const training = /^novice-material #(\d+)$/.exec(name);
  if (training && TRAINING_MATERIALS[training[1]]) return TRAINING_MATERIALS[training[1]];
  if (/snow|^ice-massif_i[12]/.test(name)) return 'snow';
  if (isGlacierTrack(trackId) && /sandv2|ground_i|ice_ground/.test(name)) return 'ice';
  if (/sand|^manor-manor_ground\d|^sky-skyroad|^factory-ground_fac$/.test(name)) return 'sand';
  if (/grass|gress|^farm-(?:fgras?|gra)$|^sky-skygras/.test(name)) return 'grass';
  if (/wet.?dirt|mud|swamp/.test(name)) return 'mud';
  if (/gravel|scree|^cavern-road$|^factory-packway$/.test(name)) return 'gravel';
  if (/dirt|earth|^farm-land$|^mogu-road_sta$/.test(name)) return 'dirt';
  if (/asphalt|tarmac|^maple-road_|^abyss-road$/.test(name)) return 'asphalt';
  if (/brickfloor|cobble|tiles|masonry|^port-(?:ground|cement|stone)$|^ice-ice_ground$|^volcano-groundv_sta$/.test(name)) return 'stone';
  if (/^mogu-(?:wood[ry]|bridge)_sta$|^(?:abyss|cavern)-wood$|^manor-bridge_|deck|plank/.test(name)) return 'wood';
  if (/^factory-(?:tile_fac|fac_01|material #1104|metalwall_\d+)$|^(?:abyss|cavern)-(?:deep-)?metal$|diamond.?plate|catwalk/.test(name)) return 'metal';
  return null;
}

interface SoundMesh {
  mesh: THREE.Mesh;
  bounds: THREE.Box3;
  materials: (TireSurface | null)[];
}

export class TrackSurfaceAudio {
  private readonly groundMeshes: SoundMesh[] = [];
  private readonly ray = new THREE.Raycaster();
  private readonly down = new THREE.Vector3(0, -1, 0);
  private readonly normal = new THREE.Vector3();
  private readonly hits: THREE.Intersection[] = [];
  private readonly normalMatrix = new THREE.Matrix3();
  private lastSampleAt = -Infinity;
  private lastSurface?: SurfaceType;
  private lastProfile: TireSurface | null = null;
  private lastContactAt = -Infinity;
  private contactSurface: SurfaceType = 'air';
  private contacts: TireContact[] = [];
  private readonly wheel = new THREE.Vector3();
  private readonly zeroContacts: TireContact[] = [];

  constructor(root: THREE.Group, private readonly trackId: string) {
    root.updateMatrixWorld(true);
    root.traverseVisible(obj => {
      if (!(obj instanceof THREE.Mesh)) return;
      const materials = [obj.material].flat().map(material => tireSurfaceForMaterial(material.name, trackId));
      if (!materials.some(Boolean)) return;
      obj.geometry.computeBoundingBox();
      const bounds = obj.geometry.boundingBox!.clone().applyMatrix4(obj.matrixWorld);
      this.groundMeshes.push({ mesh: obj, bounds, materials });
    });
  }

  sample(pos: THREE.Vector3, surface: SurfaceType, now: number): TireSurface | null {
    if (surface !== 'road' && surface !== 'offroad' && surface !== 'boost') {
      this.lastSurface = undefined;
      return surface === 'water_shallow' ? 'water' : null;
    }
    if (surface === this.lastSurface && now - this.lastSampleAt < 75) return this.lastProfile;

    this.lastSampleAt = now;
    this.lastSurface = surface;
    this.lastProfile = this.materialAt(pos, surface);
    return this.lastProfile;
  }

  sampleContacts(kart: KartEntity, collision: TrackCollision, now: number): readonly TireContact[] {
    if (!kart.grounded) {
      this.contactSurface = 'air';
      return this.zeroContacts;
    }
    if (this.contactSurface === kart.surface && now - this.lastContactAt < 82) return this.contacts;
    this.lastContactAt = now;
    this.contactSurface = kart.surface;
    const wheels = [...kart.visual.frontWheels.slice(0, 2), ...kart.visual.rearWheels.slice(0, 2)];
    const materials = new Map<TireSurface, TireContact>();
    const touch = (x: number, z: number) => {
      const base = kart.pos;
      const expected = base.y - ((x - base.x) * kart.groundNormal.x + (z - base.z) * kart.groundNormal.z) /
        Math.max(0.55, kart.groundNormal.y);
      const hit = collision.raycastGround(x, expected - 0.65, z, 2);
      if (!hit.hit || Math.abs(hit.y - expected) > 0.8) return;
      if (hit.surface !== 'road' && hit.surface !== 'boost' && hit.surface !== 'offroad' && hit.surface !== 'water_shallow') return;
      this.wheel.set(x, hit.y, z);
      let floor = hit.surface === 'water_shallow' ? 'water' as const : this.materialAt(this.wheel, hit.surface);
      let depth = 0;
      if (floor === 'water') {
        const underneath = collision.raycastRoadColumn(x, z, hit.y - 0.4);
        depth = underneath.hit && underneath.y <= hit.y ? Math.min(1, (hit.y - underneath.y) / 1.1) : 0.48;
      } else if (floor === 'dirt' && kart.surface === 'water_shallow') floor = 'mud';
      const previous = materials.get(floor);
      if (previous) { previous.weight++; previous.depth = Math.max(previous.depth, depth); }
      else materials.set(floor, { material: floor, weight: 1, depth });
    };
    for (const wheel of wheels) {
      wheel.getWorldPosition(this.wheel);
      if (Math.hypot(this.wheel.x - kart.pos.x, this.wheel.z - kart.pos.z) < 3.4) touch(this.wheel.x, this.wheel.z);
    }
    if (!materials.size) touch(kart.pos.x, kart.pos.z);
    const total = [...materials.values()].reduce((sum, contact) => sum + contact.weight, 0);
    this.contacts = [...materials.values()];
    for (const contact of this.contacts) contact.weight /= Math.max(1, total);
    return this.contacts;
  }

  private materialAt(pos: THREE.Vector3, surface: SurfaceType): TireSurface {
    const tolerance = 0.67;
    this.ray.ray.origin.set(pos.x, pos.y + tolerance, pos.z);
    this.ray.ray.direction.copy(this.down);
    this.ray.far = 2 * tolerance;
    let bestDistance = Infinity;
    let profile: TireSurface | null = null;
    for (const { mesh, bounds, materials } of this.groundMeshes) {
      if (pos.x < bounds.min.x || pos.x > bounds.max.x || pos.z < bounds.min.z || pos.z > bounds.max.z ||
        pos.y + tolerance < bounds.min.y || pos.y - tolerance > bounds.max.y) continue;
      this.hits.length = 0;
      this.ray.intersectObject(mesh, false, this.hits);
      for (const hit of this.hits) {
        if (!hit.face) continue;
        const material = materials[hit.face.materialIndex];
        const distance = Math.abs(hit.point.y - pos.y);
        if (!material || distance >= bestDistance) continue;
        this.normalMatrix.getNormalMatrix(mesh.matrixWorld);
        if (this.normal.copy(hit.face.normal).applyNormalMatrix(this.normalMatrix).y < 0.45) continue;
        bestDistance = distance;
        profile = material;
      }
    }
    if (profile === 'ice' && surface === 'offroad' && isGlacierTrack(this.trackId)) return 'snow';
    return profile ?? this.fallback(surface);
  }

  private fallback(surface: SurfaceType): TireSurface {
    if (isGlacierTrack(this.trackId)) return surface === 'offroad' ? 'snow' : 'ice';
    if (this.trackId === 'pirate_ship') return 'wood';
    if (this.trackId === 'cavern' && surface === 'offroad') return 'gravel';
    if (surface === 'offroad') return 'grass';
    if (/^(?:mk1_)?farm$|^mogu$/.test(this.trackId)) return 'dirt';
    if (/^(?:mk1_|apk_)?manor$/.test(this.trackId)) return 'sand';
    if (this.trackId === 'novice' || this.trackId === 'abyss' || /maple$/.test(this.trackId)) return 'asphalt';
    return 'stone';
  }
}
