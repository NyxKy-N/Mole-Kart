import './editor.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { AssetLoader, type LoadedTrack } from '../src/assets/AssetLoader';
import {
  aimTrackRamp, buildTrackPlacement, createPlacementGroundSampler, createPlacementMaterials,
  parseTrackPlacementLayout, PLACEMENT_LIMITS, type PlacedTrackPart, type TrackPlacementLayout,
} from '../src/assets/TrackPlacementLayout';
import { ITEM_BOX_MODEL, PLACEMENT_MODEL_GROUPS, PLACEMENT_MODEL_LABELS } from '../src/assets/TrackPlacementModels';
import { RaceGraph } from '../src/game/RaceGraph';

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => byId<HTMLButtonElement>(id);
const viewport = byId('viewport');
const trackSelect = byId<HTMLSelectElement>('track');
const modeSelect = byId<HTMLSelectElement>('mode');
const modelSelect = byId<HTMLSelectElement>('model');
const scaleInput = byId<HTMLInputElement>('scale');
const reverse = byId<HTMLInputElement>('reverse');
const mirror = byId<HTMLInputElement>('mirror');
const partsSelect = byId<HTMLSelectElement>('parts');
const fileInput = byId<HTMLInputElement>('file');
const yawSlider = byId<HTMLInputElement>('yaw-slider');
const status = byId('status');
const toolButtons = [...document.querySelectorAll<HTMLButtonElement>('button[data-tool]')];
const fields = [...document.querySelectorAll<HTMLInputElement>('input[data-part]')];
type Tool = 'select' | 'landing' | PlacedTrackPart['kind'];
type Field = 'yaw' | keyof typeof PLACEMENT_LIMITS;

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
renderer.domElement.tabIndex = 0;
renderer.domElement.setAttribute('aria-label', '赛道 3D 视口');
viewport.append(renderer.domElement);
const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xdcecff, 0x726050, 2));
const sunlight = new THREE.DirectionalLight(0xffffff, 1.5);
sunlight.position.set(-80, 120, 45);
scene.add(sunlight);
const camera = new THREE.PerspectiveCamera(54, 1, 0.12, 10000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxDistance = 6500;
controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
controls.touches = { ONE: null, TWO: THREE.TOUCH.DOLLY_ROTATE };
const previews = new THREE.Group();
scene.add(previews);
const boxes = new THREE.Group();
scene.add(boxes);
const mats = createPlacementMaterials();
const loader = new AssetLoader(new URL('../', document.baseURI));
loader.setMaxAnisotropy(renderer.capabilities.getMaxAnisotropy());
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const unavailable = new Map<string, string>();
const modelTemplates = new Map<string, THREE.Group | 'loading' | 'failed'>();
const movement = new Set<string>();
const cameraStep = new THREE.Vector3(), cameraForward = new THREE.Vector3(), cameraRight = new THREE.Vector3();
const movementCodes = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']);
const isInput = (target: EventTarget | null) => target instanceof HTMLElement &&
  Boolean(target.closest('input, select, textarea, [contenteditable]'));
let track: LoadedTrack | undefined;
let ground: ReturnType<typeof createPlacementGroundSampler> | undefined;
let graph: RaceGraph | undefined;
let layout: TrackPlacementLayout | undefined;
let selectedId: string | undefined;
let activeTool: Tool = 'select';
let loadId = 0;
let press: {
  x: number; y: number; pointer: number;
  drag?: { part: PlacedTrackPart; object: THREE.Object3D; offset: THREE.Vector3; anchor?: PlacedTrackPart['anchor'] };
} | undefined;
let wireframe: THREE.Group | undefined;
const wireMaterial = new THREE.LineBasicMaterial({ color: 0x78dfd7, transparent: true, opacity: 0.24, depthWrite: false });
const markerMaterial = new THREE.LineDashedMaterial({ color: 0x8fffc8, dashSize: 1.8, gapSize: 0.9, depthTest: false });

new ResizeObserver(() => {
  const { clientWidth: width, clientHeight: height } = viewport;
  if (!width || !height) return;
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}).observe(viewport);
let frameTime = 0;
renderer.setAnimationLoop(time => {
  const delta = Math.min(0.05, (time - frameTime) / 1000);
  frameTime = time;
  if (movement.size) {
    camera.getWorldDirection(cameraForward);
    cameraForward.y = 0;
    cameraForward.normalize();
    cameraRight.set(-cameraForward.z, 0, cameraForward.x);
    cameraStep.copy(cameraForward).multiplyScalar(Number(movement.has('KeyW')) - Number(movement.has('KeyS')))
      .addScaledVector(cameraRight, Number(movement.has('KeyD')) - Number(movement.has('KeyA')));
    const speed = THREE.MathUtils.clamp(camera.position.distanceTo(controls.target) * 0.9, 10, 200);
    cameraStep.normalize().multiplyScalar(delta * speed);
    controls.target.add(cameraStep);
    camera.position.add(cameraStep);
  }
  controls.update();
  renderer.render(scene, camera);
});
window.addEventListener('keydown', event => {
  if (event.code === 'Escape' && activeTool !== 'select') {
    setTool('select');
    refresh();
  }
  if (!movementCodes.has(event.code) || event.ctrlKey || event.altKey || event.metaKey || isInput(event.target)) return;
  event.preventDefault();
  movement.add(event.code);
});
window.addEventListener('keyup', event => movement.delete(event.code));
window.addEventListener('blur', () => movement.clear());
document.addEventListener('focusin', event => { if (isInput(event.target)) movement.clear(); });

function message(text: string, error = false) {
  status.textContent = text;
  status.dataset.error = String(error);
}

function setTool(tool: Tool) {
  activeTool = tool;
  for (const control of toolButtons) control.setAttribute('aria-pressed', String(control.dataset.tool === tool));
  button('landing').setAttribute('aria-pressed', String(tool === 'landing'));
  renderer.domElement.style.cursor = tool === 'select' ? 'grab' : 'crosshair';
}

function setCamera(target: THREE.Vector3, offset: THREE.Vector3) {
  controls.target.copy(target);
  camera.position.copy(target).add(offset);
  controls.update();
}

function startView() {
  const start = track?.meta.startGrid[0];
  if (!start) return;
  const origin = new THREE.Vector3(...start.pos);
  const forward = new THREE.Vector3(start.forward[0], 0, start.forward[2]).normalize();
  const target = origin.clone().addScaledVector(forward, 14);
  target.y = ground?.height(target.x, target.z, origin.y, 14) ?? origin.y;
  setCamera(target, forward.clone().multiplyScalar(-28).add(new THREE.Vector3(0, 22, 0)));
}

function clearGeometry(group: THREE.Group) {
  group.traverse(object => {
    if ((object instanceof THREE.Mesh || object instanceof THREE.Line) && !object.userData.sharedPlacementGeometry) object.geometry.dispose();
    if (object instanceof THREE.BoxHelper) object.material.dispose();
  });
  group.clear();
}

function makeWireframe() {
  if (!track) return;
  wireframe = new THREE.Group();
  track.collisionScene.traverse(object => {
    if (!(object instanceof THREE.Mesh) || !/^(?:offroad|road)__/.test(object.name)) return;
    const geometry = new THREE.WireframeGeometry(object.geometry).applyMatrix4(object.matrixWorld);
    wireframe!.add(new THREE.LineSegments(geometry, wireMaterial));
  });
  scene.add(wireframe);
}

const draftKey = (draft: TrackPlacementLayout) =>
  `kart-map-editor:${draft.trackId}:${Number(draft.reversed)}:${Number(draft.mirrored)}${draft.mode === 'items' ? ':items' : ''}`;
const selectedPart = () => layout?.parts.find(part => part.id === selectedId);
const kindName = (part: PlacedTrackPart) => part.kind === 'model' ?
  PLACEMENT_MODEL_LABELS.get(part.asset!) ?? '模型' : { ramp: '跳台', boost: '加速带', item: '道具箱' }[part.kind];

for (const group of PLACEMENT_MODEL_GROUPS) {
  const options = document.createElement('optgroup');
  options.label = group.label ?? group.category;
  options.append(...group.models.map(model => new Option(model.label, model.path)));
  modelSelect.append(options);
}

function modelPreview(part: PlacedTrackPart) {
  if (!ground) return;
  const [x, hint, z] = part.anchor;
  const item = part.kind === 'item';
  const y = ground.height(x, z, hint, 2, item);
  if (y === undefined) {
    unavailable.set(part.id, item ? '道具箱必须放在可行驶的路面。' : '模型底下找不到地面。');
    return;
  }
  const asset = item ? ITEM_BOX_MODEL : part.asset!;
  const template = modelTemplates.get(asset);
  if (!template) {
    modelTemplates.set(asset, 'loading');
    void loader.loadPlacementModel(asset).then(model => {
      modelTemplates.set(asset, model);
      if (!press?.drag) refresh();
    }).catch(() => {
      modelTemplates.set(asset, 'failed');
      if (!press?.drag) refresh();
    });
  }
  const group = new THREE.Group();
  group.position.set(x, y + (item ? 0.45 : 0), z);
  group.rotation.y = THREE.MathUtils.degToRad(part.yaw);
  group.scale.setScalar(part.scale ?? 1);
  if (template instanceof THREE.Group) {
    const model = clone(template);
    model.traverse(object => { object.userData.sharedPlacementGeometry = true; });
    group.add(model);
  } else {
    if (template === 'failed') unavailable.set(part.id, '模型加载失败，请刷新页面重试。');
    group.add(new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, 1.5).translate(0, 0.75, 0), mats.side));
  }
  group.userData.pickBounds = new THREE.Box3().setFromObject(group, true);
  return group;
}

