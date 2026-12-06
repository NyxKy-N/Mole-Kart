import './editor.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { AssetLoader, type LoadedTrack } from '../src/assets/AssetLoader';
import {
  buildTrackPlacement, createPlacementGroundSampler, createPlacementMaterials,
  parseTrackPlacementLayout, PLACEMENT_LIMITS, type PlacedTrackPart, type TrackPlacementLayout,
} from '../src/assets/TrackPlacementLayout';
import { RaceGraph } from '../src/game/RaceGraph';

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => byId<HTMLButtonElement>(id);
const viewport = byId('viewport');
const trackSelect = byId<HTMLSelectElement>('track');
const reverse = byId<HTMLInputElement>('reverse');
const mirror = byId<HTMLInputElement>('mirror');
const partsSelect = byId<HTMLSelectElement>('parts');
const fileInput = byId<HTMLInputElement>('file');
const yawSlider = byId<HTMLInputElement>('yaw-slider');
const status = byId('status');
const toolButtons = [...document.querySelectorAll<HTMLButtonElement>('button[data-tool]')];
const fields = [...document.querySelectorAll<HTMLInputElement>('input[data-part]')];
type Tool = 'select' | 'move' | PlacedTrackPart['kind'];
type Field = 'yaw' | keyof typeof PLACEMENT_LIMITS;

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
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
let track: LoadedTrack | undefined;
let ground: ReturnType<typeof createPlacementGroundSampler> | undefined;
let graph: RaceGraph | undefined;
let layout: TrackPlacementLayout | undefined;
let selectedId: string | undefined;
let activeTool: Tool = 'select';
let loadId = 0;
let press: { x: number; y: number; pointer: number } | undefined;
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
renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
});

function message(text: string, error = false) {
  status.textContent = text;
  status.dataset.error = String(error);
}

function setTool(tool: Tool) {
  activeTool = tool;
  for (const control of toolButtons) control.setAttribute('aria-pressed', String(control.dataset.tool === tool));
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
    if (object instanceof THREE.Mesh || object instanceof THREE.Line) object.geometry.dispose();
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
  `kart-map-editor:${draft.trackId}:${Number(draft.reversed)}:${Number(draft.mirrored)}`;
const selectedPart = () => layout?.parts.find(part => part.id === selectedId);
const kindName = (kind: PlacedTrackPart['kind']) => kind === 'ramp' ? '跳台' : '加速带';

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
  clearGeometry(previews);
  clearGeometry(boxes);
  unavailable.clear();
  const list = layout?.parts ?? [];
  if (ground) {
    for (const part of list) {
      const placed = buildTrackPlacement(part, ground, mats);
      if (!placed) {
        unavailable.set(part.id, '摆件底下找不到连续路面，请移动摆件或缩小尺寸。');
        continue;
      }
      if (part.kind === 'ramp' && part.distance > 0 && !placed.landing) {
        unavailable.set(part.id, '预定位置没有找到落点。请调整方向、距离或落点高差。');
      }
      placed.group.userData.partId = part.id;
      previews.add(placed.group);
      if (part.id !== selectedId) continue;
      boxes.add(new THREE.BoxHelper(placed.group, 0xaafee6));
      if (placed.landing) {
        const end = placed.landing.clone();
        const start = new THREE.Vector3(...placed.trigger.pos);
        const distance = Math.hypot(end.x - start.x, end.z - start.z);
        start.addScaledVector(end.clone().sub(start).setY(0).normalize(), Math.min(part.length * 0.14, distance));
        start.y = part.anchor[1] + part.rise;
        const points = Array.from({ length: 25 }, (_, index) => {
          const t = index / 24;
          const point = start.clone().lerp(end, t);
          point.y += 4 * part.arc * t * (1 - t);
          return point;
        });
        const path = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), markerMaterial);
        path.computeLineDistances();
        boxes.add(path);
      }
    }
  }
  partsSelect.replaceChildren(...list.map((part, index) =>
    new Option(`${index + 1} · ${kindName(part.kind)}${unavailable.has(part.id) ? ' · 待调整' : ''}`, part.id)));
  partsSelect.value = selectedId ?? '';
  byId('count').textContent = String(list.length);
  const selection = selectedPart();
  byId('properties').hidden = !selection;
  button('focus').disabled = !selection;
  button('export').disabled = !layout || !ground;
  toolButtons.find(control => control.dataset.tool === 'move')!.disabled = !selection;
  if (selection) {
    byId('coords').textContent = selection.anchor.map(n => n.toFixed(1)).join(' / ');
    for (const field of fields) field.value = String(selection[field.dataset.part as Field]);
    for (const element of document.querySelectorAll<HTMLElement>('[data-ramp]')) element.hidden = selection.kind !== 'ramp';
    yawSlider.value = String(selection.yaw);
    const warning = unavailable.get(selection.id);
    const note = byId('landing-note');
    note.hidden = selection.kind !== 'ramp' && !warning;
    note.textContent = warning ?? '跳跃距离从坡顶算起。设为 0 时使用自然抛物线。';
  }
  if (save && layout) {
    try { localStorage.setItem(draftKey(layout), JSON.stringify(layout)); }
    catch { message('浏览器暂时无法自动保存。请导出 JSON 保留草稿。', true); }
  }
}

