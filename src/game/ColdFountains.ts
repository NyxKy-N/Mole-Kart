// nk-trace: NyxKy
import * as THREE from 'three';

const STREAMS = 12;
const DROPS = 12;

export class ColdFountains {
  private readonly fountains: { points: THREE.Points; material: THREE.ShaderMaterial }[] = [];
  private readonly replaced: { mesh: THREE.Mesh; visible: boolean }[] = [];

  constructor(root: THREE.Group, scene: THREE.Scene) {
    root.updateMatrixWorld(true);
    // Order even streams first so reducing drawRange to 6 streams keeps an even 360-degree pattern.
    const streamOrder = [0, 2, 4, 6, 8, 10, 1, 3, 5, 7, 9, 11];
    const dirs = new Float32Array(STREAMS * DROPS * 2);
    const params = new Float32Array(STREAMS * DROPS * 4);
    const dummyPos = new Float32Array(STREAMS * DROPS * 3);
    for (let s = 0; s < STREAMS; s++) {
      const stream = streamOrder[s];
      const angle = (stream / STREAMS) * Math.PI * 2;
      const dx = Math.cos(angle);
      const dz = Math.sin(angle);
      const reach = 0.83 + 0.15 * Math.sin(stream * 2.4);
      const rate = 0.73 + 0.05 * (stream % 3);
      for (let drop = 0; drop < DROPS; drop++) {
        const idx = s * DROPS + drop;
        dirs[idx * 2] = dx * reach;
        dirs[idx * 2 + 1] = dz * reach;
        params[idx * 4] = rate;
        params[idx * 4 + 1] = drop / DROPS + stream * 0.137;
        params[idx * 4 + 2] = 0.50 + 0.42 * Math.sin((drop + 1) * 2.9) ** 2;
        params[idx * 4 + 3] = 0;
      }
    }
    const baseDirAttr = new THREE.BufferAttribute(dirs, 2);
    const baseParamAttr = new THREE.BufferAttribute(params, 4);
    const basePosAttr = new THREE.BufferAttribute(dummyPos, 3);

    root.traverseVisible(obj => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (![obj.material].flat().some(mat => /^(?:manor-foun_mov|port_sta-orig_blinn1)$/i.test(mat.name))) return;
      const bounds = new THREE.Box3().setFromObject(obj, true);
      const size = bounds.getSize(new THREE.Vector3());
      if (size.y < 2 || Math.min(size.x, size.z) < 3) return;
      const radius = Math.min(size.x, size.z) * 0.39;
      const height = size.y;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', basePosAttr);
      geometry.setAttribute('aDir', baseDirAttr);
      geometry.setAttribute('aParams', baseParamAttr);
      geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, height * 0.45, 0), Math.hypot(radius, height));
      const material = new THREE.ShaderMaterial({
        uniforms: {
          uClock: { value: 0 },
          uRadius: { value: radius },
          uHeight: { value: height },
        },
        vertexShader: `
          attribute vec2 aDir;
          attribute vec4 aParams;
          uniform float uClock;
          uniform float uRadius;
          uniform float uHeight;
          varying float vBrightness;
          void main() {
            float t = fract(uClock * aParams.x + aParams.y);
            float dist = uRadius * (0.10 + 0.90 * t);
            float y = uHeight * (0.60 * (1.0 - t) + 1.52 * t * (1.0 - t));
            vec3 localPos = vec3(aDir.x * dist, y, aDir.y * dist);
            vec4 view = modelViewMatrix * vec4(localPos, 1.0);
            vBrightness = min(1.0, (1.0 - t) * 9.0) * aParams.z;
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
      const fountain = new THREE.Points(geometry, material);
      bounds.getCenter(fountain.position);
      fountain.position.y = bounds.min.y + 0.18 * height;
      this.fountains.push({ points: fountain, material });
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
    const drawCount = (reduced ? STREAMS / 2 : STREAMS) * DROPS;
    for (let i = 0; i < this.fountains.length; i++) {
      const { points, material } = this.fountains[i];
      points.visible = points.position.distanceToSquared(observer) < 145 ** 2;
      if (!points.visible) continue;
      material.uniforms.uClock.value = clock;
      points.geometry.setDrawRange(0, drawCount);
    }
  }

  dispose(): void {
    for (const { points, material } of this.fountains) {
      points.removeFromParent();
      points.geometry.dispose();
      material.dispose();
    }
    this.fountains.length = 0;
    for (const { mesh, visible } of this.replaced) mesh.visible = visible;
  }
}
/*! nk-origin:NyxKy */
