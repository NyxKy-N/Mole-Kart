import './editor.css';
import '../src/styles/button-tokens.css';
import './editor-buttons.css';
import '../src/styles/arcade-lettering.css';
import '../src/styles/scrollbars.css';
import '../src/styles/classic-ui.css';
import './workspace-ui.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { AssetLoader, type LoadedTrack } from '../src/assets/AssetLoader';
import {
  aimTrackRamp, buildPlacementStartingGrid, buildTrackPlacement, canonicalTrackPlacement, createPlacementGroundSampler, createPlacementMaterials,
  parseTrackPlacementLayout, BOOST_DEFAULTS, BOOST_LIMITS, MODEL_SCALE_LIMITS, MODEL_TRANSFORM_LIMITS, PLACEMENT_LIMITS,
  trackPlacementView, type PlacedTrackPart, type PlacedTrackStart, type TrackPlacementLayout,
} from '../src/assets/TrackPlacementLayout';
import { animateSolidRampTexture } from '../src/assets/TrackRamps';
import { isMushroomPlacement, isTrackActorPlacement, ITEM_BOX_MODEL, placementModelName, PLACEMENT_MODEL_LABELS } from '../src/assets/TrackPlacementModels';
import { createMushroomSurfaces } from '../src/assets/MushroomCollision';
import { RaceGraph } from '../src/game/RaceGraph';
import { createPlacedSolid, placedSolidGeometry } from '../src/game/PlacedModelCollision';
import type { TrackPlacedSolid } from '../src/types';
import { draftKey, planMerge, readDraft, readLegacyDrafts, sameDirection } from './drafts';
import { setupTrial } from './trial';
import { openModelLibrary, takeModelLibraryReturn } from './library-session';
import { bindEditorSounds } from '../src/ui/InterfaceSounds';

bindEditorSounds();

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => byId<HTMLButtonElement>(id);
const viewport = byId('viewport');
const trialOverlay = byId('trial');
const trackSelect = byId<HTMLSelectElement>('track');
const itemPreview = byId<HTMLInputElement>('item-preview');
const libraryButton = button('open-model-library');
const reverse = byId<HTMLInputElement>('reverse');
const mirror = byId<HTMLInputElement>('mirror');
const partsSelect = byId<HTMLSelectElement>('parts');
const fileInput = byId<HTMLInputElement>('file');
const status = byId('status');
const toolButtons = [...document.querySelectorAll<HTMLButtonElement>('button[data-tool]')];
const fields = [...document.querySelectorAll<HTMLInputElement>('input[data-part]')];
type Tool = 'select' | 'landing' | 'start' | PlacedTrackPart['kind'];
type Field = 'yaw' | 'scale' | keyof typeof PLACEMENT_LIMITS | keyof typeof MODEL_TRANSFORM_LIMITS | keyof typeof BOOST_LIMITS;
const limits = { ...PLACEMENT_LIMITS, ...MODEL_TRANSFORM_LIMITS, ...BOOST_LIMITS, yaw: [0, 360], scale: MODEL_SCALE_LIMITS };
const fieldLimits = (field: Field) => limits[field];
const commonModels = ['scenery/farm-tree', 'scenery/cavern-boulder', 'scenery/wooden-crate',
  'scenery/wooden-barrel', 'track-actors/cow', 'track-actors/horse', 'track-actors/pterosaur'].map(asset => {
  const control = document.createElement('button');
  control.type = 'button';
  control.textContent = placementModelName(asset);
  control.setAttribute('aria-pressed', 'false');
  control.addEventListener('click', () => {
    placementAsset = asset;
    setTool('model');
    message(`点击地面摆放「${control.textContent}」。`);
  });
  byId('common-models').append(control);
  return { asset, control };
});

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
renderer.domElement.tabIndex = 0;
renderer.domElement.setAttribute('aria-label', '赛道 3D 视口');
viewport.append(renderer.domElement);
const scene = new THREE.Scene();
const startArrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(), 6, 0x85e8ff, 2, 1.65);
startArrow.visible = false;
scene.add(startArrow);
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
const mushroomPreviews = new THREE.Group();
const boxes = new THREE.Group();
scene.add(boxes);
const collisionBoxes = new THREE.Group();
scene.add(collisionBoxes);
const collisionMaterial = new THREE.LineBasicMaterial({ color: 0xffc264, transparent: true, opacity: 0.8, depthTest: false, depthWrite: false });
let modelSolids: TrackPlacedSolid[] = [];
let selectedBlocker: string | undefined;
const solidInput = byId<HTMLInputElement>('model-solid');
const deckHidden = byId<HTMLInputElement>('deck-hidden');
const boostJump = byId<HTMLInputElement>('boost-jump');
const mats = createPlacementMaterials();
const loader = new AssetLoader(new URL('../', document.baseURI));
loader.setMaxAnisotropy(renderer.capabilities.getMaxAnisotropy());
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const unavailable = new Map<string, string>();
const inMemoryDrafts = new Map<string, TrackPlacementLayout>();
type EditHistory = { present?: TrackPlacementLayout; undo: TrackPlacementLayout[]; redo: TrackPlacementLayout[] };
const histories = new Map<string, EditHistory>();
let copiedPart: { part: PlacedTrackPart; track: string } | undefined;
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
let invalidStart = false;
let placementAsset: string | undefined;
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
let hasAnimatedDeck = false;
renderer.setAnimationLoop(time => {
  const delta = Math.min(0.05, (time - frameTime) / 1000);
  frameTime = time;
  if (!trialOverlay.hidden) return;
  if (hasAnimatedDeck) {
    animateSolidRampTexture(mats.deckTexture, time / 1000);
  }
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
  if (!trialOverlay.hidden || document.querySelector('dialog[open]')) return;
  const nativeEditing = isInput(event.target) && !(event.target instanceof HTMLSelectElement);
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !nativeEditing && !press?.drag) {
    const shortcuts: Record<string, string> = {
      KeyZ: event.shiftKey ? 'redo' : 'undo',
      KeyY: 'redo', KeyC: 'copy-part', KeyV: 'paste-part',
    };
    const action = shortcuts[event.code];
    if (action && !button(action).disabled) {
      event.preventDefault();
      if (!event.repeat) button(action).click();
      return;
    }
  }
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
  for (const { control, asset } of commonModels) {
    control.setAttribute('aria-pressed', String(tool === 'model' && placementAsset === asset));
  }
  button('landing').setAttribute('aria-pressed', String(tool === 'landing'));
  renderer.domElement.style.cursor = tool === 'select' ? 'grab' : 'crosshair';
}