function restoreDraft(variant: TrackPlacementLayout): TrackPlacementLayout {
  try {
    const saved = localStorage.getItem(draftKey(variant));
    if (!saved) return variant;
    const previous = parseTrackPlacementLayout(JSON.parse(saved));
    if (draftKey(previous) === draftKey(variant)) return previous;
  } catch { /* A damaged local draft can be replaced through import. */ }
  return variant;
}

function refresh(save = false) {
  boxes.visible = true;
  clearGeometry(previews);
  clearGeometry(boxes);
  unavailable.clear();
  const list = layout?.parts ?? [];
  let flightSummary: string | undefined;
  if (ground) {
    for (const part of list) {
      if (part.kind === 'model' || part.kind === 'item') {
        const group = modelPreview(part);
        if (!group) continue;
        group.userData.partId = part.id;
        previews.add(group);
        if (part.id === selectedId) boxes.add(new THREE.BoxHelper(group, 0xaafee6));
        continue;
      }
      const placed = buildTrackPlacement(part, ground, mats);
      if (!placed) {
        unavailable.set(part.id, '摆件底下找不到连续路面，请移动摆件或缩小尺寸。');
        continue;
      }
      if (part.kind === 'ramp' && (part.landing || part.distance > 0) && !placed.landing) {
        unavailable.set(part.id, '当前跳台无法到达落点。请调整位置、长度或重新选择落点。');
      }
      placed.group.userData.partId = part.id;
      previews.add(placed.group);
      if (part.id !== selectedId) continue;
      boxes.add(new THREE.BoxHelper(placed.group, 0xaafee6));
      if (placed.landing) {
        const end = placed.landing.clone();
        const start = new THREE.Vector3(...placed.trigger.pos);
        const arc = placed.trigger.flightArc ?? part.arc;
        const points = Array.from({ length: 25 }, (_, index) => {
          const t = index / 24;
          const point = start.clone().lerp(end, t);
          point.y += 4 * arc * t * (1 - t);
          return point;
        });
        const path = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), markerMaterial);
        path.computeLineDistances();
        boxes.add(path);
        if (part.landing) {
          const speed = placed.trigger.hSpeed! * 3.6;
          const peakT = THREE.MathUtils.clamp(0.5 + (end.y - start.y) / (8 * arc), 0, 1);
          const peak = (end.y - start.y) * peakT + 4 * arc * peakT * (1 - peakT);
          const travel = Math.hypot(end.x - start.x, end.z - start.z);
          flightSummary = `距坡顶 ${travel.toFixed(1)} 米 · 起跳 ${speed.toFixed(0)} km/h · 最高点高出坡顶 ${peak.toFixed(1)} 米`;
          const targetMark = new THREE.LineLoop(
            new THREE.BufferGeometry().setFromPoints(Array.from({ length: 24 }, (_, i) => {
              const angle = i * Math.PI / 12;
              return new THREE.Vector3(end.x + Math.cos(angle), end.y + 0.1, end.z + Math.sin(angle));
            })), markerMaterial,
          );
          targetMark.computeLineDistances();
          boxes.add(targetMark);
        }
      }
    }
  }
  partsSelect.replaceChildren(...list.map((part, index) =>
    new Option(`${index + 1} · ${kindName(part)}${unavailable.has(part.id) ? ' · 待调整' : ''}`, part.id)));
  partsSelect.value = selectedId ?? '';
  byId('count').textContent = String(list.length);
  const selection = selectedPart();
  byId('properties').hidden = !selection;
  button('focus').disabled = !selection;
  button('export').disabled = !layout || !ground;
  toolButtons.find(control => control.dataset.tool === 'item')!.hidden = layout?.mode !== 'items';
  if (selection) {
    byId('coords').textContent = selection.anchor.map(n => n.toFixed(1)).join(' / ');
    for (const field of fields) {
      const key = field.dataset.part as Field;
      field.value = String(Number(selection[key].toFixed(2)));
      field.disabled = key === 'yaw' && Boolean(selection.landing);
    }
    for (const element of document.querySelectorAll<HTMLElement>('[data-ramp]')) element.hidden = selection.kind !== 'ramp';
    for (const element of document.querySelectorAll<HTMLElement>('[data-manual]')) element.hidden = selection.kind !== 'ramp' || Boolean(selection.landing);
    document.querySelector<HTMLElement>('[data-deck]')!.hidden = selection.kind !== 'ramp' && selection.kind !== 'boost';
    document.querySelector<HTMLElement>('[data-model]')!.hidden = selection.kind !== 'model';
    document.querySelector<HTMLElement>('[data-rotation]')!.hidden = selection.kind === 'item';
    scaleInput.value = String(selection.scale ?? 1);
    button('clear-landing').hidden = !selection.landing;
    yawSlider.value = String(selection.yaw);
    yawSlider.disabled = Boolean(selection.landing);
    const warning = unavailable.get(selection.id);
    const note = byId('landing-note');
    note.hidden = selection.kind !== 'ramp' && !warning;
    note.textContent = warning ?? flightSummary ?? '点击「选择落点」后点路面，可自动计算起跳速度和高度。';
  }
  if (save && layout) {
    try { localStorage.setItem(draftKey(layout), JSON.stringify(layout)); }
    catch { message('浏览器暂时无法自动保存。请导出 JSON 保留草稿。', true); }
  }
}

