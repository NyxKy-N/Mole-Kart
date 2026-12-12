import * as T from 'three';

// Only the horizon, beacons, cloud belt and moving sails participate. The sea,
// racing scene, HUD and particles never appear in their own reflection pass.
const WATER_LAYER = 26;
export class BayMirror {
  private camera = new T.PerspectiveCamera();
  private capture?: T.WebGLRenderTarget;
  private mirror = new T.Matrix4();
  private view = new T.Matrix4();
  private next = 0;
  private hook: T.Object3D['onBeforeRender'];
  private sea: T.Object3D;
  private masks = new Map<T.Object3D, number>();
  readonly uniforms = {
    harborMap: { value: null as T.Texture | null },
    harborProjection: { value: new T.Matrix4() },
    harborReady: { value: 0 },
  };
  constructor(track: T.Object3D, resolution: () => number) {
    const sea = (this.sea = track.getObjectByName('bay-sea')!);
    this.hook = sea.onBeforeRender;
    this.camera.layers.set(WATER_LAYER);
    this.camera.matrixWorldAutoUpdate = false;
    this.camera.matrixAutoUpdate = false;
    this.include(track.getObjectByName('bay-skydome')!);
    sea.onBeforeRender = (renderer, scene, eye) => {
      if (!(eye instanceof T.PerspectiveCamera) || eye === this.camera || eye.parent instanceof T.CubeCamera)
        return;
      const width = resolution();
      if (width !== this.capture?.width && this.capture) this.release();
      if (!width) return;
      const plane = sea.matrixWorld.elements[13];
      if (eye.matrixWorld.elements[13] <= plane) {
        this.uniforms.harborReady.value = 0;
        return;
      }
      this.view.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse);
      const now = performance.now();
      if (
        this.uniforms.harborReady.value &&
        now < this.next &&
        this.view.equals(this.uniforms.harborProjection.value)
      )
        return;
      this.next = now + 65;
      const target = (this.capture ??= new T.WebGLRenderTarget(width, Math.round(width * 0.625)));
      this.mirror.makeScale(1, -1, 1).setPosition(0, 2 * plane, 0);
      const cam = this.camera;
      cam.matrixWorld.multiplyMatrices(this.mirror, eye.matrixWorld);
      cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
      cam.projectionMatrix.copy(eye.projectionMatrix);
      cam.projectionMatrixInverse.copy(eye.projectionMatrixInverse);
      cam.near = eye.near;
      cam.far = eye.far;
      const prev = renderer.getRenderTarget(),
        shadow = renderer.shadowMap.autoUpdate;
      const face = renderer.getActiveCubeFace(),
        mip = renderer.getActiveMipmapLevel();
      const update = scene.matrixWorldAutoUpdate;
      try {
        scene.matrixWorldAutoUpdate = false;
        renderer.shadowMap.autoUpdate = false;
        renderer.setRenderTarget(target);
        renderer.clear();
        renderer.render(scene, cam);
        this.uniforms.harborMap.value = target.texture;
        this.uniforms.harborProjection.value.copy(this.view);
        this.uniforms.harborReady.value = 1;
      } finally {
        renderer.setRenderTarget(prev, face, mip);
        renderer.shadowMap.autoUpdate = shadow;
        scene.matrixWorldAutoUpdate = update;
      }
    };
  }
  include(root: T.Object3D) {
    root.traverse((o) => {
      this.masks.set(o, o.layers.mask);
      o.layers.enable(WATER_LAYER);
    });
  }
  private release() {
    this.capture?.dispose();
    this.capture = undefined;
    this.uniforms.harborMap.value = null;
    this.uniforms.harborReady.value = 0;
  }
  dispose() {
    this.sea.onBeforeRender = this.hook;
    this.masks.forEach((mask, o) => {
      o.layers.mask = mask;
    });
    this.masks.clear();
    this.release();
  }
}
