// @origin NyxKy
import type { GameEngine } from '../game/GameEngine';
import {
  DEFAULT_KEY_BINDINGS,
  TOUCH_BUTTON_IDS,
  type ControlMode,
  type GameEdition,
  type KeyBindings,
  type QualityLevel,
  type TouchButtonId,
  type TouchLayoutConfig,
} from '../types';
import type { Localization } from './Localization';
import type { StorageManager } from './StorageManager';

export const BUTTON_LABELS: Record<TouchButtonId, string> = {
  'tc-left': '左转',
  'tc-right': '右转',
  'tc-reset': '复位',
  'tc-item': '道具',
  'tc-drift': '漂移/减速',
  'tc-lookback': '后视镜',
};

export const DEFAULT_TOUCH_LAYOUT: TouchLayoutConfig = {
  'tc-left': { x: 9, y: 82, scale: 1, opacity: 0.92 },
  'tc-right': { x: 20, y: 82, scale: 1, opacity: 0.92 },
  'tc-reset': { x: 80, y: 60, scale: 1, opacity: 0.9 },
  'tc-item': { x: 91, y: 60, scale: 1, opacity: 0.94 },
  'tc-drift': { x: 89, y: 82, scale: 1.05, opacity: 0.94 },
  'tc-lookback': { x: 9, y: 61, scale: 1, opacity: 0.9 },
};

export const MIRROR_TOUCH_LAYOUT: TouchLayoutConfig = {
  'tc-left': { x: 80, y: 82, scale: 1, opacity: 0.92 },
  'tc-right': { x: 91, y: 82, scale: 1, opacity: 0.92 },
  'tc-reset': { x: 20, y: 60, scale: 1, opacity: 0.9 },
  'tc-item': { x: 9, y: 60, scale: 1, opacity: 0.94 },
  'tc-drift': { x: 11, y: 82, scale: 1.05, opacity: 0.94 },
  'tc-lookback': { x: 91, y: 61, scale: 1, opacity: 0.9 },
};

const KEYBIND_ACTIONS: { key: keyof KeyBindings; label: string }[] = [
  { key: 'gas', label: '油门加速' },
  { key: 'brake', label: '减速刹车' },
  { key: 'left', label: '向左转向' },
  { key: 'right', label: '向右转向' },
  { key: 'drift', label: '漂移蓄力' },
  { key: 'item', label: '使用道具' },
  { key: 'lookBack', label: '后视镜' },
  { key: 'reset', label: '赛道复位' },
];

export interface SettingsHost {
  engine: GameEngine;
  storage: StorageManager;
  localization: Localization;
  settingsDialog: HTMLDialogElement;
  pauseDialog: HTMLDialogElement;
  raceScreen: HTMLElement;
  touchForceShow: boolean;
  setTouchForceShow: (show: boolean) => void;
  setShowFps: (show: boolean) => void;
  applyEdition: (edition: GameEdition, persist: boolean) => void;
  applyHudPreferences: () => void;
  updateTouchVisibility: () => void;
}

/**
 * Manages the settings dialog, keybind remapping, camera/graphics controls,
 * and the interactive touch control layout editor.
 */
export class SettingsDialogController {
  public touchLayout: TouchLayoutConfig;
  public keyBindings: KeyBindings;
  public pausedByLayoutEditor = false;
  private listeningAction: keyof KeyBindings | null = null;
  private draftLayout: TouchLayoutConfig | null = null;
  private draftLayoutSlot = 0;
  private selectedBtnId: TouchButtonId = 'tc-drift';

  constructor(private readonly host: SettingsHost) {
    this.touchLayout = host.storage.getTouchLayout(DEFAULT_TOUCH_LAYOUT);
    this.keyBindings = host.storage.getKeyBindings();
  }