async function loadVariant(imported?: TrackPlacementLayout) {
  const next = imported ?? restoreDraft({
    version: 1, trackId: trackSelect.value, reversed: reverse.checked, mirrored: mirror.checked,
    mode: modeSelect.value === 'items' ? 'items' : 'course', parts: [],
  });
  const request = ++loadId;
  press = undefined;
  ground = undefined;
  button('export').disabled = true;
  message('正在加载赛道…');
  try {
    const loaded = await loader.loadTrack(next.trackId, progress => {
      if (request === loadId) message(`正在加载赛道 ${Math.round(progress * 100)}%`);
    }, next.mirrored, next.reversed, 'clean');
    if (request !== loadId) return;
    if (track) track.visualScene.removeFromParent();
    if (wireframe) {
      wireframe.removeFromParent();
      clearGeometry(wireframe);
      wireframe = undefined;
    }
    track = loaded;
    layout = next;
    graph = new RaceGraph(track.meta);
    ground = createPlacementGroundSampler(track.collisionScene);
    scene.add(track.visualScene);
    scene.background = track.skyboxTex ?? new THREE.Color(0x243b51);
    if (button('ground-toggle').getAttribute('aria-pressed') === 'true') makeWireframe();
    selectedId = undefined;
    setTool('select');
    message(imported ? '已导入草稿。可继续编辑并导出。' : '选择摆放工具，再点击赛道。');
    refresh(Boolean(imported));
    startView();
  } catch (error) {
    if (request !== loadId) return;
    console.error(error);
    message('赛道加载失败。请重新选择赛道或切换方向重试。', true);
  }
}

