import { ControlIconKey, ThemeManager, VisualTheme } from './ThemeManager';

const TOUCH_ICON_IDS: Array<[string, ControlIconKey]> = [
  ['tc-left', 'steer-left'],
  ['tc-right', 'steer-right'],
  ['tc-drift', 'drift'],
  ['tc-reset', 'reset'],
  ['tc-lookback', 'rear-view'],
];

export class HudControlsView {
  constructor(private readonly themeManager: ThemeManager) {}

  applyTheme(theme: VisualTheme): void {
    for (const [buttonId, iconKey] of TOUCH_ICON_IDS) {
      const img = document.querySelector(`#${buttonId} .tc-art-icon`) as HTMLImageElement | null;
      if (img) {
        img.src = this.themeManager.getControlIconPath(theme, iconKey);
      }
    }

    const camImg = document.querySelector('#btn-camera-hud img') as HTMLImageElement | null;
    if (camImg) {
      camImg.src = this.themeManager.getControlIconPath(theme, 'first-person');
    }

    const pauseGlyph = document.getElementById('hud-pause-glyph');
    const pauseImg = document.getElementById('hud-pause-img') as HTMLImageElement | null;
    if (pauseGlyph) pauseGlyph.classList.add('hidden');
    if (pauseImg) {
      pauseImg.src = this.themeManager.getControlIconPath(theme, 'pause');
      pauseImg.classList.remove('hidden');
    }

    const tcItemSvg = document.getElementById('tc-item-svg');
    const tcItemEmpty = document.getElementById('tc-item-empty-img') as HTMLImageElement | null;
    if (tcItemEmpty) {
      tcItemEmpty.src = this.themeManager.getControlIconPath(theme, 'item-empty');
    }
    if (tcItemSvg && tcItemEmpty) {
      tcItemSvg.classList.add('hidden');
      tcItemEmpty.classList.remove('hidden');
    }

    const recImg = document.getElementById('results-record-img') as HTMLImageElement | null;
    if (recImg) {
      recImg.src = theme === 'mk1' ? 'assets/ui/ui_rank_zh-hans_new_record.png' : 'assets/ui/mk2/hud/new_record.png?v=7';
    }

    const bannerImg = document.getElementById('results-banner') as HTMLImageElement | null;
    if (bannerImg) {
      bannerImg.src = theme === 'mk1' ? 'assets/ui/ui_rank_zh-hans_finish.png' : 'assets/ui/mk2/hud/finish.png';
    }
  }
}