  openSettings(): void {
    const s = this.host.engine.audio.settings;
    const prefs = this.host.storage.getPreferences();
    const edSel = document.getElementById('set-edition') as HTMLSelectElement | null;
    if (edSel) edSel.value = prefs.edition === 'mk1' ? 'mk1' : 'mk2';
    (document.getElementById('set-language') as HTMLSelectElement).value = prefs.language;
    (document.getElementById('set-master-vol') as HTMLInputElement).value = String(s.masterVolume);
    (document.getElementById('set-bgm-vol') as HTMLInputElement).value = String(s.bgmVolume);
    (document.getElementById('set-sfx-vol') as HTMLInputElement).value = String(s.sfxVolume);
    const styleSel = document.getElementById('set-audio-style') as HTMLSelectElement | null;
    if (styleSel) styleSel.value = s.audioStyle === 'retro8bit' ? 'retro8bit' : 'original';
    (document.getElementById('set-muted') as HTMLInputElement).checked = s.muted;
    (document.getElementById('set-touch') as HTMLInputElement).checked = this.host.touchForceShow;
    (document.getElementById('set-swipe-steer') as HTMLInputElement).checked = prefs.swipeSteer;

    const cmSel = document.getElementById('set-control-mode') as HTMLSelectElement | null;
    if (cmSel) cmSel.value = prefs.controlMode;
    (document.getElementById('set-handling') as HTMLSelectElement).value = prefs.handlingPreset;
    (document.getElementById('set-hud-scale') as HTMLInputElement).value = String(prefs.hudScale);
    (document.getElementById('set-hud-opacity') as HTMLInputElement).value = String(prefs.hudOpacity);
    const qSel = document.getElementById('set-quality') as HTMLSelectElement | null;
    if (qSel) qSel.value = prefs.quality;
    (document.getElementById('set-race-intro') as HTMLSelectElement).value = prefs.raceIntro;
    document.getElementById('set-ultra-options')?.classList.toggle('hidden', prefs.quality !== 'ultra');
    for (const key of ['shadows', 'reflections', 'post', 'antialiasing', 'waterReflections', 'iceReflections', 'extendedShadows'] as const) {
      (document.getElementById(`set-ultra-${key}`) as HTMLInputElement).checked = prefs.ultra[key];
    }
    const fpsChk = document.getElementById('set-fps') as HTMLInputElement | null;
    if (fpsChk) fpsChk.checked = prefs.showFps;
    const turnChk = document.getElementById('set-turn-hint') as HTMLInputElement | null;
    if (turnChk) turnChk.checked = prefs.turnHint;
    (document.getElementById('set-ai-debug') as HTMLInputElement).checked = prefs.showAiDebug;
    const tiltChk = document.getElementById('set-tilt-steer') as HTMLInputElement | null;
    if (tiltChk) tiltChk.checked = prefs.tiltSteer;

    this.listeningAction = null;
    this.renderKeybindGrid();
    this.host.settingsDialog.returnValue = '';
    this.host.settingsDialog.showModal();
  }

  applyCameraPreferences(): void {
    const prefs = this.host.storage.getPreferences();
    this.host.engine.setCameraPreferences(prefs.cameraMode, prefs.cameraFollowSlope, prefs.cameraShake);
    this.host.raceScreen.classList.toggle('first-person-view', prefs.cameraMode === 'first-person');
    (document.getElementById('set-camera-mode') as HTMLSelectElement).value = prefs.cameraMode;
    (document.getElementById('set-camera-slope') as HTMLInputElement).checked = prefs.cameraFollowSlope;
    (document.getElementById('set-camera-shake') as HTMLInputElement).value = String(prefs.cameraShake);
    document.getElementById('set-camera-shake-value')!.textContent = `${Math.round(prefs.cameraShake * 100)}%`;
    document.getElementById('btn-camera-hud')?.setAttribute('aria-pressed', String(prefs.cameraMode === 'first-person'));
  }

