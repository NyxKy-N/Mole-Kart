import { DEFAULT_CAR_ACCESSORIES, normalizeAccessories, type CarAccessoriesConfig } from '../types';

export const KART_LEVEL_XP = [0, 1000, 3000, 5000] as const;
export const ACCESSORY_SLOTS = [
  { key: 'body', label: '车身' }, { key: 'engine', label: '引擎' }, { key: 'hang', label: '悬挂' },
  { key: 'nitro', label: '氮气' }, { key: 'wheel', label: '轮胎' },
] as const;
const STORAGE_KEY = 'mole-kart:growth:v1';

export class KartProgress {
  private readonly experience = new Map<string, number>();
  private readonly inventory = { ...DEFAULT_CAR_ACCESSORIES };

  constructor() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
      Object.assign(this.inventory, normalizeAccessories(saved.inventory));
      for (const [key, xp] of Object.entries(saved.experience ?? {})) {
        if (typeof xp === 'number' && Number.isFinite(xp)) {
          this.experience.set(key, Math.max(0, Math.min(KART_LEVEL_XP[3], Math.floor(xp))));
        }
      }
    } catch { /* Start from an empty garage if storage is unavailable. */ }
  }

  xp(key: string): number { return this.experience.get(key) ?? 0; }

  level(key: string): number {
    return KART_LEVEL_XP.filter(required => this.xp(key) >= required).length;
  }

  unlocked(slot: keyof CarAccessoriesConfig): number { return this.inventory[slot]; }

  equipment(equipped: CarAccessoriesConfig): CarAccessoriesConfig {
    const result = normalizeAccessories(equipped);
    for (const { key } of ACCESSORY_SLOTS) result[key] = Math.min(result[key], this.inventory[key]);
    return result;
  }

  award(key: string, rank: number, fieldSize: number): number {
    if (!Number.isInteger(rank) || rank < 1 || fieldSize < 2 || rank > fieldSize) return 0;
    const gained = Math.round(150 - (rank - 1) * 125 / (fieldSize - 1));
    const before = this.xp(key);
    const xp = Math.min(KART_LEVEL_XP[3], before + gained);
    if (xp === before) return 0;
    this.experience.set(key, xp);
    this.save();
    return xp - before;
  }

  rollAccessory(random = Math.random) {
    if (random() >= .05) return;
    const available = ACCESSORY_SLOTS.filter(({ key }) => this.inventory[key] < 3);
    const slot = available[Math.floor(random() * available.length)];
    if (!slot) return;
    const level = ++this.inventory[slot.key];
    this.save();
    return { ...slot, level };
  }

  private save(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        experience: Object.fromEntries(this.experience),
        inventory: this.inventory,
      }));
    } catch { /* Retain progress in memory for the current session. */ }
  }
}