function setCamera(target: THREE.Vector3, offset: THREE.Vector3) {
  controls.target.copy(target);
  camera.position.copy(target).add(offset);
  controls.update();
}

function displayedStart(): PlacedTrackStart | undefined {
  if (layout?.start) return layout.start;
  const first = track?.meta.startGrid[0];
  if (!first) return;
  return {
    anchor: [...first.pos],
    yaw: THREE.MathUtils.euclideanModulo(THREE.MathUtils.radToDeg(Math.atan2(first.forward[0], first.forward[2])), 360),
  };
}

function updateStartPreview(override?: PlacedTrackStart): void {
  const start = override ?? displayedStart();
  const ready = !!start && !!ground && !!layout && !!track;
  const editable = ready && !layout?.mirrored;
  button('start-view').disabled = !ready;
  button('start-reset').disabled = !editable || !layout?.start;
  const slider = byId<HTMLInputElement>('start-yaw-slider');
  const input = byId<HTMLInputElement>('start-yaw');
  slider.disabled = input.disabled = !editable;
  startArrow.visible = ready;
  if (!ready || !start || !ground || !track) return;
  const valid = !layout?.start && !override || !!buildPlacementStartingGrid(start, track.meta.startGrid, ground, modelSolids);
  if (!override) invalidStart = !valid;
  const yaw = THREE.MathUtils.degToRad(start.yaw);
  startArrow.position.set(start.anchor[0], start.anchor[1] + 1.1, start.anchor[2]);
  startArrow.setDirection(new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)));
  startArrow.setColor(new THREE.Color(valid ? 0x85e8ff : 0xffad6b));
  slider.value = input.value = String(Number(start.yaw.toFixed(2)));
  byId('start-info').textContent = valid
    ? `${layout?.start || override ? '自定义起点' : '赛道默认起点'} · ${start.anchor.map(axis => axis.toFixed(1)).join(' / ')} 米`
    : '起点需要连续路面和足够的空间。请移开模型或重新摆放。';
}

function startView() {
  const start = displayedStart();
  if (!start) return;
  const origin = new THREE.Vector3(...start.anchor);
  const yaw = THREE.MathUtils.degToRad(start.yaw);
  const forward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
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

const selectedPart = () => layout?.parts.find(part => part.id === selectedId);
const kindName = (part: PlacedTrackPart) => part.kind === 'model' ?
  placementModelName(part.asset!, loader.config) : { ramp: '跳台', boost: '加速带', item: '道具箱' }[part.kind];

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
  const templateKey = item ? 'item-preview' : asset;
  const template = modelTemplates.get(templateKey);
  if (!template) {
    modelTemplates.set(templateKey, 'loading');
    const loading = item ? loader.loadPropClone('prop_box') : loader.loadPlacementModel(asset);
    void loading.then(model => {
      modelTemplates.set(templateKey, model);
      if (!press?.drag) refresh();
    }).catch(() => {
      modelTemplates.set(templateKey, 'failed');
      if (!press?.drag) refresh();
    });
  }
  const group = new THREE.Group();
  const pitch = THREE.MathUtils.degToRad(part.pitch ?? 0);
  const roll = THREE.MathUtils.degToRad(part.roll ?? 0);
  group.position.set(x, y + (item ? 1.3 : 0) + (part.heightOffset ?? 0), z);
  if (item) group.rotation.set(0.28, 0, 0.22);
  else group.rotation.set(pitch, THREE.MathUtils.degToRad(part.yaw), roll, 'YXZ');
  group.scale.setScalar(item ? 0.96 : part.scale ?? 1);
  if (template instanceof THREE.Group) {
    const model = clone(template);
    model.traverse(object => { object.userData.sharedPlacementGeometry = true; });
    group.add(model);
    if (!item && !isTrackActorPlacement(asset) && part.solid !== false) {
      if (isMushroomPlacement(asset)) {
        const surfaces = createMushroomSurfaces(group);
        if (surfaces) {
          mushroomPreviews.add(surfaces.cap);
          surfaces.body?.geometry.dispose();
        }
      } else {
        const body = createPlacedSolid(part.id, template, group.position, group.rotation.y, part.scale ?? 1, pitch, roll);
        if (body) modelSolids.push(body);
      }
    }
  } else {
    if (template === 'failed') unavailable.set(part.id, '模型加载失败，请刷新页面重试。');
    group.add(new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, 1.5).translate(0, item ? 0 : 0.75, 0), mats.side));
  }
  group.userData.pickBounds = new THREE.Box3().setFromObject(group, true);
  return group;
}

function currentDraft(context: TrackPlacementLayout) {
  return inMemoryDrafts.get(draftKey(context)) ?? readDraft(context);
}

function historyFor(draft: TrackPlacementLayout) {
  const key = draftKey(draft);
  let history = histories.get(key);
  if (!history) {
    history = { undo: [], redo: [] };
    histories.set(key, history);
  }
  return history;
}