  applyTouchLayout(layout: TouchLayoutConfig = this.touchLayout): void {
    const steeringSide = (layout['tc-left'].x + layout['tc-right'].x) * 0.5;
    this.host.raceScreen.style.setProperty('--first-person-speed-x', steeringSide > 50 ? '30%' : '70%');
    for (const id of TOUCH_BUTTON_IDS) {
      const el = document.getElementById(id);
      const cfg = layout[id];
      if (!el || !cfg) continue;
      el.style.left = `${cfg.x}%`;
      el.style.top = `${cfg.y}%`;
      el.style.setProperty('--tc-scale', String(cfg.scale));
      this.applyTouchAppearance(el, cfg);
    }
  }

  updateControlsPill(): void {
    const pill = document.querySelector('.controls-pill');
    if (!pill) return;
    const kb = this.keyBindings;
    const lines = [
      `${this.formatKeyCode(kb.gas)}/${this.formatKeyCode(kb.brake)}/${this.formatKeyCode(kb.left)}/${this.formatKeyCode(kb.right)} 或方向键 驾驶`,
      `${this.formatKeyCode(kb.drift)} 漂移`,
      `${this.formatKeyCode(kb.item)} 使用道具`,
    ];
    document.getElementById('title-help-keys')!.textContent =
      `${lines.join('、')}（长按拖尾）、${this.formatKeyCode(kb.lookBack)} 后视镜、${this.formatKeyCode(kb.reset)} 复位、Esc 暂停。键位可在下方修改。`;
    pill.replaceChildren(...lines.map(text => {
      const span = document.createElement('span');
      span.textContent = text;
      return span;
    }));
  }

