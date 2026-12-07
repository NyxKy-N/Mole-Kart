import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import type { KartEntity } from './KartPhysics';
import { DriverAnimator } from './DriverAnimator';

export class RacePodium {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(40, 1, 0.1, 120);
  private readonly podiumGeo = new THREE.BoxGeometry(3.1, 1, 3.3);
  private readonly plinthGeo = new THREE.BoxGeometry(3.45, 0.24, 3.65);
  private readonly capGeo = new THREE.BoxGeometry(3.26, 0.14, 3.46);
  private readonly plateGeo = new THREE.PlaneGeometry(1.08, 0.78);
  private readonly baseGeo = new THREE.CylinderGeometry(8.2, 8.6, 0.45, 48);
  private readonly ringGeo = new THREE.RingGeometry(4.8, 5.1, 48).rotateX(-Math.PI / 2);
  private readonly materials: THREE.Material[] = [];
  private readonly entries: { kart: THREE.Object3D; height: number; driver?: DriverAnimator }[] = [];
  private readonly pendingEntries: { winner: KartEntity; height: number; x: number; index: number }[] = [];
  private elapsed = 0;
  private lastAspect = 0;
  private cachedLeft = 0;
  private cachedBottom = 0;
  private cachedW = 0;
  private cachedH = 0;
  private cachedWinW = 0;
  private cachedWinH = 0;
  private resizeObserver: ResizeObserver | null = null;
  private readonly onWindowResize = (): void => {
    this.syncViewportSize();
  };

  private syncViewportSize(): void {
    const rect = this.viewport.getBoundingClientRect();
    this.cachedLeft = rect.left;
    this.cachedBottom = rect.bottom;
    this.cachedW = rect.width;
    this.cachedH = rect.height;
    if (typeof window !== 'undefined') {
      this.cachedWinW = window.innerWidth;
      this.cachedWinH = window.innerHeight;
    }
  }

  constructor(private readonly viewport: HTMLElement, winners: KartEntity[]) {
    this.scene.background = new THREE.Color(0x132242);
    this.scene.fog = new THREE.Fog(0x132242, 18, 40);
    this.scene.add(new THREE.HemisphereLight(0xfff1dc, 0x7088be, 2.5));
    const key = new THREE.DirectionalLight(0xffe6b5, 2.2);
    key.position.set(-5, 11, 8);
    this.scene.add(key);

    const ground = new THREE.Mesh(this.baseGeo, this.material(0x21344f));
    ground.position.y = -0.24;
    this.scene.add(ground);

    const ring = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({
      color: 0xdcb559,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    }));
    ring.position.y = 0.01;
    this.materials.push(ring.material as THREE.Material);
    this.scene.add(ring);

    const standColors = [0xd8ad48, 0x99abc7, 0xbe7f58];
    const capColors = [0xf5d278, 0xc9d7ea, 0xe0a27b];
    const heights = [2.15, 1.48, 0.95];