/* @internal nk-ref:NyxKy */
function refresh(save = false, record = true) {
  if (save && layout) {
    const source = canonicalTrackPlacement(layout);
    const key = draftKey(source);
    const history = historyFor(source);
    const previous = history.present;
    if (record && previous && JSON.stringify(previous) !== JSON.stringify(source)) {
      history.undo.push(previous);
      if (history.undo.length > 40) history.undo.shift();
      history.redo.length = 0;
    }
    history.present = source;
    inMemoryDrafts.set(key, source);
    try { localStorage.setItem(key, JSON.stringify(source)); }
    catch { message('浏览器暂时无法自动保存。请导出 JSON 保留草稿。', true); }
  }
  boxes.visible = true;
  collisionBoxes.visible = true;
  clearGeometry(previews);
  hasAnimatedDeck = false;
  clearGeometry(mushroomPreviews);
  ground?.setExtraSurfaces([]);
  clearGeometry(boxes);
  clearGeometry(collisionBoxes);
  modelSolids = [];
  selectedBlocker = undefined;
  unavailable.clear();
  const allParts = layout?.parts ?? [];
  const hasPlacedDragon = allParts.some(part => part.asset === 'track-actors/pterosaur');
  track?.meta.stunNpcs?.forEach((npc, index) => {
    if (npc.kind !== 'pterosaur') return;
    const defaultDragon = track?.visualScene.getObjectByName(`track-creature-${index}`);
    if (defaultDragon) defaultDragon.visible = !hasPlacedDragon;
  });
  const list = allParts.filter(part => itemPreview.checked || part.kind !== 'item');
  const readOnly = Boolean(layout?.mirrored);
  let flightSummary: string | undefined;
  if (ground) {
    for (const part of list) {
      if (part.kind === 'model' || part.kind === 'item') {
        const group = modelPreview(part);
        if (!group) continue;
        group.userData.partId = part.id;
        previews.add(group);
        if (part.id === selectedId) {
          boxes.add(new THREE.BoxHelper(group, 0xaafee6));
          if (part.heightOffset) {
            const base = group.position.clone();
            base.y -= part.heightOffset;
            const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([base, group.position]), markerMaterial);
            line.computeLineDistances();
            boxes.add(line);
          }
        }
      }
    }
    ground.setExtraSurfaces(mushroomPreviews.children as THREE.Mesh[]);
    if (button('collision-toggle').getAttribute('aria-pressed') === 'true') {
      for (const solid of modelSolids) {
        const geometry = placedSolidGeometry(solid);
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), collisionMaterial);
        geometry.dispose();
        edges.renderOrder = 5;
        collisionBoxes.add(edges);
      }
    }
    for (const part of list) {
      if (part.kind === 'model' || part.kind === 'item') continue;
      const placed = buildTrackPlacement(part, ground, mats, modelSolids);
      if (!placed) {
        unavailable.set(part.id, '摆件底下找不到连续路面，请移动摆件或缩小尺寸。');
        continue;
      }
      if (placed.landingIssue) unavailable.set(part.id, placed.landingIssue);
      placed.group.userData.partId = part.id;
      previews.add(placed.group);
      if (placed.group.name === 'placed-track-part') hasAnimatedDeck = true;
      if (part.id !== selectedId) continue;
      selectedBlocker = placed.blockerId;
      boxes.add(new THREE.BoxHelper(placed.group, unavailable.has(part.id) ? 0xffad6b : 0xaafee6));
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
        const speed = placed.trigger.hSpeed! * 3.6;
        const peakT = THREE.MathUtils.clamp(0.5 + (end.y - start.y) / (8 * arc), 0, 1);
        const peak = (end.y - start.y) * peakT + 4 * arc * peakT * (1 - peakT);
        const travel = Math.hypot(end.x - start.x, end.z - start.z);
        flightSummary = `距坡顶 ${travel.toFixed(1)} 米 · 起跳 ${speed.toFixed(0)} km/h · 最高点高出坡顶 ${peak.toFixed(1)} 米`;
        if (placed.autoLanding) flightSummary = `自动落点 · ${flightSummary}`;
        if (placed.flyover?.crossed.length) {
          flightSummary += ` · 跨越 ${placed.flyover.crossed.length} 个模型 · 最小净空 ${placed.flyover.clearance.toFixed(2)} 米`;
        }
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
  updateStartPreview();
  partsSelect.replaceChildren(...list.map((part, index) => {
    const reason = unavailable.get(part.id);
    const option = new Option(`${index + 1} · ${kindName(part)}${reason ? ' · 待调整' : ''}`, part.id);
    if (reason) { option.dataset.invalid = 'true'; option.title = reason; }
    return option;
  }));
  partsSelect.classList.toggle('has-issues', unavailable.size > 0);
  partsSelect.value = selectedId ?? '';
  byId('count').textContent = list.length === allParts.length ? String(list.length) : `${list.length} / ${allParts.length}`;
  const selection = selectedPart();
  const history = layout ? historyFor(layout) : undefined;
  button('undo').disabled = readOnly || !ground || !history?.undo.length;
  button('redo').disabled = readOnly || !ground || !history?.redo.length;
  button('copy-part').disabled = !ground || (selection?.kind !== 'model' && selection?.kind !== 'item');
  button('paste-part').disabled = readOnly || !ground || !copiedPart || allParts.length >= 200 ||
    (copiedPart.part.kind === 'item' && !itemPreview.checked);
  byId('properties').hidden = !selection;
  button('focus').disabled = !selection;
  button('export').disabled = !layout || !ground;
  button('trial-open').disabled = !layout || !ground;
  const approvedFiles = loader.config?.tracks.find(entry => entry.id === layout?.trackId)?.placementLayouts;
  button('load-approved').disabled = !ground || readOnly || !approvedFiles?.[layout?.reversed ? 'reverse' : 'forward'];
  button('blank-layout').disabled = !ground || readOnly;
  byId('mirror-note').hidden = !readOnly;
  libraryButton.disabled = !ground;
  for (const { control } of commonModels) control.disabled = !ground || readOnly;
  for (const control of toolButtons) {
    control.disabled = !ground || readOnly && control.dataset.tool !== 'select';
    if (control.dataset.tool === 'item') control.disabled ||= !itemPreview.checked;
  }
  if (selection) {
    byId('coords').textContent = selection.anchor.map(n => n.toFixed(1)).join(' / ');
    for (const field of fields) {
      const key = field.dataset.part as Field;
      const [min, max] = fieldLimits(key);
      field.min = String(min);
      field.max = String(max);
      const fallback = key === 'scale' ? 1 : key === 'boostAcceleration' || key === 'boostJump' ? BOOST_DEFAULTS[key] : 0;
      field.value = String(Number((selection[key] ?? fallback).toFixed(2)));
      field.disabled = readOnly || (key === 'yaw' && Boolean(selection.landing));
    }
    for (const element of document.querySelectorAll<HTMLElement>('[data-ramp]')) element.hidden = selection.kind !== 'ramp';
    for (const element of document.querySelectorAll<HTMLElement>('[data-manual]')) element.hidden = selection.kind !== 'ramp' || Boolean(selection.landing);
    document.querySelector<HTMLElement>('[data-deck]')!.hidden = selection.kind !== 'ramp' && selection.kind !== 'boost';
    document.querySelector<HTMLElement>('[data-model]')!.hidden = selection.kind !== 'model';
    document.querySelector<HTMLElement>('[data-item]')!.hidden = selection.kind !== 'item';
    document.querySelector<HTMLElement>('[data-rotation]')!.hidden = selection.kind === 'item';
    for (const id of ['model-scale-down', 'model-scale-up']) button(id).disabled = readOnly;
    button('model-reset-pose').disabled = readOnly || !(selection.heightOffset || selection.pitch || selection.roll);
    const actor = isTrackActorPlacement(selection.asset);
    solidInput.closest('label')!.hidden = actor;
    solidInput.checked = !actor && selection.solid !== false;
    solidInput.disabled = readOnly || actor;
    byId('deck-visibility').hidden = selection.kind !== 'ramp' && selection.kind !== 'boost';
    byId('deck-visibility-label').textContent = selection.kind === 'boost' ? '比赛中隐藏加速带外观' : '比赛中隐藏跳台外观';
    deckHidden.checked = selection.hidden === true;
    deckHidden.disabled = readOnly;
    document.querySelector<HTMLElement>('[data-boost]')!.hidden = selection.kind !== 'boost';
    boostJump.checked = selection.boostJump !== undefined;
    boostJump.disabled = readOnly;
    byId('boost-lift').hidden = !boostJump.checked;
    const body = modelSolids.find(solid => solid.id === selection.id);
    byId('solid-info').textContent = actor ? '使用生物自身的碰撞和攻击判定。'
      : isMushroomPlacement(selection.asset) && solidInput.checked ? '蘑菇帽是实体弹跳面，可设为跳台落点。'
      : body ? `碰撞体积 ${body.half.map(size => (size * 2).toFixed(2)).join(' × ')} 米`
      : solidInput.checked ? '随模型加载并计算碰撞体积。' : '装饰模式，赛车可穿过此模型。';
    button('focus-blocker').hidden = !selectedBlocker;
    button('clear-landing').hidden = !selection.landing;
    for (const id of ['landing', 'clear-landing', 'delete']) button(id).disabled = readOnly;
    const warning = unavailable.get(selection.id);
    const note = byId('landing-note');
    note.hidden = selection.kind !== 'ramp' && !warning;
    note.dataset.tone = warning ? 'warning' : flightSummary ? 'ready' : 'hint';
    note.textContent = warning ?? flightSummary ?? '前方有实体模型时会自动寻找落点。也可以点「选择落点」指定位置。';
  }
}