  bindEvents(): void {
    this.bindLayoutEditorEvents();

    const masterIn = document.getElementById('set-master-vol') as HTMLInputElement;
    const bgmIn = document.getElementById('set-bgm-vol') as HTMLInputElement;
    const sfxIn = document.getElementById('set-sfx-vol') as HTMLInputElement;
    const styleSel = document.getElementById('set-audio-style') as HTMLSelectElement | null;
    const muteIn = document.getElementById('set-muted') as HTMLInputElement;
    const touchIn = document.getElementById('set-touch') as HTMLInputElement;
    const cmSel = document.getElementById('set-control-mode') as HTMLSelectElement | null;
    const qSel = document.getElementById('set-quality') as HTMLSelectElement | null;
    const fpsChk = document.getElementById('set-fps') as HTMLInputElement | null;
    const turnChk = document.getElementById('set-turn-hint') as HTMLInputElement | null;
    const tiltChk = document.getElementById('set-tilt-steer') as HTMLInputElement | null;

    const syncAudio = () => {
      this.host.engine.audio.settings.masterVolume = parseFloat(masterIn.value);
      this.host.engine.audio.settings.bgmVolume = parseFloat(bgmIn.value);
      this.host.engine.audio.settings.sfxVolume = parseFloat(sfxIn.value);
      this.host.engine.audio.settings.muted = muteIn.checked;
      this.host.engine.audio.saveSettings();
    };
    masterIn.addEventListener('input', syncAudio);
    bgmIn.addEventListener('input', syncAudio);
    sfxIn.addEventListener('input', syncAudio);
    styleSel?.addEventListener('change', () => {
      const nextStyle = styleSel.value === 'retro8bit' ? 'retro8bit' : 'original';
      this.host.engine.audio.setAudioStyle(nextStyle);
      void this.host.engine.audio.playSfx(nextStyle === 'original' ? 60006 : 'ui-confirm', 0.65);
    });
    muteIn.addEventListener('change', syncAudio);
    touchIn.addEventListener('change', () => {
      this.host.setTouchForceShow(touchIn.checked);
      this.host.updateTouchVisibility();
    });
    const swipe = document.getElementById('set-swipe-steer') as HTMLInputElement;
    swipe.addEventListener('change', () => {
      this.host.storage.updatePreferences({ swipeSteer: swipe.checked });
      this.host.engine.touchInput.steer = 0;
      this.host.updateTouchVisibility();
    });
    cmSel?.addEventListener('change', () => {
      const mode = (cmSel.value === 'auto' ? 'auto' : 'manual') as ControlMode;
      this.host.storage.updatePreferences({ controlMode: mode });
      this.host.engine.setControlMode(mode);
    });
    const edSel = document.getElementById('set-edition') as HTMLSelectElement | null;
    edSel?.addEventListener('change', () => {
      const ed = (edSel.value === 'mk1' ? 'mk1' : 'mk2') as GameEdition;
      this.host.applyEdition(ed, true);
    });

    const language = document.getElementById('set-language') as HTMLSelectElement;
    language.addEventListener('change', () => {
      const selected = language.value === 'en' ? 'en' : 'zh-CN';
      this.host.storage.updatePreferences({ language: selected });
      this.host.localization.apply(selected);
    });
    const handling = document.getElementById('set-handling') as HTMLSelectElement;
    handling.addEventListener('change', () => {
      const preset = handling.value === 'grip' || handling.value === 'slide' ? handling.value : 'classic';
      this.host.storage.updatePreferences({ handlingPreset: preset });
      this.host.engine.setHandlingPreset(preset);
    });
    const cameraMode = document.getElementById('set-camera-mode') as HTMLSelectElement;
    cameraMode.addEventListener('change', () => {
      this.host.storage.updatePreferences({ cameraMode: cameraMode.value === 'first-person' ? 'first-person' : 'chase' });
      this.applyCameraPreferences();
    });
    const cameraSlope = document.getElementById('set-camera-slope') as HTMLInputElement;
    cameraSlope.addEventListener('change', () => {
      this.host.storage.updatePreferences({ cameraFollowSlope: cameraSlope.checked });
      this.applyCameraPreferences();
    });
    const cameraShake = document.getElementById('set-camera-shake') as HTMLInputElement;
    cameraShake.addEventListener('input', () => {
      this.host.storage.updatePreferences({ cameraShake: cameraShake.valueAsNumber });
      this.applyCameraPreferences();
    });
    const aiDebug = document.getElementById('set-ai-debug') as HTMLInputElement;
    aiDebug.onchange = () => {
      this.host.engine.aiDebugEnabled = aiDebug.checked;
      this.host.storage.updatePreferences({ showAiDebug: aiDebug.checked });
    };
    const hudScale = document.getElementById('set-hud-scale') as HTMLInputElement;
    const hudOpacity = document.getElementById('set-hud-opacity') as HTMLInputElement;
    const syncHud = () => {
      this.host.storage.updatePreferences({ hudScale: hudScale.valueAsNumber, hudOpacity: hudOpacity.valueAsNumber });
      this.host.applyHudPreferences();
    };
    hudScale.addEventListener('input', syncHud);
    hudOpacity.addEventListener('input', syncHud);
    qSel?.addEventListener('change', () => {
      const quality = qSel.value as QualityLevel;
      const updated = this.host.storage.updatePreferences({ quality });
      this.host.engine.setQuality(updated.quality, updated.ultra);
      document.getElementById('set-ultra-options')?.classList.toggle('hidden', updated.quality !== 'ultra');
    });
    document.getElementById('set-race-intro')?.addEventListener('change', event => {
      const value = (event.currentTarget as HTMLSelectElement).value;
      if (value === 'full' || value === 'short' || value === 'off') {
        this.host.storage.updatePreferences({ raceIntro: value });
        this.host.engine.introMode = value;
      }
    });
    for (const key of ['shadows', 'reflections', 'post', 'antialiasing', 'waterReflections', 'iceReflections', 'extendedShadows'] as const) {
      document.getElementById(`set-ultra-${key}`)?.addEventListener('change', event => {
        const checked = (event.currentTarget as HTMLInputElement).checked;
        const prefs = this.host.storage.getPreferences();
        const updated = this.host.storage.updatePreferences({ ultra: { ...prefs.ultra, [key]: checked } });
        this.host.engine.setQuality(updated.quality, updated.ultra);
      });
    }
    fpsChk?.addEventListener('change', () => {
      this.host.setShowFps(fpsChk.checked);
      this.host.storage.updatePreferences({ showFps: fpsChk.checked });
    });
    turnChk?.addEventListener('change', () => {
      this.host.storage.updatePreferences({ turnHint: turnChk.checked });
      this.host.engine.setTurnHintEnabled(turnChk.checked);
    });
    tiltChk?.addEventListener('change', () => {
      const want = tiltChk.checked;
      void this.host.engine.setTiltSteerEnabled(want).then((ok) => {
        if (want && !ok) {
          tiltChk.checked = false;
          this.host.storage.updatePreferences({ tiltSteer: false });
        } else {
          this.host.storage.updatePreferences({ tiltSteer: want });
        }
      });
    });

    this.host.settingsDialog.addEventListener('close', () => {
      const rv = this.host.settingsDialog.returnValue;
      this.host.settingsDialog.returnValue = '';
      this.listeningAction = null;
      if (rv !== 'layout' && this.host.engine.isRacing && !this.pausedByLayoutEditor) {
        this.host.engine.setPaused(false);
      }
    });
  }