function select(id?: string) {
  selectedId = id;
  setTool('select');
  refresh();
}

for (const control of toolButtons) control.addEventListener('click', () => {
  const tool = control.dataset.tool as Tool;
  setTool(tool);
  const hints = { select: '点击选择摆件，按住左键拖到新位置。', ramp: '点击路面放置跳台坡脚。',
    boost: '点击路面放置加速带中心。', landing: '点击可行驶路面设为落点。',
    item: '点击可行驶路面摆放道具箱。', model: '从模型库选择模型，再点击地面摆放。' };
  message(hints[tool]);
});

function updatePointerRay(event: PointerEvent) {
  const rect = renderer.domElement.getBoundingClientRect();
  ndc.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
  camera.updateMatrixWorld();
  ray.setFromCamera(ndc, camera);
}

renderer.domElement.addEventListener('pointerdown', event => {
  if (!event.isPrimary && event.pointerType === 'touch') {
    if (press?.drag) refresh();
    press = undefined;
    return;
  }
  if (event.button !== 0 || !ground) return;
  press = { x: event.clientX, y: event.clientY, pointer: event.pointerId };
  if (activeTool !== 'select') return;
  updatePointerRay(event);
  const hit = ray.intersectObjects(previews.children, true)[0];
  let object: THREE.Object3D | undefined = hit?.object;
  while (object && object.parent !== previews) object = object.parent ?? undefined;
  if (!object) {
    const intersection = new THREE.Vector3();
    let nearest = Infinity;
    for (const group of previews.children) {
      const bounds = group.userData.pickBounds as THREE.Box3 | undefined;
      if (!bounds || !ray.ray.intersectBox(bounds, intersection)) continue;
      const distance = intersection.distanceToSquared(ray.ray.origin);
      if (distance < nearest) {
        nearest = distance;
        object = group;
      }
    }
  }
  const part = layout?.parts.find(candidate => candidate.id === object?.userData.partId);
  if (!part || !object) return;
  const groundPoint = ground.pick(ray);
  const offset = groundPoint ? new THREE.Vector3(...part.anchor).sub(groundPoint).setY(0) : new THREE.Vector3();
  if (offset.length() > 5) offset.set(0, 0, 0);
  press.drag = { part, object, offset };
  renderer.domElement.setPointerCapture(event.pointerId);
});