async function loadVariant(imported?: TrackPlacementLayout, returningFromLibrary = false) {
  const context: TrackPlacementLayout = {
    version: 2, trackId: trackSelect.value, reversed: reverse.checked, mirrored: false, parts: [],
  };
  const saved = currentDraft(context);
  const legacy = readLegacyDrafts(context);
  const request = ++loadId;
  const mirrored = mirror.checked;
  const previousSelection = layout && sameDirection(layout, context) ? selectedId : undefined;
  press = undefined;
  ground = undefined;
  updateStartPreview();
  const startTool = toolButtons.find(control => control.dataset.tool === 'start');
  if (startTool) startTool.disabled = true;
  button('export').disabled = true;
  button('trial-open').disabled = true;
  button('load-approved').disabled = true;
  button('blank-layout').disabled = true;
  libraryButton.disabled = true;
  for (const { control } of commonModels) control.disabled = true;
  message('正在加载赛道…');
  try {
    const approved = !imported && !saved && !legacy.length
      ? await loader.getApprovedTrackLayout(context.trackId, context.reversed) : undefined;
    if (request !== loadId) return;
    const next = trackPlacementView(imported ?? saved ?? (legacy.length === 1 ? legacy[0] : approved ?? context), mirrored);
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
    selectedId = previousSelection;
    button('merge-legacy').hidden = legacy.length === 0;
    setTool('select');
    message(imported ? '已载入草稿。可继续编辑并导出。' :
      approved ? '已载入当前方向的正式布局。开始编辑后会保存为本机草稿。' :
      saved ? '正在编辑本机草稿。可载入此方向的正式布局。' : '选择摆放工具，再点击赛道。');
    const history = historyFor(next);
    history.present ??= canonicalTrackPlacement(saved ?? approved ?? context);
    if (returningFromLibrary) {
      history.present = canonicalTrackPlacement(next);
      inMemoryDrafts.set(draftKey(next), history.present);
    }
    refresh(!returningFromLibrary && (Boolean(imported) || (!saved && legacy.length === 1)));
    startView();
    if (!imported && !saved && legacy.length > 1) showMerge(context, legacy);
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
    start: '点击可行驶路面摆放起点。箭头指示车头方向。',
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
  if (layout?.mirrored) { select(part.id); return; }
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
  if (drag.part.kind === 'model' || item) {
    shift.add(new THREE.Vector3(...drag.part.anchor)).y += (item ? 1.3 : 0) + (drag.part.heightOffset ?? 0);
  }
  drag.object.position.copy(shift);
  boxes.visible = false;
  collisionBoxes.visible = false;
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
      if (part.landing && !aimTrackRamp(moved, part.landing, ground, modelSolids)) {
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
  const point = ground.pick(ray, activeTool === 'landing' || activeTool === 'item' || activeTool === 'start');
  if (!point) {
    message('这里没有可摆放的路面。可打开地面线框重新选择。', true);
    return;
  }
  const anchor = point.toArray();
  if (activeTool === 'start') {
    if (layout.mirrored || !track) return;
    const sample = graph.projectPosition(point.x, point.z, point.y);
    const yaw = layout.start?.yaw ??
      THREE.MathUtils.euclideanModulo(THREE.MathUtils.radToDeg(Math.atan2(sample.tangentX, sample.tangentZ)), 360);
    const start = { anchor, yaw };
    if (!buildPlacementStartingGrid(start, track.meta.startGrid, ground, modelSolids)) {
      message('这里没有足够的发车空间。请选择连续路面中央。', true);
      return;
    }
    layout.start = start;
    setTool('select');
    refresh(true);
    message('已摆放起点，可继续调整起跑朝向。');
    return;
  }
  if (activeTool === 'landing') {
    const part = selectedPart();
    if (!part || part.kind !== 'ramp') return;
    if (!aimTrackRamp(part, anchor, ground, modelSolids)) {
      message('无法安全飞到这个落点。请检查坡顶与落点是否有障碍，或选择另一处路面。', true);
      return;
    }
  } else {
    if (layout.parts.length >= 200) { message('这个赛道版本已达到 200 个摆件。', true); return; }
    const sample = graph.projectPosition(point.x, point.z, point.y);
    const yaw = THREE.MathUtils.euclideanModulo(Math.round(THREE.MathUtils.radToDeg(Math.atan2(sample.tangentX, sample.tangentZ))), 360);
    const kind = activeTool;
    if (kind === 'model' && !placementAsset) return;
    const id = crypto.randomUUID();
    const part: PlacedTrackPart = { id, kind, anchor, yaw, width: kind === 'ramp' ? 10 : 8, length: kind === 'ramp' ? 8 : 4,
      rise: 1.8, distance: 0, arc: 5, landingOffset: 0, asset: kind === 'model' ? placementAsset : undefined };
    if (kind === 'item') part.heightOffset = 0.5;
    if (isTrackActorPlacement(part.asset)) part.scale = 1.5;
    layout.parts.push(part);
    selectedId = id;
  }
  setTool('select');
  refresh(true);
  const warning = unavailable.get(selectedId ?? '');
  message(warning ?? (selectedPart()?.landing ? '已计算跳跃，可查看轨迹和起跳速度。' : '已贴合所选路面。'), Boolean(warning));
});

let fieldPreviewFrame = 0;
function editField(field: Field, input: HTMLInputElement, commit: boolean) {
  const selection = selectedPart();
  if (!selection || input.disabled ||
    ((field === 'boostAcceleration' || field === 'boostJump') && selection.kind !== 'boost') ||
    (['scale', 'pitch', 'roll'].includes(field) && selection.kind !== 'model') ||
    (field === 'heightOffset' && selection.kind !== 'model' && selection.kind !== 'item')) return;
  const [min, max] = fieldLimits(field);
  if (Number.isFinite(input.valueAsNumber)) {
    const value = input.type === 'range' ? Number(input.valueAsNumber.toFixed(2)) : input.valueAsNumber;
    selection[field] = THREE.MathUtils.clamp(value, min, max);
  }
  if (commit) {
    cancelAnimationFrame(fieldPreviewFrame);
    fieldPreviewFrame = 0;
    refresh(true);
  } else if (!fieldPreviewFrame) {
    fieldPreviewFrame = requestAnimationFrame(() => {
      fieldPreviewFrame = 0;
      refresh();
    });
  }
}

for (const input of fields) {
  const field = input.dataset.part as Field;
  const [min, max] = fieldLimits(field);
  input.min = String(min);
  input.max = String(max);
  if (input.type === 'range') input.addEventListener('input', () => editField(field, input, false));
  input.addEventListener('change', () => editField(field, input, true));
}
for (const [id, factor] of [['model-scale-down', 1 / 1.2], ['model-scale-up', 1.2]] as const) {
  button(id).addEventListener('click', () => {
    const part = selectedPart();
    if (part?.kind !== 'model' || layout?.mirrored) return;
    const input = byId<HTMLInputElement>('scale');
    input.value = String(Number(((part.scale ?? 1) * factor).toFixed(2)));
    editField('scale', input, true);
  });
}
button('model-reset-pose').addEventListener('click', () => {
  const part = selectedPart();
  if (part?.kind !== 'model' || layout?.mirrored) return;
  delete part.heightOffset;
  delete part.pitch;
  delete part.roll;
  refresh(true);
});
libraryButton.addEventListener('click', () => {
  if (!layout || !ground) return;
  try {
    openModelLibrary({
      layout, tool: activeTool, asset: placementAsset, selectedId,
      camera: camera.position.toArray(), target: controls.target.toArray(),
      itemPreview: itemPreview.checked, wireframe: Boolean(wireframe?.visible),
      collisionOverlay: button('collision-toggle').getAttribute('aria-pressed') === 'true',
      scroll: window.scrollY, sidebarScroll: document.querySelector('aside')!.scrollTop,
      message: status.textContent ?? '', error: status.dataset.error === 'true',
    });
  } catch {
    message('浏览器无法暂存编辑现场。请允许此站点使用会话存储后重试。', true);
  }
});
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
  if (!layout || !ground || layout.mirrored || !selectedId) return;
  layout.parts = layout.parts.filter(part => part.id !== selectedId);
  selectedId = undefined;
  setTool('select');
  refresh(true);
  message('已删除摆件。');
});
for (const action of ['undo', 'redo'] as const) {
  button(action).addEventListener('click', () => {
    if (!layout || !ground || layout.mirrored) return;
    const history = historyFor(layout);
    const target = history[action].pop();
    if (!target) return;
    history[action === 'undo' ? 'redo' : 'undo'].push(canonicalTrackPlacement(layout));
    const restored = target.parts.find(part => !layout!.parts.some(current => current.id === part.id));
    selectedId = target.parts.some(part => part.id === selectedId) ? selectedId : restored?.id;
    if (!itemPreview.checked && target.parts.some(part => part.id === selectedId && part.kind === 'item')) selectedId = undefined;
    layout = structuredClone(target);
    setTool('select');
    refresh(true, false);
    message(action === 'undo' ? '已撤回上一步。' : '已恢复上一步。');
  });
}
button('copy-part').addEventListener('click', () => {
  const part = selectedPart();
  if (!layout || !ground || (part?.kind !== 'model' && part?.kind !== 'item')) return;
  copiedPart = { part: structuredClone(part), track: draftKey(layout) };
  refresh();
  message(part.kind === 'item' ? '已复制道具箱及其高度设置。' : '已复制模型及其缩放、旋转、高度和碰撞设置。');
});
button('paste-part').addEventListener('click', () => {
  if (!layout || !ground || !copiedPart || button('paste-part').disabled) return;
  const original = copiedPart.part;
  const part = structuredClone(original);
  const item = part.kind === 'item';
  const selection = selectedPart();
  const origin = selection?.anchor ?? (copiedPart.track === draftKey(layout) ? original.anchor : controls.target.toArray());
  const [x, y, z] = origin;
  const body = modelSolids.find(solid => solid.id === original.id);
  const spacing = body ? Math.max(2.5, Math.hypot(...body.half) * 2 + 0.6) : 3.5 * (part.scale ?? 1);
  const yaw = THREE.MathUtils.degToRad(part.yaw);
  const directions = [0, Math.PI, Math.PI / 2, -Math.PI / 2];
  for (const angle of directions) {
    const px = x + Math.cos(yaw + angle) * spacing;
    const pz = z - Math.sin(yaw + angle) * spacing;
    const height = ground.height(px, pz, y, 4, item);
    if (height === undefined || layout.parts.some(other => (other.kind === 'model' || other.kind === 'item') &&
      Math.hypot(px - other.anchor[0], height - other.anchor[1], pz - other.anchor[2]) < spacing * 0.65)) continue;
    part.id = crypto.randomUUID();
    part.anchor = [px, height, pz];
    layout.parts.push(part);
    selectedId = part.id;
    setTool('select');
    refresh(true);
    message(`${item ? '道具箱' : '模型'}已粘贴到附近，可拖动调整位置。`);
    return;
  }
  message('附近没有可贴合的空地，请先选择另一处摆件或移动相机。', true);
});