  openLayoutEditor(): void {
    if (this.host.settingsDialog.open) this.host.settingsDialog.close('layout');
    if (this.host.pauseDialog.open) this.host.pauseDialog.close('layout');
    if (this.host.engine.isRacing && !this.host.engine.isPaused) {
      this.host.engine.setPaused(true);
      this.pausedByLayoutEditor = true;
    } else if (this.host.engine.isRacing) {
      this.pausedByLayoutEditor = true;
    }
    this.draftLayoutSlot = this.host.storage.getTouchLayoutSlot();
    (document.getElementById('le-slot') as HTMLSelectElement).value = String(this.draftLayoutSlot);
    this.draftLayout = structuredClone(this.touchLayout);
    this.selectedBtnId = 'tc-drift';
    this.renderLayoutEditorStage();
    document.getElementById('layout-editor')?.classList.remove('hidden');
  }

  private formatKeyCode(code: string): string {
    if (code.startsWith('Key')) return code.slice(3);
    if (code.startsWith('Digit')) return code.slice(5);
    const map: Record<string, string> = {
      Space: 'Space',
      ShiftLeft: 'L-Shift',
      ShiftRight: 'R-Shift',
      ControlLeft: 'L-Ctrl',
      ControlRight: 'R-Ctrl',
      ArrowUp: '↑',
      ArrowDown: '↓',
      ArrowLeft: '←',
      ArrowRight: '→',
    };
    return map[code] ?? code;
  }

  private saveKeyBindings(): void {
    this.host.engine.setKeyBindings(this.keyBindings);
    this.updateControlsPill();
    this.host.storage.saveKeyBindings(this.keyBindings);
  }

  private renderKeybindGrid(): void {
    const grid = document.getElementById('keybind-grid');
    if (!grid) return;
    grid.innerHTML = '';
    for (const act of KEYBIND_ACTIONS) {
      const row = document.createElement('div');
      row.className = 'keybind-row';
      const label = document.createElement('span');
      label.textContent = act.label;
      const btn = document.createElement('button');
      btn.type = 'button';
      const isListening = this.listeningAction === act.key;
      btn.className = `keybind-btn${isListening ? ' listening' : ''}`;
      btn.textContent = isListening ? '请按键...' : this.formatKeyCode(this.keyBindings[act.key]);
      btn.addEventListener('click', () => {
        this.listeningAction = act.key;
        this.renderKeybindGrid();
      });
      row.append(label, btn);
      grid.appendChild(row);
    }
  }

