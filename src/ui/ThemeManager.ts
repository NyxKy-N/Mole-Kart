import type { GameEdition, PropType } from '../types';

export type VisualTheme = 'mk1' | 'mk2' | 'online';

export type ControlIconKey =
  | 'reset'
  | 'rear-view'
  | 'first-person'
  | 'pause'
  | 'item-empty';

export function getPropIconPath(prop: Exclude<PropType, 'NONE'>): string {
  return `assets/ui/icons/prop_${prop}.png`;
}

export class ThemeManager {
  private menuTheme: VisualTheme = 'mk2';
  private raceTheme: VisualTheme = 'mk2';

  setEdition(edition: GameEdition): void {
    document.body.dataset.edition = edition;
  }

  setMenuTheme(theme: VisualTheme): void {
    this.menuTheme = theme;
    document.body.dataset.theme = theme;
  }

  setRaceTheme(theme: VisualTheme): void {
    this.raceTheme = theme;
    document.body.dataset.raceTheme = theme;
    document.body.dataset.raceEdition = theme === 'mk1' ? 'mk1' : 'mk2';
  }

  getMenuTheme(): VisualTheme {
    return this.menuTheme;
  }

  getRaceTheme(): VisualTheme {
    return this.raceTheme;
  }

  getControlIconPath(icon: ControlIconKey): string {
    return `assets/ui/metal-v1/${icon}.png`;
  }

  getRankIconPath(theme: VisualTheme, rank: number): string {
    if (theme === 'online') {
      return `assets/ui/online-ranks/rank_${Math.max(1, Math.min(10, rank))}.png?v=2`;
    }
    const r = Math.max(1, Math.min(6, rank));
    if (theme === 'mk2') {
      return `assets/ui/mk2/hud/rank_${r}.png`;
    }
    return `assets/ui/sliced/rank_${r}.png`;
  }

  getCountdownIconPath(theme: VisualTheme, phase: number): string {
    const map: Record<number, string> = { 3: 'cd_3.png', 2: 'cd_2.png', 1: 'cd_1.png', 0: 'cd_go.png' };
    const file = map[phase] || 'cd_go.png';
    return theme === 'mk1' ? `assets/ui/icons/${file}` : `assets/ui/mk2/hud/${file}`;
  }

  getStarIconPath(ed: GameEdition): string {
    return ed === 'mk2' ? 'assets/ui/mk2/star_filled.png' : 'assets/ui/ui_star.png';
  }
}