renderer.domElement.addEventListener('pointermove', event => {
  const drag = press?.drag;
  if (!press || !drag || !ground || press.pointer !== event.pointerId ||
      Math.hypot(event.clientX - press.x, event.clientY - press.y) < 4) return;
  updatePointerRay(event);
  const item = drag.part.kind === 'item';
  const point = ground.pick(ray, item);
  if (!point) return;
  point.add(drag.offset);
  const y = ground.height(point.x, point.z, point.y, 3, item);
  if (y === undefined) return;
  drag.anchor = point.setY(y).toArray();
  // Deck vertices are stored in world coordinates, while models use a positioned group.
  const shift = point.sub(new THREE.Vector3(...drag.part.anchor));
  if (drag.part.kind === 'model' || item) shift.add(new THREE.Vector3(...drag.part.anchor)).y += item ? 0.45 : 0;
  drag.object.position.copy(shift);
  boxes.visible = false;
});

renderer.domElement.addEventListener('pointercancel', () => {
  if (press?.drag) refresh();
  press = undefined;
});
renderer.domElement.addEventListener('pointerup', event => {
  const start = press;
  if (!start || start.pointer !== event.pointerId || event.button !== 0) return;
  press = undefined;
  boxes.visible = true;
  if (!layout || !ground || !graph) return;
  if (start.drag) {
    const { part, anchor } = start.drag;
    selectedId = part.id;
    if (anchor) {
      const moved = { ...part, anchor };
      if (part.landing && !aimTrackRamp(moved, part.landing, ground)) {
        refresh();
        message('移到这里后无法到达原落点，摆件已放回原位。', true);
        return;
      }
      Object.assign(part, moved);
    }
    refresh(Boolean(anchor));
    if (anchor) message('已将摆件拖到新位置。');
    return;
  }
  if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return;
  if (activeTool === 'select') { select(); return; }
  updatePointerRay(event);
  const point = ground.pick(ray, activeTool === 'landing' || activeTool === 'item');
  if (!point) {
    message('这里没有可摆放的路面。可打开地面线框重新选择。', true);
    return;
  }
  const anchor = point.toArray();
  if (activeTool === 'landing') {
    const part = selectedPart();
    if (!part || part.kind !== 'ramp') return;
    if (!aimTrackRamp(part, anchor, ground)) {
      message('无法为这个落点计算跳跃。请选择离坡顶更远或高差更小的路面。', true);
      return;
    }
  } else {
    if (layout.parts.length >= 200) { message('这个赛道版本已达到 200 个摆件。', true); return; }
    const sample = graph.projectPosition(point.x, point.z, point.y);
    const yaw = THREE.MathUtils.euclideanModulo(Math.round(THREE.MathUtils.radToDeg(Math.atan2(sample.tangentX, sample.tangentZ))), 360);
    const kind = activeTool;
    const id = crypto.randomUUID();
    layout.parts.push({ id, kind, anchor, yaw, width: kind === 'ramp' ? 10 : 8, length: kind === 'ramp' ? 8 : 4,
      rise: 1.8, distance: 0, arc: 5, landingOffset: 0, asset: kind === 'model' ? modelSelect.value : undefined });
    selectedId = id;
  }
  setTool('select');
  refresh(true);
  const warning = unavailable.get(selectedId ?? '');
  message(warning ?? (selectedPart()?.landing ? '已计算跳跃，可查看轨迹和起跳速度。' : '已贴合所选路面。'), Boolean(warning));
});

