import * as THREE from 'three';
import { isGlacierTrack, type SurfaceType } from '../types';

export type TireSurface = 'sand' | 'grass' | 'dirt' | 'stone' | 'ice' | 'water' | 'wood' | 'metal';

export function tireSurfaceForMaterial(material: string, trackId: string): TireSurface | null {
  const name = material.toLowerCase();
  if (isGlacierTrack(trackId) && /sandv2|ground_i|ice_ground/.test(name)) return 'ice';
  if (/sand|^manor-manor_ground\d|^sky-skyroad/.test(name)) return 'sand';
  if (/grass|gress|^farm-(?:fgras?|gra)$|^sky-skygras/.test(name)) return 'grass';
  if (/dirt|mud|^farm-land$|^mogu-road_sta$/.test(name)) return 'dirt';
  if (/brickfloor|cobble|tiles|^port-ground$|^maple-road_|^ice-ice_ground$|^abyss-road$/.test(name)) return 'stone';
  if (/^mogu-(?:wood[ry]|bridge)_sta$|^abyss-wood$|deck|plank/.test(name)) return 'wood';
  if (/^factory-ground_fac$|^(?:abyss|cavern)-metal$|diamond.?plate|catwalk/.test(name)) return 'metal';
  if (/^cavern-road$/.test(name)) return 'stone';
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
    const tolerance = 0.9;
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
    this.lastProfile = profile ?? this.fallback(surface);
    return this.lastProfile;
  }

  private fallback(surface: SurfaceType): TireSurface {
    if (isGlacierTrack(this.trackId) && surface !== 'offroad') return 'ice';
    if (surface === 'offroad') return 'grass';
    if (/^(?:mk1_)?farm$|^mogu$/.test(this.trackId)) return 'dirt';
    if (/^(?:mk1_|apk_)?manor$/.test(this.trackId)) return 'sand';
    if (this.trackId === 'pirate_ship') return 'wood';
    return 'stone';
  }
}
