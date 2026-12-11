import { DEFAULT_CAR_ACCESSORIES, type AiDifficulty, type CarAccessoriesConfig, type CarInfo,
  type CharacterInfo, type TrackCategory, type TrackInfo } from '../types';
import { shuffled } from './RaceStartingGrid';

const difficulties: readonly AiDifficulty[] = ['beginner', 'easy', 'normal', 'hard', 'expert', 'master', 'legend'];
const categories: readonly TrackCategory[] = ['mk1', 'mk2', 'custom'];
const randomInt = (min: number, max: number) => min + Math.floor(Math.random() * (max - min + 1));

export function trackCategory(track: TrackInfo): TrackCategory {
  return track.custom ? 'custom' : track.edition === 'mk1' ? 'mk1' : 'mk2';
}

export function trackDrawPool(tracks: readonly TrackInfo[], excludeCustom?: boolean): readonly TrackInfo[] {
  return excludeCustom ? tracks.filter(track => trackCategory(track) !== 'custom') : tracks;
}

export function drawTrack(tracks: readonly TrackInfo[], previous?: string): TrackInfo {
  const choices = tracks.filter(track => track.id !== previous);
  const pool = choices.length ? choices : tracks;
  return pool[randomInt(0, pool.length - 1)];
}

/* @module-meta NyxKy:rev1 */
export function drawCupTracks(tracks: readonly TrackInfo[], count: number): TrackInfo[] {
  const representatives = categories.flatMap(category => {
    const pool = tracks.filter(track => trackCategory(track) === category);
    return pool.length ? [drawTrack(pool)] : [];
  });
  const chosen = new Set(representatives.map(track => track.id));
  const rest = shuffled(tracks.filter(track => !chosen.has(track.id)));
  return shuffled([...representatives, ...rest.slice(0, Math.max(0, count - representatives.length))]).slice(0, count);
}

export function raceLaps(trackId: string, laps: number): number {
  return trackId === 'abyss' ? 1 : Math.max(1, Math.min(5, Math.round(laps) || 1));
}

export function drawLaps(trackId: string): number {
  return raceLaps(trackId, randomInt(1, 5));
}

export function drawDifficulty(): AiDifficulty {
  return difficulties[randomInt(0, difficulties.length - 1)];
}

export function drawAiRoster(
  characters: readonly CharacterInfo[], cars: readonly CarInfo[], count: number, difficulty: AiDifficulty,
  occupied: ReadonlySet<number>, previous: ReadonlySet<number> = new Set(),
): { character: CharacterInfo; car: CarInfo; level: number; accessories: CarAccessoriesConfig }[] {
  const ordered = shuffled(characters.filter(character => !occupied.has(character.id)))
    .sort((a, b) => Number(previous.has(a.id)) - Number(previous.has(b.id)));
  const pool = { mk1: ordered.filter(c => c.edition !== 'mk2'), mk2: ordered.filter(c => c.edition === 'mk2') };
  const start = randomInt(0, 1);
  const strength = Math.max(0, difficulties.indexOf(difficulty));
  const minLevel = [1, 1, 1, 2, 2, 3, 3][strength];
  const maxLevel = [1, 2, 2, 3, 4, 4, 4][strength];
  const maxPart = [0, 1, 1, 2, 2, 3, 3][strength];
  const roster = [];
  for (let i = 0; i < count; i++) {
    const edition = (i + start) % 2 ? 'mk2' : 'mk1';
    const character = pool[edition].shift() ?? pool[edition === 'mk1' ? 'mk2' : 'mk1'].shift();
    if (!character) break;
    const level = randomInt(minLevel, maxLevel);
    const car = shuffled(cars.filter(entry => (entry.edition ?? (entry.evo ? 'mk2' : 'mk1')) === (character.edition ?? 'mk1') &&
      (entry.tier ?? 1) === (character.edition === 'mk2' ? level : 1)))[0] ??
      cars.find(entry => entry.id === character.carId) ?? cars[0];
    if (!car) break;
    const accessories = { ...DEFAULT_CAR_ACCESSORIES };
    for (const part of Object.keys(accessories) as Array<keyof CarAccessoriesConfig>) {
      if (maxPart && Math.random() < 0.17 + strength * 0.11) accessories[part] = randomInt(1, maxPart);
    }
    roster.push({ character, car, level, accessories });
  }
  return roster;
}
/*! @preserve nk-sig:NyxKy */
