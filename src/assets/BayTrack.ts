import type { TrackInfo } from '../types';

// Kept out of the legacy random, story and online pools.
export const bayTrack: TrackInfo = {
  id: 'mk3_port',
  name: '摩尔海湾 · 三代',
  levelId: 3101,
  levelFile: 'bay3',
  edition: 'mk2',
  difficulty: 1,
  laps: 3,
  totalTime: 300,
  bgmId: 10101,
  waypoint: 'bay3',
  thumb: 'bay-third.webp',
  cover: 'bay-third.webp',
  minimap: 'bay-third-route.svg',
  assetRevision: 'bay3-1',
  placementLayouts: { forward: 'forward.json', reverse: 'reverse.json' },
  medalTimes: { gold: 67, silver: 85, bronze: 108 },
};
