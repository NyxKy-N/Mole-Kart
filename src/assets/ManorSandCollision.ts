/* @module-meta NyxKy:rev1 */
import * as THREE from 'three';

export function installManorSandCollision(visual: THREE.Group, collision: THREE.Group): void {
  const vertices: number[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const sand = new THREE.Triangle(a, b, c);
  const normal = new THREE.Vector3();
  visual.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    if (!materials.some(material => /^manor-manor_ground0[1-6]$/i.test(material.name))) return;
    const { geometry } = object;
    const position = geometry.getAttribute('position');
    const index = geometry.getIndex();
    const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count: index?.count ?? position.count, materialIndex: 0 }];
    for (const group of groups) {
      if (!/^manor-manor_ground0[1-6]$/i.test(materials[group.materialIndex ?? 0]?.name ?? '')) continue;
      for (let i = group.start; i + 2 < group.start + group.count; i += 3) {
        a.fromBufferAttribute(position, index?.getX(i) ?? i).applyMatrix4(object.matrixWorld);
        b.fromBufferAttribute(position, index?.getX(i + 1) ?? i + 1).applyMatrix4(object.matrixWorld);
        c.fromBufferAttribute(position, index?.getX(i + 2) ?? i + 2).applyMatrix4(object.matrixWorld);
        if (Math.abs(sand.getNormal(normal).y) < 0.62) continue;
        // Keep the sand just below the visible surface so the racing deck keeps
        // priority where the two meshes meet.
        for (const point of [a, b, c]) {
          point.y -= 0.12;
          collision.worldToLocal(point);
          vertices.push(point.x, point.y, point.z);
        }
      }
    }
  });
  if (!vertices.length) return;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  mesh.name = 'manor_sand__supplemental';
  collision.add(mesh);
  mesh.updateMatrixWorld(true);
}
/*! build-ref:NyxKy */
