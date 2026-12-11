// @origin NyxKy
import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import type { KartEntity } from './KartPhysics';
import { DriverAnimator } from './DriverAnimator';
import type { RaceGraph } from './RaceGraph';
import type { TrackCollision } from './TrackCollision';

const PODIUM_BASE_RADIUS = 6.2;
const PODIUM_ROAD_CLEARANCE = 0.18;

export interface PodiumStageContext {
  scene: THREE.Scene;
  graph?: RaceGraph | null;
  collision?: TrackCollision | null;
  useUltraShadows?: boolean;
  onDispose?: () => void;
}

export class RacePodium {
  private readonly hostScene: THREE.Scene;
  private readonly inWorld: boolean;
  private readonly onDispose?: () => void;
  private readonly useUltraShadows: boolean;
  private readonly root = new THREE.Group();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly podiumGeo = new THREE.BoxGeometry(3.0, 1, 3.2);
  private readonly plinthGeo = new THREE.BoxGeometry(3.36, 0.36, 3.56);
  private readonly capGeo = new THREE.BoxGeometry(3.16, 0.14, 3.36);
  private readonly plateGeo = new THREE.PlaneGeometry(1.08, 0.78);
  private readonly baseGeo = new THREE.CylinderGeometry(PODIUM_BASE_RADIUS, 6.6, 0.56, 48);
  private readonly ringGeo = new THREE.RingGeometry(4.55, 4.85, 48).rotateX(-Math.PI / 2);
  private readonly materials: THREE.Material[] = [];
  private readonly entries: { kart: THREE.Object3D; height: number; driver?: DriverAnimator }[] = [];
  private readonly pendingEntries: { winner: KartEntity; height: number; x: number; index: number }[] = [];
  private readonly localCamPos = new THREE.Vector3();
  private readonly localLookPos = new THREE.Vector3();
  private readonly worldCamPos = new THREE.Vector3();
  private readonly worldLookPos = new THREE.Vector3();
  private elapsed = 0;
  private lastAspect = 0;
  private lastShiftX = NaN;
  private lastShiftY = NaN;
  private lastOffsetW = 0;
  private lastOffsetH = 0;
  private maxCameraDistance = 18;
  private cachedLeft = 0;
  private cachedTop = 0;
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
    this.cachedTop = rect.top;
    this.cachedBottom = rect.bottom;
    this.cachedW = rect.width;
    this.cachedH = rect.height;
    if (typeof window !== 'undefined') {
      this.cachedWinW = window.innerWidth;
      this.cachedWinH = window.innerHeight;
    }
  }

  private resolveStageTransform(graph?: RaceGraph | null, collision?: TrackCollision | null): void {
    const fallbackOrigin = new THREE.Vector3(0, PODIUM_ROAD_CLEARANCE, 0);
    const fallbackDir = new THREE.Vector3(0, 0, 1);
    if (!graph || graph.lapLength <= 0) {
      this.root.position.copy(fallbackOrigin);
      this.root.rotation.y = Math.atan2(fallbackDir.x, fallbackDir.z);
      return;
    }

    const candidates = [0, 12, -12, 24, -24, 36];
    const routePt = { pos: new THREE.Vector3(), tangentX: 0, tangentZ: 0 };
    const originCheck = new THREE.Vector3();
    const dirCheck = new THREE.Vector3();
    let bestScore = -Infinity;
    const bestPos = new THREE.Vector3();
    const bestCamDir = new THREE.Vector3(0, 0, 1);
    let bestClearance = 18;

    for (const offsetS of candidates) {
      const s = ((offsetS % graph.lapLength) + graph.lapLength) % graph.lapLength;
      graph.getMainLoopPointAtS(s, routePt);
      let y = routePt.pos.y;
      let flatScore = 1;
      if (collision) {
        const ground = collision.raycastRoadColumn(routePt.pos.x, routePt.pos.z, routePt.pos.y);
        if (ground.hit) {
          y = ground.y;
          flatScore = ground.normal.y >= 0.85 ? 2 : ground.normal.y >= 0.7 ? 0.5 : -2;
        }
      }
      let highestRoadY = y;
      if (collision) {
        for (const radius of [PODIUM_BASE_RADIUS / 2, PODIUM_BASE_RADIUS]) {
          for (let i = 0; i < 8; i++) {
            const angle = i * Math.PI / 4;
            const road = collision.raycastRoadColumn(
              routePt.pos.x + Math.cos(angle) * radius,
              routePt.pos.z + Math.sin(angle) * radius,
              y,
            );
            // Ignore vertically separated decks and steep faces beside the road.
            if (road.hit && road.normal.y >= 0.7 && Math.abs(road.y - y) <= 0.8) {
              highestRoadY = Math.max(highestRoadY, road.y);
            }
          }
        }
      }
      const stageY = highestRoadY + PODIUM_ROAD_CLEARANCE;
      // Prefer placing the camera behind the start line (-tangent) so the podium faces down the track ahead.
      for (const sign of [-1, 1] as const) {
        dirCheck.set(routePt.tangentX * sign, 0, routePt.tangentZ * sign).normalize();
        originCheck.set(routePt.pos.x, stageY + 3.4, routePt.pos.z);
        const clearance = collision ? collision.raycastCameraObstacles(originCheck, dirCheck, 18) : 18;
        const forwardBias = sign === -1 ? 1.5 : 0;
        const startBias = offsetS === 0 ? 1.2 : 0;
        const score = Math.min(clearance, 16) + flatScore * 3 + forwardBias + startBias;
        if (score > bestScore) {
          bestScore = score;
          bestPos.set(routePt.pos.x, stageY, routePt.pos.z);
          bestCamDir.copy(dirCheck);
          bestClearance = clearance;
        }
        if (offsetS === 0 && sign === -1 && flatScore >= 2 && clearance >= 15) {
          this.root.position.copy(bestPos);
          this.root.rotation.y = Math.atan2(bestCamDir.x, bestCamDir.z);
          this.maxCameraDistance = Math.max(8, bestClearance - 1.5);
          return;
        }
      }
    }

    this.root.position.copy(bestPos);
    this.root.rotation.y = Math.atan2(bestCamDir.x, bestCamDir.z);
    this.maxCameraDistance = Math.max(8, bestClearance - 1.5);
  }

  constructor(private readonly viewport: HTMLElement, winners: KartEntity[], stage?: PodiumStageContext) {
    this.inWorld = !!stage?.scene;
    this.hostScene = stage?.scene ?? new THREE.Scene();
    this.onDispose = stage?.onDispose;
    this.useUltraShadows = !!stage?.useUltraShadows;
    this.camera = new THREE.PerspectiveCamera(this.inWorld ? 42 : 40, 1, this.inWorld ? 0.25 : 0.1, this.inWorld ? 480 : 120);

    if (this.inWorld) {
      this.resolveStageTransform(stage?.graph, stage?.collision);
      this.root.name = 'race-podium-stage';
      this.hostScene.add(this.root);
    } else {
      this.hostScene.background = new THREE.Color(0x132242);
      this.hostScene.fog = new THREE.Fog(0x132242, 18, 40);
      this.hostScene.add(new THREE.HemisphereLight(0xfff1dc, 0x7088be, 2.5));
      const key = new THREE.DirectionalLight(0xffe6b5, 2.2);
      key.position.set(-5, 11, 8);
      this.hostScene.add(key);
      this.hostScene.add(this.root);
    }

    const ground = new THREE.Mesh(this.baseGeo, this.material(0x21344f));
    ground.position.y = -0.24;
    ground.receiveShadow = this.useUltraShadows;
    this.root.add(ground);

    const ring = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({
      color: 0xdcb559,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    }));
    ring.position.y = 0.045;
    this.materials.push(ring.material as THREE.Material);
    this.root.add(ring);

    const standColors = [0xd8ad48, 0x99abc7, 0xbe7f58];
    const capColors = [0xf5d278, 0xc9d7ea, 0xe0a27b];
    const heights = [2.15, 1.48, 0.95];

    winners.forEach((winner, rank) => {
      const height = heights[rank] ?? 0.95;
      const x = winners.length === 1 ? 0 : [0, -3.25, 3.25][rank];

      const plinth = new THREE.Mesh(this.plinthGeo, this.material(0x16243a));
      plinth.position.set(x, 0.06, 0);
      plinth.castShadow = this.useUltraShadows;
      plinth.receiveShadow = this.useUltraShadows;
      this.root.add(plinth);

      const stand = new THREE.Mesh(this.podiumGeo, this.material(standColors[rank] ?? 0xbe7f58));
      stand.position.set(x, height / 2, 0);
      stand.scale.y = height;
      stand.castShadow = this.useUltraShadows;
      stand.receiveShadow = this.useUltraShadows;
      this.root.add(stand);

      const cap = new THREE.Mesh(this.capGeo, this.material(capColors[rank] ?? 0xe0a27b));
      cap.position.set(x, height + 0.05, 0);
      cap.castShadow = this.useUltraShadows;
      cap.receiveShadow = this.useUltraShadows;
      this.root.add(cap);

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
      plate.position.set(x, height * 0.54, 1.63);
      this.root.add(plate);

      if (rank === 0) {
        this.cloneWinner(winner, x, height);
      } else {
        this.pendingEntries.push({ winner, x, height, index: rank });
      }
    });
    this.root.updateMatrixWorld(true);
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
    if (this.useUltraShadows) {
      kart.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          m.castShadow = !mats.some(mat => mat.transparent);
          m.receiveShadow = true;
        }
      });
    }
    this.root.add(kart);
    const model = kart.getObjectByName('kart-driver')?.children[0];
    const driver = model && new DriverAnimator(model, winner.visual.driverAnimator.clips);
    this.entries.push({ kart, height: height + 0.12, driver });
  }

  public getCamera(): THREE.PerspectiveCamera {
    return this.camera;
  }

  public getWorldCenter(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.root.position);
  }

  public update(dt: number): boolean {
    if (this.cachedW < 1 || this.cachedH < 1 || this.cachedWinW < 1 || this.cachedWinH < 1) {
      this.syncViewportSize();
    }
    if (this.cachedW < 1 || this.cachedH < 1) return false;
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
    const rectW = this.cachedW;
    const rectH = this.cachedH;
    const single = this.entries.length === 1;

    if (this.inWorld) {
      const aspect = width / height;
      const targetCx = this.cachedLeft + rectW * 0.5;
      const targetCy = this.cachedTop + rectH * 0.5;
      const shiftX = width * 0.5 - targetCx;
      const shiftY = height * 0.5 - targetCy;
      if (
        Math.abs(aspect - this.lastAspect) > 1e-4 ||
        Math.abs(shiftX - this.lastShiftX) > 0.5 ||
        Math.abs(shiftY - this.lastShiftY) > 0.5 ||
        width !== this.lastOffsetW ||
        height !== this.lastOffsetH
      ) {
        this.lastAspect = aspect;
        this.lastShiftX = shiftX;
        this.lastShiftY = shiftY;
        this.lastOffsetW = width;
        this.lastOffsetH = height;
        this.camera.aspect = aspect;
        this.camera.setViewOffset(width, height, shiftX, shiftY, width, height);
        this.camera.updateProjectionMatrix();
      }

      const vSpan = 2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));
      const wFrac = Math.max(0.28, rectW / width);
      const hFrac = Math.max(0.24, rectH / height);
      const targetWidthM = single ? 5.6 : 11.2;
      const targetHeightM = single ? 5.2 : 5.4;
      const desiredDistance = Math.max(targetWidthM / (vSpan * aspect * wFrac), targetHeightM / (vSpan * hFrac));
      const distance = Math.min(desiredDistance, this.maxCameraDistance);
      this.localCamPos.set(
        Math.sin(this.elapsed * 0.35) * (single ? 1.4 : 2.1),
        single ? 4.1 : 4.6,
        distance,
      );
      this.localLookPos.set(0, single ? 1.8 : 2.0, 0);
      this.root.updateMatrixWorld(true);
      this.worldCamPos.copy(this.localCamPos);
      this.worldLookPos.copy(this.localLookPos);
      this.root.localToWorld(this.worldCamPos);
      this.root.localToWorld(this.worldLookPos);
      this.camera.position.copy(this.worldCamPos);
      this.camera.lookAt(this.worldLookPos);
    } else {
      const aspect = rectW / rectH;
      if (Math.abs(aspect - this.lastAspect) > 1e-4) {
        this.lastAspect = aspect;
        this.camera.aspect = aspect;
        this.camera.updateProjectionMatrix();
      }
      const distance = single ? (aspect < 1.1 ? 11.8 : 9.4) : (aspect < 1.1 ? 15.8 : 12.2);
      this.camera.position.set(Math.sin(this.elapsed * 0.35) * (single ? 1.8 : 2.8), single ? 4.4 : 4.9, distance);
      this.camera.lookAt(0, single ? 1.75 : 1.9, 0);
    }
    return true;
  }

  render(renderer: THREE.WebGLRenderer, dt: number): void {
    if (!this.update(dt)) return;
    if (this.inWorld) {
      renderer.render(this.hostScene, this.camera);
      return;
    }
    const width = this.cachedWinW || window.innerWidth;
    const height = this.cachedWinH || window.innerHeight;
    renderer.setClearColor(0x101a34);
    renderer.setViewport(0, 0, width, height);
    renderer.clear();
    renderer.setViewport(this.cachedLeft, height - this.cachedBottom, this.cachedW, this.cachedH);
    renderer.setScissor(this.cachedLeft, height - this.cachedBottom, this.cachedW, this.cachedH);
    renderer.setScissorTest(true);
    renderer.render(this.hostScene, this.camera);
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
    this.root.removeFromParent();
    this.root.clear();
    if (!this.inWorld) this.hostScene.clear();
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
    this.onDispose?.();
  }

  private material(color: number): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.3 });
    this.materials.push(material);
    return material;
  }
}
/*! @preserve provenance:NyxKy */