async function loadVariant(imported?: TrackPlacementLayout) {
  const next = imported ?? restoreDraft({
    version: 1, trackId: trackSelect.value, reversed: reverse.checked, mirrored: mirror.checked, parts: [],
  });
  const request = ++loadId;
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
    message(imported ? '已导入草稿。可继续编辑并导出。' : '选择跳台或加速带，再点击路面摆放。');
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
  const hints = { select: '点击场景或列表中的摆件进行选择。', ramp: '点击路面放置跳台坡脚。',
    boost: '点击路面放置加速带中心。', move: '点击新路面移动当前摆件。' };
  message(hints[tool]);
});

renderer.domElement.addEventListener('pointerdown', event => {
  press = event.isPrimary && event.button === 0 ? { x: event.clientX, y: event.clientY, pointer: event.pointerId } : undefined;
});
renderer.domElement.addEventListener('pointercancel', () => { press = undefined; });
renderer.domElement.addEventListener('pointerup', event => {
  const start = press;
  press = undefined;
  if (!layout || !ground || !graph || start?.pointer !== event.pointerId ||
      Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return;
  const rect = renderer.domElement.getBoundingClientRect();
  ndc.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
  ray.setFromCamera(ndc, camera);
  if (activeTool === 'select') {
    const hit = ray.intersectObjects(previews.children, true)[0];
    select(hit?.object.parent?.userData.partId);
    return;
  }
  const point = ground.pick(ray);
  if (!point) {
    message('这里没有可摆放的路面。可打开地面线框重新选择。', true);
    return;
  }
  const anchor = point.toArray();
  if (activeTool === 'move') {
    const part = selectedPart();
    if (!part) return;
    part.anchor = anchor;
  } else {
    if (layout.parts.length >= 200) { message('这个赛道版本已达到 200 个摆件。', true); return; }
    const sample = graph.projectPosition(point.x, point.z, point.y);
    const yaw = THREE.MathUtils.euclideanModulo(Math.round(THREE.MathUtils.radToDeg(Math.atan2(sample.tangentX, sample.tangentZ))), 360);
    const kind = activeTool;
    const id = crypto.randomUUID();
    layout.parts.push({ id, kind, anchor, yaw, width: kind === 'ramp' ? 10 : 8, length: kind === 'ramp' ? 8 : 4,
      rise: 1.8, distance: 0, arc: 5, landingOffset: 0 });
    selectedId = id;
  }
  setTool('select');
  refresh(true);
  const warning = unavailable.get(selectedId ?? '');
  message(warning ?? '已贴合所选路面。', Boolean(warning));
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
partsSelect.addEventListener('change', () => select(partsSelect.value));
button('delete').addEventListener('click', () => {
  if (!layout || !selectedId) return;
  layout.parts = layout.parts.filter(part => part.id !== selectedId);
  selectedId = undefined;
  setTool('select');
  refresh(true);
  message('已删除摆件。');
});

for (const field of [trackSelect, mirror, reverse]) field.addEventListener('change', () => void loadVariant());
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
  link.download = `${layout.trackId}-${layout.reversed ? 'reverse' : 'forward'}${layout.mirrored ? '-mirror' : ''}-layout.json`;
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
