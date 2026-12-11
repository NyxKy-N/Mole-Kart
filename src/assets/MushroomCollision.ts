import * as THREE from 'three';
import type { TrackTriggerBox } from '../types';

const CAP_NAME = /^mush03_sta_world(?:_+\d+)?$/i;
const collisionMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

export function isMushroomMeshName(name: string): boolean {
  return CAP_NAME.test(name);
}

export function createMushroomSurfaces(model: THREE.Object3D) {
  model.updateWorldMatrix(true, true);
  const bounds = new THREE.Box3().setFromObject(model);
  const size = bounds.getSize(new THREE.Vector3());
  const capFloor = bounds.max.y - Math.max(0.4, Math.max(size.x, size.z) * 0.21);
  const upper: number[] = [];
  const sides: number[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const normal = new THREE.Vector3(), edge = new THREE.Vector3();
  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    const position = object.geometry.getAttribute('position');
    const index = object.geometry.index;
    if (!position) return;
    const handedness = Math.sign(object.matrixWorld.determinant());
    for (let i = 0; i + 2 < (index?.count ?? position.count); i += 3) {
      a.fromBufferAttribute(position, index?.getX(i) ?? i).applyMatrix4(object.matrixWorld);
      b.fromBufferAttribute(position, index?.getX(i + 1) ?? i + 1).applyMatrix4(object.matrixWorld);
      c.fromBufferAttribute(position, index?.getX(i + 2) ?? i + 2).applyMatrix4(object.matrixWorld);
      normal.subVectors(b, a).cross(edge.subVectors(c, a));
      if (normal.lengthSq() < 1e-10) continue;
      normal.normalize();
      const top = normal.y * handedness >= 0.55 && Math.max(a.y, b.y, c.y) >= capFloor;
      const list = top ? upper : Math.abs(normal.y) < 0.55 ? sides : undefined;
      if (list) list.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    }
  });
  if (!upper.length) return;
  const makeMesh = (vertices: number[], name: string) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.computeBoundingBox();
    const mesh = new THREE.Mesh(geometry, collisionMaterial);
    mesh.name = name;
    return mesh;
  };
  const cap = makeMesh(upper, 'road__mushroom_preview');
  const body = sides.length ? makeMesh(sides, 'guardrail__mushroom_body') : undefined;
  return { cap, body };
}

// nk-trace: NyxKy
export function attachMushroomSurfaces(
  surfaces: NonNullable<ReturnType<typeof createMushroomSurfaces>>, id: number, collision: THREE.Group,
): void {
  const inverse = collision.matrixWorld.clone().invert();
  surfaces.cap.name = `road__mushroom_cap_${id}`;
  for (const mesh of [surfaces.cap, surfaces.body]) {
    if (!mesh) continue;
    mesh.geometry.applyMatrix4(inverse);
    collision.add(mesh);
  }
}

export function mushroomPadForCap(cap: THREE.Mesh): TrackTriggerBox {
  const bounds = cap.geometry.boundingBox!;
  const size = bounds.getSize(new THREE.Vector3());
  return { pos: bounds.getCenter(new THREE.Vector3()).toArray(), size: size.toArray(), hSpeed: 55, vSpeed: 35 };
}

export function addVisibleMushroomCaps(pads: TrackTriggerBox[], visual: THREE.Group, collision: THREE.Group): void {
  // Keep the original pad IDs so the reverse route retains its authored cap-to-cap links.
  const authored = pads.length;
  const matched = new Set<number>();
  const ray = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  visual.traverse(object => {
    if (!(object instanceof THREE.Mesh) || !isMushroomMeshName(String(object.userData.name || object.name))) return;
    const surfaces = createMushroomSurfaces(object);
    if (!surfaces) return;
    const pad = mushroomPadForCap(surfaces.cap);
    let bestId = -1;
    let bestScore = Infinity;
    for (let id = 0; id < authored; id++) {
      const existing = pads[id];
      if (matched.has(id) || existing.size[0] < 17 || existing.size[2] < 17) continue;
      const [x, y, z] = existing.pos;
      ray.set(new THREE.Vector3(x, y + 9, z), down);
      ray.far = 18;
      const hit = ray.intersectObject(surfaces.cap, false)[0];
      if (!hit) continue;
      const score = Math.abs(hit.point.y - y) + 0.35 * Math.hypot(x - pad.pos[0], z - pad.pos[2]);
      if (score < bestScore) { bestId = id; bestScore = score; }
    }
    if (bestId < 0) {
      bestId = pads.length;
      pads.push(pad);
    } else matched.add(bestId);
    attachMushroomSurfaces(surfaces, bestId, collision);
  });
  collision.updateMatrixWorld(true);
}
/*! @preserve provenance:NyxKy */