for (const field of [trackSelect, mirror, reverse]) field.addEventListener('change', () => void loadVariant());
itemPreview.addEventListener('change', () => {
  if (!itemPreview.checked && selectedPart()?.kind === 'item') selectedId = undefined;
  if (!itemPreview.checked && activeTool === 'item') setTool('select');
  refresh();
});
button('start-view').addEventListener('click', startView);
button('start-reset').addEventListener('click', () => {
  if (!layout?.start || layout.mirrored || !ground) return;
  delete layout.start;
  setTool('select');
  refresh(true);
  message('已恢复赛道默认起点。');
});
for (const id of ['start-yaw-slider', 'start-yaw']) {
  const input = byId<HTMLInputElement>(id);
  const readStart = () => {
    const start = displayedStart();
    if (!start || !Number.isFinite(input.valueAsNumber)) return;
    return { ...start, yaw: THREE.MathUtils.clamp(input.valueAsNumber, 0, 360) };
  };
  if (input.type === 'range') input.addEventListener('input', () => updateStartPreview(readStart()));
  input.addEventListener('change', () => {
    if (!layout || layout.mirrored || !track || !ground) return;
    const start = readStart();
    if (!start || !buildPlacementStartingGrid(start, track.meta.startGrid, ground, modelSolids)) {
      updateStartPreview();
      message('这个位置没有足够的发车空间，请先重新摆放起点。', true);
      return;
    }
    layout.start = start;
    refresh(true);
    message('已更新起跑朝向。');
  });
}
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
  if (!part) return;
  const model = previews.children.find(child => child.userData.partId === part.id && part.kind === 'model');
  const target = model?.userData.pickBounds?.getCenter(new THREE.Vector3()) ?? new THREE.Vector3(...part.anchor);
  setCamera(target, new THREE.Vector3(14, 15, 17));
});
button('ground-toggle').addEventListener('click', () => {
  const control = button('ground-toggle');
  const show = control.getAttribute('aria-pressed') !== 'true';
  control.setAttribute('aria-pressed', String(show));
  if (!wireframe && show) makeWireframe();
  if (wireframe) wireframe.visible = show;
});
button('collision-toggle').addEventListener('click', () => {
  const control = button('collision-toggle');
  control.setAttribute('aria-pressed', String(control.getAttribute('aria-pressed') !== 'true'));
  refresh();
});
solidInput.addEventListener('change', () => {
  const part = selectedPart();
  if (part?.kind !== 'model' || layout?.mirrored || isTrackActorPlacement(part.asset)) return;
  part.solid = solidInput.checked;
  refresh(true);
});
deckHidden.addEventListener('change', () => {
  const part = selectedPart();
  if ((part?.kind !== 'ramp' && part?.kind !== 'boost') || layout?.mirrored) return;
  if (deckHidden.checked) part.hidden = true;
  else delete part.hidden;
  refresh(true);
});
boostJump.addEventListener('change', () => {
  const part = selectedPart();
  if (part?.kind !== 'boost' || layout?.mirrored) return;
  if (boostJump.checked) part.boostJump = BOOST_DEFAULTS.boostJump;
  else delete part.boostJump;
  refresh(true);
});
button('focus-blocker').addEventListener('click', () => {
  if (!selectedBlocker) return;
  select(selectedBlocker);
  button('focus').click();
});
button('import').addEventListener('click', () => fileInput.click());
const mergeDialog = byId<HTMLDialogElement>('merge-dialog');
const replaceConflict = byId<HTMLInputElement>('merge-replace');
let pendingMerge: { base: TrackPlacementLayout; imports: TrackPlacementLayout[] } | undefined;

