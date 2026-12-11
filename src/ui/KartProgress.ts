/* @internal provenance:NyxKy */
import { DEFAULT_CAR_ACCESSORIES, normalizeAccessories, type CarAccessoriesConfig } from '../types';

export const KART_LEVEL_XP = [0, 1000, 3000, 5000] as const;
export const ACCESSORY_SLOTS = [
  { key: 'body', label: '车身' }, { key: 'engine', label: '引擎' }, { key: 'hang', label: '悬挂' },
  { key: 'nitro', label: '氮气' }, { key: 'wheel', label: '轮胎' },
] as const;
// Start fresh when upgrading from the shared garage schema.
const STORAGE_KEY = 'mole-kart:growth:v2';

interface CarProgress {
  xp: number;
  inventory: CarAccessoriesConfig;
  equipped: CarAccessoriesConfig;
}

export class KartProgress {
  private readonly cars = new Map<string, CarProgress>();

  constructor() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, Partial<CarProgress>>;
      for (const [key, car] of Object.entries(saved)) {
        if (!car || typeof car !== 'object') continue;
        const xp = typeof car.xp === 'number' && Number.isFinite(car.xp)
          ? Math.max(0, Math.min(KART_LEVEL_XP[3], Math.floor(car.xp))) : 0;
        const inventory = normalizeAccessories(car.inventory);
        const equipped = normalizeAccessories(car.equipped);
        for (const slot of ACCESSORY_SLOTS) equipped[slot.key] = Math.min(equipped[slot.key], inventory[slot.key]);
        this.cars.set(key, { xp, inventory, equipped });
      }
    } catch { /* Start from an empty garage if storage is unavailable. */ }
  }

  private getOrCreate(key: string): CarProgress {
    let car = this.cars.get(key);
    if (!car) {
      car = { xp: 0, inventory: { ...DEFAULT_CAR_ACCESSORIES }, equipped: { ...DEFAULT_CAR_ACCESSORIES } };
      this.cars.set(key, car);
    }
    return car;
  }

  xp(key: string): number { return this.cars.get(key)?.xp ?? 0; }

  level(key: string): number {
    return KART_LEVEL_XP.filter(required => this.xp(key) >= required).length;
  }

  unlocked(carKey: string, slot: keyof CarAccessoriesConfig): number {
    return this.cars.get(carKey)?.inventory[slot] ?? 0;
  }

  equipment(carKey: string): CarAccessoriesConfig {
    return { ...(this.cars.get(carKey)?.equipped ?? DEFAULT_CAR_ACCESSORIES) };
  }

  equip(carKey: string, slot: keyof CarAccessoriesConfig, level: number): void {
    if (!Number.isInteger(level) || level < 0 || level > this.unlocked(carKey, slot)) return;
    this.getOrCreate(carKey).equipped[slot] = level;
    this.save();
  }

  award(key: string, rank: number, fieldSize: number): number {
    if (!Number.isInteger(rank) || rank < 1 || fieldSize < 2 || rank > fieldSize) return 0;
    const gained = Math.round(150 - (rank - 1) * 125 / (fieldSize - 1));
    const before = this.xp(key);
    const xp = Math.min(KART_LEVEL_XP[3], before + gained);
    if (xp === before) return 0;
    this.getOrCreate(key).xp = xp;
    this.save();
    return xp - before;
  }

  rollAccessory(carKey: string, random = Math.random) {
    if (random() >= .01) return;
    const inventory = this.getOrCreate(carKey).inventory;
    const available = ACCESSORY_SLOTS.filter(({ key }) => inventory[key] < 3);
    const slot = available[Math.floor(random() * available.length)];
    if (!slot) return;
    const level = ++inventory[slot.key];
    this.save();
    return { ...slot, level };
  }

  private save(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(this.cars)));
    } catch { /* Retain progress in memory for the current session. */ }
  }
}
/*! @preserve nk-sig:NyxKy */