    winners.forEach((winner, rank) => {
      const height = heights[rank] ?? 0.95;
      const x = winners.length === 1 ? 0 : [0, -3.55, 3.55][rank];

      const plinth = new THREE.Mesh(this.plinthGeo, this.material(0x16243a));
      plinth.position.set(x, 0.12, 0);
      this.scene.add(plinth);

      const stand = new THREE.Mesh(this.podiumGeo, this.material(standColors[rank] ?? 0xbe7f58));
      stand.position.set(x, height / 2, 0);
      stand.scale.y = height;
      this.scene.add(stand);

      const cap = new THREE.Mesh(this.capGeo, this.material(capColors[rank] ?? 0xe0a27b));
      cap.position.set(x, height + 0.05, 0);
      this.scene.add(cap);

      const canvas = document.createElement('canvas');
      canvas.width = 144;
      canvas.height = 104;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#0e1a2e';
      ctx.beginPath();
      ctx.roundRect(4, 4, 136, 96, 20);
      ctx.fill();
      ctx.lineWidth = 6;
      ctx.strokeStyle = ['#f5d278', '#c9d7ea', '#e0a27b'][rank] ?? '#e0a27b';
      ctx.stroke();
      ctx.font = 'bold 64px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = ['#ffe6a3', '#e8f1ff', '#ffd0ab'][rank] ?? '#ffd0ab';
      ctx.fillText(String(rank + 1), 72, 54);
      const map = new THREE.CanvasTexture(canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      const plaque = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false });
      this.materials.push(plaque);
      const plate = new THREE.Mesh(this.plateGeo, plaque);
      plate.position.set(x, height * 0.54, 1.67);
      this.scene.add(plate);

      if (rank === 0) {
        this.cloneWinner(winner, x, height);
      } else {
        this.pendingEntries.push({ winner, x, height, index: rank });
      }
    });
    this.viewport.classList.remove('hidden');
    this.syncViewportSize();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.syncViewportSize());
      this.resizeObserver.observe(this.viewport);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.onWindowResize);
    }
  }

  private cloneWinner(winner: KartEntity, x: number, height: number): void {
    const kart = clone(winner.visual.root);
    kart.visible = true;
    kart.scale.setScalar(1);
    kart.position.set(x, height + 0.12, -2.4);
    kart.rotation.set(0, 0, 0);
    this.scene.add(kart);
    const model = kart.getObjectByName('kart-driver')?.children[0];
    const driver = model && new DriverAnimator(model, winner.visual.driverAnimator.clips);
    this.entries.push({ kart, height: height + 0.12, driver });
  }

  render(renderer: THREE.WebGLRenderer, dt: number): void {
    if (this.cachedW < 1 || this.cachedH < 1 || this.cachedWinW < 1 || this.cachedWinH < 1) {
      this.syncViewportSize();
    }
    if (this.cachedW < 1 || this.cachedH < 1) return;
    const rectLeft = this.cachedLeft;
    const rectBottom = this.cachedBottom;
    const rectW = this.cachedW;
    const rectH = this.cachedH;
    if (this.pendingEntries.length > 0) {
      const next = this.pendingEntries.shift()!;
      this.cloneWinner(next.winner, next.x, next.height);
    }
    this.elapsed += dt;
    for (let i = 0; i < this.entries.length; i++) {
      const { kart, height, driver } = this.entries[i];
      const p = THREE.MathUtils.clamp((this.elapsed - i * 0.16) / 1.1, 0, 1);
      const ease = 1 - (1 - p) ** 3;
      kart.position.z = -2.4 * (1 - ease);
      const jump = p < 1 ? Math.sin(p * Math.PI) * 0.65 : Math.max(0, Math.sin((this.elapsed - 1.1) * 3.8)) * 0.11;
      kart.position.y = height + jump;
      kart.rotation.y = Math.sin(this.elapsed * 0.8 + i) * 0.12;
      driver?.updateDriving(dt, {
        speed: p < 1 ? 8 : 0, steer: 0, drift: 0, boosting: false, hit: false,
        grounded: true, finished: p === 1, rank: i + 1,
      });
    }
    const width = this.cachedWinW || window.innerWidth;
    const height = this.cachedWinH || window.innerHeight;
    const aspect = rectW / rectH;
    if (Math.abs(aspect - this.lastAspect) > 1e-4) {
      this.lastAspect = aspect;
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
    const single = this.entries.length === 1;
    const distance = single ? (aspect < 1.1 ? 11.8 : 9.4) : (aspect < 1.1 ? 15.8 : 12.2);
    this.camera.position.set(Math.sin(this.elapsed * 0.35) * (single ? 1.8 : 2.8), single ? 4.4 : 4.9, distance);
    this.camera.lookAt(0, single ? 1.75 : 1.9, 0);
    renderer.setClearColor(0x101a34);
    renderer.setViewport(0, 0, width, height);
    renderer.clear();
    renderer.setViewport(rectLeft, height - rectBottom, rectW, rectH);
    renderer.setScissor(rectLeft, height - rectBottom, rectW, rectH);
    renderer.setScissorTest(true);
    renderer.render(this.scene, this.camera);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, width, height);
  }

  dispose(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.onWindowResize);
    }
    this.pendingEntries.length = 0;
    this.viewport.classList.add('hidden');
    for (const { kart, driver } of this.entries) {
      driver?.dispose();
      kart.traverse((obj) => {
        if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
          (obj as THREE.SkinnedMesh).skeleton?.dispose();
        }
      });
    }
    this.entries.length = 0;
    this.scene.clear();
    this.podiumGeo.dispose();
    this.plinthGeo.dispose();
    this.capGeo.dispose();
    this.plateGeo.dispose();
    this.baseGeo.dispose();
    this.ringGeo.dispose();
    for (const material of this.materials) {
      if (material instanceof THREE.MeshBasicMaterial) material.map?.dispose();
      material.dispose();
    }
    this.materials.length = 0;
  }

  private material(color: number): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.3 });
    this.materials.push(material);
    return material;
  }
}