function renderMerge() {
  if (!pendingMerge) return;
  const { base, imports } = pendingMerge;
  const { draft, changes, startChanges } = planMerge(base, imports, replaceConflict.checked);
  const counts = { add: 0, duplicate: 0, conflict: 0 };
  for (const change of changes) counts[change.type]++;
  const name = loader.config.tracks.find(entry => entry.id === base.trackId)?.name ?? base.trackId;
  const limit = draft.parts.length > 200 ? '。超出 200 个摆件上限' : '';
  byId('merge-summary').textContent =
    `${name} · ${base.reversed ? '反向' : '正向'}。新增 ${counts.add}，重复 ${counts.duplicate}，冲突 ${counts.conflict}，合并后 ${draft.parts.length} 个${limit}。`;
  button('merge-confirm').disabled = Boolean(limit);
  replaceConflict.disabled = counts.conflict === 0 && !startChanges.some(change => change.type === 'conflict');
  const labels = { add: '新增', duplicate: '保留一份', conflict: replaceConflict.checked ? '采用导入版本' : '保留当前版本' };
  const describe = (part: PlacedTrackPart) => {
    const position = part.anchor.map(value => value.toFixed(1)).join(' / ');
    if (part.kind === 'item') return `${position} · 高度偏移 ${part.heightOffset ?? 0} 米`;
    const rotation = `${position} · ${part.yaw.toFixed(1)}°`;
    if (part.kind === 'model') {
      const collision = isTrackActorPlacement(part.asset) ? '生物碰撞' : part.solid === false ? '装饰' : '实体';
      return `${rotation} · 比例 ${part.scale ?? 1} · 高度 ${part.heightOffset ?? 0} 米 · 俯仰 ${part.pitch ?? 0}° · 侧倾 ${part.roll ?? 0}° · ${collision}`;
    }
    return `${rotation} · ${part.width} × ${part.length} 米${part.kind === 'ramp'
      ? ` · 坡高 ${part.rise.toFixed(1)} 米` : ''}${part.hidden ? ' · 隐藏外观' : ''}`;
  };
  byId('merge-changes').replaceChildren(...changes.map(({ type, part, previous }) => {
    const row = document.createElement('li');
    row.textContent = previous
      ? `${labels[type]} · ${kindName(part)}。当前 ${describe(previous)}。导入 ${describe(part)}。`
      : `${labels[type]} · ${kindName(part)} · ${describe(part)}`;
    return row;
  }));
  for (const { start, type } of startChanges) {
    const row = document.createElement('li');
    row.textContent = `${labels[type]} · 起点 · ${start.anchor.map(axis => axis.toFixed(1)).join(' / ')} 米 · ${start.yaw.toFixed(1)}°`;
    byId('merge-changes').append(row);
  }
}

