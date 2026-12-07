import * as THREE from 'three';

const STREAMS = 12;
const DROPS = 12;

export class ColdFountains {
  private readonly fountains: THREE.Points[] = [];
  private readonly replaced: { mesh: THREE.Mesh; visible: boolean }[] = [];
  private readonly material = new THREE.ShaderMaterial({
    vertexShader: `
      attribute float brightness;
      varying float vBrightness;
      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        vBrightness = brightness;
        gl_PointSize = clamp(100.0 / max(1.0, -view.z), 1.0, 5.0);
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `
      varying float vBrightness;
      void main() {
        float mask = 1.0 - smoothstep(.18, .5, length(gl_PointCoord - .5));
        gl_FragColor = vec4(.66, .90, 1.0, vBrightness * mask);
      }`,
    transparent: true,
    depthWrite: false,
  });

  constructor(root: THREE.Group, scene: THREE.Scene) {
    root.updateMatrixWorld(true);
    root.traverseVisible(obj => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (![obj.material].flat().some(mat => /^(?:manor-foun_mov|port_sta-orig_blinn1)$/i.test(mat.name))) return;
      const bounds = new THREE.Box3().setFromObject(obj, true);
      const size = bounds.getSize(new THREE.Vector3());
      if (size.y < 2 || Math.min(size.x, size.z) < 3) return;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(STREAMS * DROPS * 3), 3).setUsage(THREE.DynamicDrawUsage));
      geometry.setAttribute('brightness', new THREE.BufferAttribute(new Float32Array(STREAMS * DROPS), 1).setUsage(THREE.DynamicDrawUsage));
      const radius = Math.min(size.x, size.z) * 0.39;
      const height = size.y;
      geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, height * 0.45, 0), Math.hypot(radius, height));
      const fountain = new THREE.Points(geometry, this.material);
      bounds.getCenter(fountain.position);
      fountain.position.y = bounds.min.y + 0.18 * height;
      fountain.userData = { radius, height };
      this.fountains.push(fountain);
      scene.add(fountain);
    });
    if (!this.fountains.length) return;
    root.traverse(obj => {
      if (!(obj instanceof THREE.Mesh)) return;
      const name = String(obj.userData.name || obj.name);
      if (!/^water(?:up|wr)(?:_\d+)?$/i.test(name) && ![obj.material].flat().some(mat => /^water_05(?:$|\|)/i.test(mat.name))) return;
      this.replaced.push({ mesh: obj, visible: obj.visible });
      obj.visible = false;
    });
  }

  update(clock: number, observer: THREE.Vector3, reduced: boolean): void {
    for (const fountain of this.fountains) {
      fountain.visible = fountain.position.distanceToSquared(observer) < 145 ** 2;
      if (!fountain.visible) continue;
      const positions = fountain.geometry.getAttribute('position');
      const brightness = fountain.geometry.getAttribute('brightness');
      const { radius, height } = fountain.userData;
      const streams = reduced ? STREAMS / 2 : STREAMS;
      for (let stream = 0; stream < streams; stream++) {
        const angle = stream / streams * Math.PI * 2;
        const directionX = Math.cos(angle), directionZ = Math.sin(angle);
        const reach = 0.83 + 0.15 * Math.sin(stream * 2.4);
        for (let drop = 0; drop < DROPS; drop++) {
          const index = stream * DROPS + drop;
          const t = (clock * (0.73 + 0.05 * (stream % 3)) + drop / DROPS + stream * 0.137) % 1;
          const distance = radius * reach * (0.10 + 0.90 * t);
          const y = height * (0.60 * (1 - t) + 1.52 * t * (1 - t));
          positions.setXYZ(index, directionX * distance, y, directionZ * distance);
          brightness.setX(index, Math.min(1, (1 - t) * 9) * (0.50 + 0.42 * Math.sin((drop + 1) * 2.9) ** 2));
        }
      }
      positions.needsUpdate = brightness.needsUpdate = true;
      fountain.geometry.setDrawRange(0, streams * DROPS);
    }
  }

  dispose(): void {
    for (const fountain of this.fountains) {
      fountain.removeFromParent();
      fountain.geometry.dispose();
    }
    for (const { mesh, visible } of this.replaced) mesh.visible = visible;
    this.material.dispose();
  }
}
