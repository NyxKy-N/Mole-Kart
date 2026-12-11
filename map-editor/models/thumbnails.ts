// @origin NyxKy
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { cacheTrackMeshSources, makePlacementModel } from '../../src/assets/TrackPlacementModels';

const SIZE = 256;
const CACHE = 'kart-model-thumbnails-v2';
const background = '#213645';
const view = new THREE.Vector3(-0.88, 0.62, 1.24).normalize();

export class ModelThumbnails {
  private readonly models = new GLTFLoader();
  private readonly loadModel = cacheTrackMeshSources(
    path => this.models.loadAsync(new URL(path, this.assetBase).href),
    gltf => this.disposeModels([gltf.scene]),
  );
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera();
  private readonly urls = new Map<string, string>();
  private readonly output = document.createElement('canvas');
  private readonly pixels: CanvasRenderingContext2D;
  private readonly cache = 'caches' in globalThis ? caches.open(CACHE).catch(() => undefined) : Promise.resolve(undefined);
  private renderer?: THREE.WebGLRenderer;

  constructor(private readonly assetBase: URL) {
    this.output.width = this.output.height = SIZE;
    this.pixels = this.output.getContext('2d', { willReadFrequently: true })!;
    this.scene.add(new THREE.HemisphereLight(0xdcecff, 0x726050, 2));
    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(-80, 120, 45);
    this.scene.add(key);
  }

  async get(asset: string) {
    const existing = this.urls.get(asset);
    if (existing) {
      this.urls.delete(asset);
      this.urls.set(asset, existing);
      return existing;
    }
    const url = new URL(`assets/models/${asset}.glb`, this.assetBase);
    const key = new URL(url);
    key.searchParams.set('thumbnail', CACHE);
    const cache = await this.cache;
    const cached = await cache?.match(key.href).catch(() => undefined);
    const blob = cached ? await cached.blob() : await this.render(asset);
    if (!cached) {
      await cache?.put(key.href, new Response(blob, { headers: { 'Content-Type': blob.type } })).catch(() => undefined);
    }
    const objectUrl = URL.createObjectURL(blob);
    this.urls.set(asset, objectUrl);
    if (this.urls.size > 160) {
      const [oldAsset, oldUrl] = this.urls.entries().next().value!;
      this.urls.delete(oldAsset);
      URL.revokeObjectURL(oldUrl);
    }
    return objectUrl;
  }

  private async render(asset: string): Promise<Blob> {
    if (!this.renderer) {
      this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
      this.renderer.setSize(SIZE, SIZE, false);
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.setClearColor(0, 0);
    }
    const renderer = this.renderer;
    const sources: THREE.Object3D[] = [];
    let preview: THREE.Group | undefined;
    try {
      const model = await makePlacementModel(asset, async path => {
        const gltf = await this.loadModel(path);
        if (!path.startsWith('assets/tracks/')) sources.push(gltf.scene);
        return gltf;
      });
      preview = model;
      this.scene.add(model);
      if (!asset.startsWith('track-meshes/')) sources.push(model);
      const bounds = new THREE.Box3().setFromObject(model, true);
      if (bounds.isEmpty() || renderer.getContext().isContextLost()) throw new Error('Model preview unavailable');

      const center = bounds.getCenter(new THREE.Vector3());
      const extent = Math.max(bounds.getSize(new THREE.Vector3()).length(), 0.01);
      this.camera.position.copy(center).addScaledVector(view, extent * 2.5);
      this.camera.lookAt(center);
      this.camera.updateMatrixWorld(true);
      const corner = new THREE.Vector3();
      let frame = 0;
      for (const x of [bounds.min.x, bounds.max.x]) {
        for (const y of [bounds.min.y, bounds.max.y]) {
          for (const z of [bounds.min.z, bounds.max.z]) {
            corner.set(x, y, z).applyMatrix4(this.camera.matrixWorldInverse);
            frame = Math.max(frame, Math.abs(corner.x), Math.abs(corner.y));
          }
        }
      }
      const half = Math.max(frame * 1.16, 0.01);
      this.camera.left = this.camera.bottom = -half;
      this.camera.right = this.camera.top = half;
      this.camera.near = extent * 0.1;
      this.camera.far = extent * 6;
      this.camera.updateProjectionMatrix();
      renderer.render(this.scene, this.camera);
      this.fitVisiblePixels(renderer.domElement, half);
      renderer.render(this.scene, this.camera);
      this.pixels.fillStyle = background;
      this.pixels.fillRect(0, 0, SIZE, SIZE);
      this.pixels.drawImage(renderer.domElement, 0, 0);
      return await new Promise((resolve, reject) => this.output.toBlob(blob => {
        if (blob?.size) resolve(blob);
        else reject(new Error('Could not encode model preview'));
      }, 'image/webp', 0.9));
    } finally {
      preview?.removeFromParent();
      this.disposeModels(sources);
    }
  }

  private disposeModels(sources: THREE.Object3D[]) {
    const materials = new Set<THREE.Material>(), geometries = new Set<THREE.BufferGeometry>();
    const textures = new Set<THREE.Texture>();
    const skeletons = new Set<THREE.Skeleton>();
    for (const root of sources) {
      root.traverse(object => {
        if (!(object instanceof THREE.Mesh)) return;
        geometries.add(object.geometry);
        for (const material of [object.material].flat()) materials.add(material);
        if (object instanceof THREE.SkinnedMesh) skeletons.add(object.skeleton);
      });
    }
    for (const material of materials) {
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
      material.dispose();
    }
    for (const texture of textures) texture.dispose();
    for (const geometry of geometries) geometry.dispose();
    for (const skeleton of skeletons) skeleton.dispose();
  }

  private fitVisiblePixels(image: HTMLCanvasElement, half: number) {
    // Visible pixels exclude hidden geometry and unused space in skeletal bind-pose bounds.
    this.pixels.clearRect(0, 0, SIZE, SIZE);
    this.pixels.drawImage(image, 0, 0);
    const data = this.pixels.getImageData(0, 0, SIZE, SIZE).data;
    let minX = SIZE, minY = SIZE, maxX = -1, maxY = -1;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        if (data[(y * SIZE + x) * 4 + 3] < 12) continue;
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
    if (maxX < minX || maxY < minY) throw new Error('Model has no visible pixels');
    const worldPerPixel = 2 * half / SIZE;
    const x = (minX + maxX + 1 - SIZE) * worldPerPixel / 2;
    const y = (SIZE - minY - maxY - 1) * worldPerPixel / 2;
    const frame = Math.max(maxX - minX + 1, maxY - minY + 1) * worldPerPixel * 0.59;
    this.camera.left = x - frame;
    this.camera.right = x + frame;
    this.camera.bottom = y - frame;
    this.camera.top = y + frame;
    this.camera.updateProjectionMatrix();
  }
}
/*! @preserve provenance:NyxKy */