function showMerge(base: TrackPlacementLayout, imports: TrackPlacementLayout[]) {
  pendingMerge = { base, imports };
  replaceConflict.checked = false;
  renderMerge();
  mergeDialog.returnValue = 'cancel';
  mergeDialog.showModal();
}

function openDraft(draft: TrackPlacementLayout) {
  const sameView = layout && sameDirection(layout, draft);
  trackSelect.value = draft.trackId;
  reverse.checked = draft.reversed;
  if (!sameView) mirror.checked = false;
  return loadVariant(draft);
}

button('load-approved').addEventListener('click', async () => {
  if (!layout || !ground || layout.mirrored) return;
  const view = layout;
  try {
    const approved = await loader.getApprovedTrackLayout(view.trackId, view.reversed);
    if (!approved || layout !== view || !ground) return;
    if ((view.parts.length || view.start) && !window.confirm('用正式布局替换当前草稿？可用撤回恢复。')) return;
    await openDraft(approved);
    message('已载入正式布局，可继续编辑。');
  } catch {
    message('无法读取正式布局，请联网后重试。', true);
  }
});
button('blank-layout').addEventListener('click', () => {
  if (!layout || !ground || layout.mirrored) return;
  if ((layout.parts.length || layout.start) && !window.confirm('清空当前方向的摆件和自定义起点？可用撤回恢复。')) return;
  void openDraft({ version: 2, trackId: layout.trackId, reversed: layout.reversed, mirrored: false, parts: [] });
});