function editField(field: Field, input: HTMLInputElement) {
  const selection = selectedPart();
  if (!selection) return;
  const [min, max] = field === 'yaw' ? [0, 360] : PLACEMENT_LIMITS[field];
  if (Number.isFinite(input.valueAsNumber)) selection[field] = THREE.MathUtils.clamp(input.valueAsNumber, min, max);
  refresh(true);
}

for (const field of fields) field.addEventListener('change', () => editField(field.dataset.part as Field, field));
yawSlider.addEventListener('input', () => editField('yaw', yawSlider));
scaleInput.addEventListener('change', () => {
  const part = selectedPart();
  if (!part || part.kind !== 'model') return;
  if (Number.isFinite(scaleInput.valueAsNumber)) part.scale = THREE.MathUtils.clamp(scaleInput.valueAsNumber, 0.1, 8);
  refresh(true);
});
modelSelect.addEventListener('change', () => { setTool('model'); message('点击地面放置所选模型。'); });
button('landing').addEventListener('click', () => {
  const tool = activeTool === 'landing' ? 'select' : 'landing';
  setTool(tool);
  if (tool === 'landing') message('点击可行驶路面设为落点。');
});
button('clear-landing').addEventListener('click', () => {
  const part = selectedPart();
  if (!part?.landing) return;
  delete part.landing;
  part.distance = 0;
  part.landingOffset = 0;
  setTool('select');
  refresh(true);
});
partsSelect.addEventListener('change', () => select(partsSelect.value));
button('delete').addEventListener('click', () => {
  if (!layout || !selectedId) return;
  layout.parts = layout.parts.filter(part => part.id !== selectedId);
  selectedId = undefined;
  setTool('select');
  refresh(true);
  message('已删除摆件。');
});

