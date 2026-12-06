import * as THREE from 'three';
import type { TrackTriggerBox } from '../types';

export function addVisibleMushroomCaps(pads: TrackTriggerBox[], visual: THREE.Group, collision: THREE.Group): void {
  const candidates: THREE.Mesh[] = [];
  visual.traverse(obj => {
    if (obj instanceof THREE.Mesh && /^mush03_sta_world(?:_+\d+)?$/i.test(obj.name)) candidates.push(obj);
  });
  const ray = new THREE.Raycaster();
  ray.far = 14;
  const up = new THREE.Vector3(0, -1, 0);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const normal = new THREE.Vector3(), side = new THREE.Vector3();
  const used = new Set<THREE.Mesh>();
  pads.forEach((pad, id) => {
    if (pad.size[0] < 17 || pad.size[2] < 17) return;
    const [x, y, z] = pad.pos;
    ray.set(new THREE.Vector3(x, y + 10, z), up);
    const hit = ray.intersectObjects(candidates, false).find(result => Math.abs(result.point.y - y) < 6);
    const mesh = hit?.object as THREE.Mesh | undefined;
    if (!mesh || used.has(mesh)) return;
    used.add(mesh);
    const { geometry } = mesh;
    const position = geometry.getAttribute('position');
    const indices = geometry.index;
    const orientation = Math.sign(mesh.matrixWorld.determinant());
    const vertices: number[] = [];
    for (let i = 0; i + 2 < (indices?.count ?? position.count); i += 3) {
      a.fromBufferAttribute(position, indices ? indices.getX(i) : i).applyMatrix4(mesh.matrixWorld);
      b.fromBufferAttribute(position, indices ? indices.getX(i + 1) : i + 1).applyMatrix4(mesh.matrixWorld);
      c.fromBufferAttribute(position, indices ? indices.getX(i + 2) : i + 2).applyMatrix4(mesh.matrixWorld);
      normal.subVectors(b, a).cross(side.subVectors(c, a)).normalize();
      const high = Math.max(a.y, b.y, c.y);
      if (normal.y * orientation < 0.28 || high < y - 0.5) continue;
      for (const point of [a, b, c]) vertices.push(...collision.worldToLocal(point).toArray());
    }
    if (!vertices.length) return;
    const cap = new THREE.BufferGeometry();
    cap.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    cap.computeVertexNormals();
    const collider = new THREE.Mesh(cap, new THREE.MeshBasicMaterial());
    collider.name = `road__mushroom_cap_${id}`;
    collision.add(collider);
  });
  collision.updateMatrixWorld(true);
}
