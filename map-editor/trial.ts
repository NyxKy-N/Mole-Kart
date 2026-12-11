/* @internal nk-ref:NyxKy */
import type { AssetLoader } from '../src/assets/AssetLoader';
import type { TrackPlacementLayout } from '../src/assets/TrackPlacementLayout';
import type { GameEngine } from '../src/game/GameEngine';
import { PROP_LABELS } from '../src/types';

type TrialDraft = {
  draft: TrackPlacementLayout;
  mirrored: boolean;
  items: boolean;
  rampId?: string;
  invalidStart?: boolean;
};

export function setupTrial(loader: AssetLoader, getDraft: () => TrialDraft | undefined, clearMovement: () => void) {
  const overlay = document.querySelector<HTMLElement>('#trial')!;
  const dialog = document.querySelector<HTMLDialogElement>('#trial-dialog')!;
  let canvas = document.querySelector<HTMLCanvasElement>('#trial-canvas')!;
  const state = document.querySelector<HTMLOutputElement>('#trial-state')!;
  const start = document.querySelector<HTMLButtonElement>('#trial-open')!;
  const ramp = document.querySelector<HTMLButtonElement>('#trial-ramp')!;
  const grid = dialog.querySelector<HTMLButtonElement>('button[value="grid"]')!;
  const restart = document.querySelector<HTMLButtonElement>('#trial-restart')!;
  const back = document.querySelector<HTMLButtonElement>('#trial-back')!;
  const editor = document.querySelector('main')!;
  const header = document.querySelector('header')!;
  const touches = new Map<number, string>();
  const itemControl = overlay.querySelector<HTMLButtonElement>('[data-drive="item"]')!;
  let draft: TrialDraft | undefined;
  let engine: GameEngine | undefined;
  let loading = false;
  let runId = 0;

  function dispose(instance: GameEngine) {
    instance.dispose();
  }

  function updateTouch() {
    if (!engine) return;
    const active = new Set(touches.values());
    engine.touchInput.steer = Number(active.has('left')) - Number(active.has('right'));
    engine.touchInput.throttle = Number(active.has('gas')) - Number(active.has('brake'));
    engine.touchInput.drift = active.has('drift');
    engine.touchInput.useItem = active.has('item');
  }

  function returnToEditor() {
    runId++;
    touches.clear();
    updateTouch();
    if (engine && !loading) dispose(engine);
    engine = undefined;
    loading = false;
    overlay.hidden = true;
    editor.inert = false;
    header.inert = false;
    clearMovement();
    start.focus();
  }

  async function drive() {
    if (!draft || loading) return;
    const request = ++runId;
    const { draft: layout, mirrored, items, rampId } = draft;
    const track = loader.config.tracks.find(entry => entry.id === layout.trackId);
    if (!track) return;
    clearMovement();
    touches.clear();
    updateTouch();
    loading = true;
    header.inert = true;
    editor.inert = true;
    overlay.hidden = false;
    restart.disabled = true;
    itemControl.hidden = !items;
    state.textContent = '正在加载试驾…';
    canvas.focus();
    let active = engine;
    try {
      if (!active) {
        const { GameEngine } = await import('../src/game/GameEngine');
        if (request !== runId) return;
        const trialCanvas = canvas.cloneNode() as HTMLCanvasElement;
        canvas.replaceWith(trialCanvas);
        canvas = trialCanvas;
        canvas.focus();
        active = new GameEngine(canvas, loader);
        engine = active;
        active.audio.unlock();
        await active.init();
        if (request !== runId) { dispose(active); engine = undefined; return; }
      }
      const character = loader.config.characters.find(entry => entry.edition === track.edition) ?? loader.config.characters[0];
      await active.startRace(track, character, items ? 'prop' : 'race', progress => {
        if (request === runId) state.textContent = `正在加载试驾 ${Math.round(progress * 100)}%`;
      }, 1, 'normal', { reverseTrack: layout.reversed, mirrorTrack: mirrored, draftTrial: { layout, rampId } });
      if (request !== runId) { dispose(active); engine = undefined; return; }
      active.onHudUpdate = hud => {
        const item = hud.isRoulette ? '抽取道具中' : PROP_LABELS[hud.heldProp];
        state.textContent = `${Math.round(hud.speedKmh)} km/h${items ? ` · ${!item || item === '无' ? '无道具' : item}` : ''} · WASD 驾驶 · Shift 漂移${items ? ' · 空格使用道具' : ''}`;
      };
    } catch (error) {
      if (active) dispose(active);
      if (request !== runId) return;
      engine = undefined;
      console.error(error);
      state.textContent = error instanceof Error && /^跳台前/.test(error.message) ? error.message : '试驾加载失败，可重试或返回编辑。';
    } finally {
      if (request === runId) {
        loading = false;
        restart.disabled = false;
      }
    }
  }

  start.addEventListener('click', () => {
    draft = getDraft();
    if (!draft) return;
    ramp.disabled = !draft.rampId;
    grid.disabled = !!draft.invalidStart;
    dialog.returnValue = 'cancel';
    dialog.showModal();
  });
  dialog.addEventListener('close', () => {
    if (!draft || !['grid', 'ramp'].includes(dialog.returnValue)) return;
    if (dialog.returnValue === 'grid') draft.rampId = undefined;
    void drive();
  });
  restart.addEventListener('click', () => void drive());
  back.addEventListener('click', returnToEditor);
  window.addEventListener('keydown', event => {
    if (!overlay.hidden && event.code === 'Escape') returnToEditor();
  });
  window.addEventListener('blur', () => {
    touches.clear();
    updateTouch();
  });
  for (const control of overlay.querySelectorAll<HTMLButtonElement>('[data-drive]')) {
    control.addEventListener('pointerdown', event => {
      event.preventDefault();
      control.setPointerCapture(event.pointerId);
      touches.set(event.pointerId, control.dataset.drive!);
      updateTouch();
    });
    const release = (event: PointerEvent) => {
      touches.delete(event.pointerId);
      updateTouch();
    };
    control.addEventListener('pointerup', release);
    control.addEventListener('pointercancel', release);
    control.addEventListener('lostpointercapture', release);
  }
}
/*! @preserve nk-sig:NyxKy */