for (const field of [trackSelect, mirror, reverse, modeSelect]) field.addEventListener('change', () => void loadVariant());
button('start-view').addEventListener('click', startView);
button('overview').addEventListener('click', () => {
  if (!track) return;
  const route = new THREE.Box3().setFromPoints(track.meta.raceGraph.nodes.map(node => new THREE.Vector3(node.x, node.y ?? 0, node.z)));
  if (route.isEmpty()) return;
  const size = route.getSize(new THREE.Vector3());
  const span = Math.max(size.x / camera.aspect, size.z);
  setCamera(route.getCenter(new THREE.Vector3()), new THREE.Vector3(0, Math.max(50, span * 1.08 + size.y), 0.01));
});
button('focus').addEventListener('click', () => {
  const part = selectedPart();
  if (part) setCamera(new THREE.Vector3(...part.anchor), new THREE.Vector3(14, 15, 17));
});
button('ground-toggle').addEventListener('click', () => {
  const control = button('ground-toggle');
  const show = control.getAttribute('aria-pressed') !== 'true';
  control.setAttribute('aria-pressed', String(show));
  if (!wireframe && show) makeWireframe();
  if (wireframe) wireframe.visible = show;
});
button('import').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (!file) return;
  try {
    if (file.size > 200_000) throw new Error('Layout file exceeds size limit');
    const imported = parseTrackPlacementLayout(JSON.parse(await file.text()));
    if (!loader.config?.tracks.some(entry => entry.id === imported.trackId)) throw new Error('Unknown track');
    trackSelect.value = imported.trackId;
    reverse.checked = imported.reversed;
    mirror.checked = imported.mirrored;
    modeSelect.value = imported.mode ?? 'course';
    await loadVariant(imported);
  } catch {
    message('无法导入。请选择本编辑器导出的赛道布局 JSON。', true);
  }
});
button('export').addEventListener('click', () => {
  if (!layout || !ground) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(layout, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${layout.trackId}-${layout.reversed ? 'reverse' : 'forward'}${layout.mirrored ? '-mirror' : ''}${layout.mode === 'items' ? '-items' : ''}-layout.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  const pending = unavailable.size;
  message(pending ? `已导出草稿，有 ${pending} 个摆件需要调整。` : '已导出布局 JSON。', pending > 0);
});

button('import').disabled = true;
refresh();
loader.init().then(() => {
  const sections = [
    { label: '摩尔卡丁车 1', tracks: loader.config.tracks.filter(entry => !entry.custom && (entry.edition ?? 'mk1') === 'mk1') },
    { label: '摩尔卡丁车 2', tracks: loader.config.tracks.filter(entry => !entry.custom && entry.edition === 'mk2') },
    { label: '自定义地图', tracks: loader.config.tracks.filter(entry => entry.custom) },
  ];
  for (const section of sections) {
    if (!section.tracks.length) continue;
    const group = document.createElement('optgroup');
    group.label = section.label;
    group.append(...section.tracks.map(entry => new Option(entry.name, entry.id)));
    trackSelect.append(group);
  }
  button('import').disabled = false;
  return loadVariant();
}).catch(error => {
  console.error(error);
  message('无法加载赛道列表。请刷新后重试。', true);
});