replaceConflict.addEventListener('change', renderMerge);
mergeDialog.addEventListener('close', () => {
  const merge = pendingMerge;
  pendingMerge = undefined;
  if (!merge || mergeDialog.returnValue !== 'confirm') return;
  const { draft } = planMerge(merge.base, merge.imports, replaceConflict.checked);
  if (draft.parts.length <= 200) void openDraft(draft);
});
button('merge-legacy').addEventListener('click', () => {
  if (layout && ground) showMerge(canonicalTrackPlacement(layout), readLegacyDrafts(layout));
});
fileInput.addEventListener('change', async () => {
  const files = Array.from(fileInput.files ?? []);
  fileInput.value = '';
  if (!files.length) return;
  try {
    if (files.length > 4 || files.some(file => file.size > 200_000)) throw new Error('Layout files exceed limit');
    const imports = await Promise.all(files.map(async file => canonicalTrackPlacement(parseTrackPlacementLayout(JSON.parse(await file.text())))));
    const [context] = imports;
    if (!loader.config?.tracks.some(entry => entry.id === context.trackId)) throw new Error('Unknown track');
    if (!imports.every(draft => sameDirection(draft, context))) {
      message('每次请选同一赛道、同一方向的 JSON。', true);
      return;
    }
    const saved = currentDraft(context);
    const legacy = saved ? [] : readLegacyDrafts(context);
    const existing = saved ?? (layout && sameDirection(layout, context) ? canonicalTrackPlacement(layout) : undefined);
    if (saved || existing?.parts.length || existing?.start || legacy.length || imports.length > 1) {
      showMerge(existing ?? { ...context, parts: [] }, [...legacy, ...imports]);
    } else await openDraft(context);
  } catch {
    message('无法导入。请选择本编辑器导出的赛道布局 JSON。', true);
  }
});
button('export').addEventListener('click', () => {
  if (!layout || !ground) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(canonicalTrackPlacement(layout), null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${layout.trackId}-${layout.reversed ? 'reverse' : 'forward'}-layout.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  const pending = unavailable.size;
  message(invalidStart ? '已导出草稿。当前起点无法使用，请调整后再从起点试驾。' :
    pending ? `已导出草稿，有 ${pending} 个摆件需要调整。` : '已导出布局 JSON。', invalidStart || pending > 0);
});

setupTrial(loader, () => {
  if (!layout || !ground) return;
  const selected = selectedPart();
  const rampId = selected?.kind === 'ramp' && !unavailable.has(selected.id) ? selected.id : undefined;
  if (invalidStart && !rampId) {
    message('当前起点无法使用，请调整后再试驾。', true);
    return;
  }
  return {
    draft: canonicalTrackPlacement(layout), mirrored: layout.mirrored, items: itemPreview.checked,
    rampId, invalidStart,
  };
}, () => { movement.clear(); });

async function resumeModelLibrary(saved: NonNullable<ReturnType<typeof takeModelLibraryReturn>>, fromHistory: boolean) {
  const editor = saved.editor;
  if (editor) {
    if (!loader.config.tracks.some(entry => entry.id === editor.layout.trackId)) {
      await loadVariant();
      return;
    }
    if (!fromHistory) {
      trackSelect.value = editor.layout.trackId;
      reverse.checked = editor.layout.reversed;
      mirror.checked = editor.layout.mirrored;
      itemPreview.checked = editor.itemPreview;
      button('ground-toggle').setAttribute('aria-pressed', String(editor.wireframe));
      button('collision-toggle').setAttribute('aria-pressed', String(Boolean(editor.collisionOverlay)));
      await loadVariant(editor.layout, true);
    }
    if (!ground) return;
    selectedId = editor.selectedId;
    placementAsset = editor.asset;
    setTool(editor.tool);
    // Drop any unfinished orbit damping before snapping back to the saved pose.
    controls.enableDamping = false;
    controls.update();
    const target = new THREE.Vector3(...editor.target);
    setCamera(target, new THREE.Vector3(...editor.camera).sub(target));
    controls.enableDamping = true;
    message(editor.message, editor.error);
  }
  const canPlace = saved.selection && PLACEMENT_MODEL_LABELS.has(saved.selection) && layout && ground && !layout.mirrored;
  if (canPlace) {
    placementAsset = saved.selection;
    setTool('model');
    message(`点击地面放置模型「${placementModelName(saved.selection!, loader.config)}」。`);
  }
  refresh();
  if (editor) {
    document.querySelector('aside')!.scrollTop = editor.sidebarScroll;
    window.scrollTo(0, editor.scroll);
  }
  (canPlace ? renderer.domElement : libraryButton).focus({ preventScroll: true });
}

window.addEventListener('pageshow', event => {
  if (!event.persisted || !loader.config) return;
  const saved = takeModelLibraryReturn();
  if (saved) void resumeModelLibrary(saved, true);
});

button('import').disabled = true;
refresh();
loader.init().then(() => {
  const sections = [
    { label: '摩尔卡丁车 1', tracks: loader.config.tracks.filter(entry => !entry.custom && (entry.edition ?? 'mk1') === 'mk1') },
    { label: '摩尔卡丁车 2', tracks: loader.config.tracks.filter(entry => !entry.custom && entry.edition === 'mk2') },
    { label: '自定义地图', tracks: loader.config.tracks.filter(entry => entry.custom && !entry.id.startsWith('apk_')) },
    { label: 'KDCW2 导入赛道 · 空白编辑底图', tracks: loader.config.tracks.filter(entry => entry.id.startsWith('apk_')) },
  ];
  for (const section of sections) {
    if (!section.tracks.length) continue;
    const group = document.createElement('optgroup');
    group.label = section.label;
    group.append(...section.tracks.sort((a, b) => a.difficulty - b.difficulty).map(entry => new Option(entry.custom ? entry.name : `${entry.name}（${entry.edition === 'mk2' ? '二代' : '一代'}）`, entry.id)));
    trackSelect.append(group);
  }
  button('import').disabled = false;
  const saved = takeModelLibraryReturn();
  if (saved?.editor) return resumeModelLibrary(saved, false);
  return loadVariant().then(() => saved && resumeModelLibrary(saved, false));
}).catch(error => {
  console.error(error);
  message('无法加载赛道列表。请刷新后重试。', true);
});
/*! @preserve provenance:NyxKy */