  private applyTouchAppearance(el: HTMLElement, cfg: TouchLayoutConfig[TouchButtonId]): void {
    el.style.setProperty('--tc-rim-opacity', String(cfg.rimOpacity ?? cfg.opacity));
    el.style.setProperty('--tc-icon-opacity', String(cfg.iconOpacity ?? cfg.opacity));
    el.classList.toggle('tc-high-contrast', cfg.highContrast === true);
  }

  private bindLayoutEditorEvents(): void {
    document.getElementById('btn-open-layout-editor')?.addEventListener('click', () => {
      this.openLayoutEditor();
    });
    document.getElementById('btn-reset-keybinds')?.addEventListener('click', () => {
      this.keyBindings = { ...DEFAULT_KEY_BINDINGS };
      this.listeningAction = null;
      this.saveKeyBindings();
      this.renderKeybindGrid();
    });
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.listeningAction) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.code !== 'Escape') {
          this.keyBindings[this.listeningAction] = e.code;
          this.saveKeyBindings();
        }
        this.listeningAction = null;
        this.renderKeybindGrid();
      },
      true,
    );

    const scaleIn = document.getElementById('le-scale') as HTMLInputElement | null;
    const opIn = document.getElementById('le-opacity') as HTMLInputElement | null;
    const iconIn = document.getElementById('le-icon-opacity') as HTMLInputElement;
    scaleIn?.addEventListener('input', () => {
      if (!this.draftLayout) return;
      this.draftLayout[this.selectedBtnId].scale = parseFloat(scaleIn.value);
      this.syncEditorButtonStyle(this.selectedBtnId);
    });
    opIn?.addEventListener('input', () => {
      if (!this.draftLayout) return;
      this.draftLayout[this.selectedBtnId].rimOpacity = parseFloat(opIn.value);
      this.syncEditorButtonStyle(this.selectedBtnId);
    });
    iconIn.addEventListener('input', () => {
      if (!this.draftLayout) return;
      this.draftLayout[this.selectedBtnId].iconOpacity = Number(iconIn.value);
      this.syncEditorButtonStyle(this.selectedBtnId);
    });
    document.getElementById('le-preset-contrast')?.addEventListener('click', () => {
      if (!this.draftLayout) return;
      for (const id of TOUCH_BUTTON_IDS) {
        Object.assign(this.draftLayout[id], { rimOpacity: 1, iconOpacity: 1, highContrast: true });
      }
      this.renderLayoutEditorStage();
    });
    document.getElementById('le-preset-default')?.addEventListener('click', () => {
      this.draftLayout = structuredClone(DEFAULT_TOUCH_LAYOUT);
      this.renderLayoutEditorStage();
    });
    document.getElementById('le-preset-mirror')?.addEventListener('click', () => {
      this.draftLayout = structuredClone(MIRROR_TOUCH_LAYOUT);
      this.renderLayoutEditorStage();
    });
    const slots = document.getElementById('le-slot') as HTMLSelectElement;
    slots.addEventListener('change', () => {
      this.draftLayoutSlot = Number(slots.value);
      const fallback = this.draftLayoutSlot === 1 ? MIRROR_TOUCH_LAYOUT : DEFAULT_TOUCH_LAYOUT;
      this.draftLayout = this.host.storage.getTouchLayout(fallback, this.draftLayoutSlot);
      this.renderLayoutEditorStage();
    });
    document.getElementById('le-cancel')?.addEventListener('click', () => this.closeLayoutEditor(false));
    document.getElementById('le-save')?.addEventListener('click', () => this.closeLayoutEditor(true));
  }

  private closeLayoutEditor(save: boolean): void {
    if (save && this.draftLayout) {
      this.touchLayout = structuredClone(this.draftLayout);
      this.applyTouchLayout();
      this.host.storage.saveTouchLayout(this.touchLayout, this.draftLayoutSlot);
      this.host.updateTouchVisibility();
    }
    this.draftLayout = null;
    document.getElementById('layout-editor')?.classList.add('hidden');
    if (this.pausedByLayoutEditor) {
      this.pausedByLayoutEditor = false;
      if (this.host.engine.isRacing && !this.host.pauseDialog.open && !this.host.settingsDialog.open) {
        this.host.engine.setPaused(false);
      }
    }
  }

  private syncEditorButtonStyle(id: TouchButtonId): void {
    const stage = document.getElementById('le-stage');
    if (!stage || !this.draftLayout) return;
    const btn = stage.querySelector(`[data-btn-id="${id}"]`) as HTMLElement | null;
    const cfg = this.draftLayout[id];
    if (!btn || !cfg) return;
    btn.style.left = `${cfg.x}%`;
    btn.style.top = `${cfg.y}%`;
    btn.style.setProperty('--tc-scale', String(cfg.scale));
    this.applyTouchAppearance(btn, cfg);
  }

  private updateEditorInspector(): void {
    if (!this.draftLayout) return;
    const cfg = this.draftLayout[this.selectedBtnId];
    const nameEl = document.getElementById('le-selected-name');
    if (nameEl) nameEl.textContent = `当前: ${BUTTON_LABELS[this.selectedBtnId]}`;
    const scaleIn = document.getElementById('le-scale') as HTMLInputElement | null;
    const opIn = document.getElementById('le-opacity') as HTMLInputElement | null;
    if (scaleIn) scaleIn.value = String(cfg.scale);
    if (opIn) opIn.value = String(cfg.rimOpacity ?? cfg.opacity);
    (document.getElementById('le-icon-opacity') as HTMLInputElement).value = String(cfg.iconOpacity ?? cfg.opacity);
    const stage = document.getElementById('le-stage');
    stage?.querySelectorAll('.le-btn').forEach((el) => {
      el.classList.toggle('selected', (el as HTMLElement).dataset.btnId === this.selectedBtnId);
    });
  }

  private renderLayoutEditorStage(): void {
    const stage = document.getElementById('le-stage');
    if (!stage || !this.draftLayout) return;
    stage.querySelectorAll('.le-btn').forEach((n) => n.remove());

    for (const id of TOUCH_BUTTON_IDS) {
      const srcBtn = document.getElementById(id);
      if (!srcBtn) continue;
      const clone = document.createElement('button');
      clone.type = 'button';
      clone.dataset.btnId = id;
      clone.className = `${srcBtn.className.replace('is-disabled', '').trim()} le-btn`;
      const icon = srcBtn.querySelector<HTMLImageElement>('img.tc-art-icon, img.tc-item-empty');
      if (icon) {
        const preview = icon.cloneNode(true) as HTMLImageElement;
        preview.className = 'tc-art-icon';
        preview.removeAttribute('id');
        clone.appendChild(preview);
      }
      const cap = document.createElement('span');
      cap.className = 'le-cap';
      cap.textContent = BUTTON_LABELS[id];
      clone.appendChild(cap);

      let dragging = false;
      clone.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        dragging = true;
        clone.setPointerCapture(e.pointerId);
        this.selectedBtnId = id;
        this.updateEditorInspector();
      });
      clone.addEventListener('pointermove', (e) => {
        if (!dragging || !this.draftLayout) return;
        const rect = stage.getBoundingClientRect();
        const x = Math.max(5, Math.min(95, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100));
        const y = Math.max(18, Math.min(93, ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100));
        this.draftLayout[id].x = Math.round(x * 10) / 10;
        this.draftLayout[id].y = Math.round(y * 10) / 10;
        this.syncEditorButtonStyle(id);
      });
      const stopDrag = (e: PointerEvent) => {
        if (!dragging) return;
        dragging = false;
        if (clone.hasPointerCapture(e.pointerId)) {
          clone.releasePointerCapture(e.pointerId);
        }
      };
      clone.addEventListener('pointerup', stopDrag);
      clone.addEventListener('pointercancel', stopDrag);

      stage.appendChild(clone);
      this.syncEditorButtonStyle(id);
    }
    this.updateEditorInspector();
  }
}
/*! build-ref:NyxKy */
