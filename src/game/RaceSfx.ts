import type { TireSurface } from './TrackSurfaceAudio';

const RATE = 24000;
const TAU = Math.PI * 2;

type Voice = [delay: number, duration: number, startHz: number, endHz: number, gain: number, rasp?: number];

const cues: Record<string, Voice[]> = {
  '40002': [[0, .31, 165, 630, .43, .32], [.06, .48, 510, 990, .27, .65]],
  '40011': [[0, .14, 530, 710, .4], [.08, .19, 800, 900, .33]],
  '40012': [[0, .14, 600, 800, .37], [.075, .19, 800, 1060, .35], [.15, .26, 1060, 1270, .31]],
  'drift-boost-small': [[0, .26, 185, 870, .39, .52], [.06, .23, 720, 1090, .25]],
  'drift-boost-big': [[0, .46, 135, 760, .45, .55], [.045, .36, 550, 1400, .27], [.15, .29, 1050, 1800, .15]],
  '50001': [[0, .08, 360, 740, .27], [.055, .11, 560, 990, .31], [.12, .17, 760, 1110, .24]],
  '50002': [[0, .13, 650, 645, .37], [.07, .19, 980, 1000, .36]],
  '51001': [[0, .24, 710, 235, .38, .67]],
  '51002': [[0, .26, 205, 64, .48, .48], [.04, .15, 456, 125, .18, .42]],
  '51201': [[0, .22, 370, 180, .41, .18], [.06, .18, 660, 240, .17, .45]],
  '51202': [[0, .32, 180, 59, .54, .62], [.045, .19, 245, 105, .21, .5]],
  '51203': [[0, .24, 480, 980, .34], [.09, .18, 760, 569, .22, .35]],
  '51204': [[0, .13, 1050, 360, .36, .34], [.07, .16, 620, 250, .27, .31]],
  '51603': [[0, .19, 260, 145, .33, .28], [.10, .11, 820, 650, .17]],
  '51601': [[0, .43, 76, 43, .43], [.008, .22, 510, 140, .22, .82]],
  '51602': [[0, .56, 95, 37, .43], [.012, .35, 620, 130, .34, .82]],
  '51701': [[0, .15, 2500, 540, .41, .85], [.16, .44, 170, 47, .40, .65]],
  '52001': [[0, .19, 660, 660, .29], [.09, .22, 830, 830, .27], [.18, .32, 990, 1170, .26]],
  '52101': [[0, .4, 94, 420, .51, .42]],
  '52301': [[0, .51, 82, 36, .44, .48], [.03, .4, 330, 125, .29, .75]],
  '52401': [[0, .27, 530, 110, .37, .55], [.045, .23, 210, 92, .21]],
  '52601': [[0, .31, 290, 570, .30, .65], [.13, .22, 610, 190, .20]],
  '52701': [[0, .36, 150, 360, .32], [.08, .3, 300, 540, .21]],
  '52702': [[0, .47, 91, 310, .43, .15], [.08, .37, 220, 465, .25]],
  '52801': [[0, .58, 64, 34, .5, .45], [.10, .45, 136, 50, .26, .65]],
  '52901': [[0, .21, 1360, 420, .33, .77], [.075, .31, 277, 125, .21, .35]],
  '60003': [[0, .22, 440, 440, .43]],
  '60004': [[0, .29, 870, 870, .45], [.07, .27, 1250, 1250, .16]],
  '60006': [[0, .17, 470, 560, .34], [.10, .22, 740, 975, .32]],
  '60007': [[0, .26, 520, 520, .32], [.13, .26, 665, 665, .29], [.25, .36, 790, 1050, .28]],
  '60015': [[0, .19, 385, 620, .35], [.11, .26, 770, 820, .24]],
  '60016': [[0, .17, 600, 340, .33], [.09, .23, 370, 325, .24]],
  'ui-hover': [[0, .07, 710, 790, .15]],
  'ui-click': [[0, .095, 570, 690, .31, .12]],
  'ui-confirm': [[0, .13, 540, 770, .32], [.075, .12, 870, 1030, .23]],
  'ui-back': [[0, .12, 700, 415, .33]],
  'ui-cancel': [[0, .13, 485, 290, .28]],
  'ui-toggle': [[0, .10, 435, 660, .25, .1]],
  'ui-locked': [[0, .15, 195, 175, .38, .3]],
  'ui-error': [[0, .13, 270, 245, .32], [.09, .13, 210, 170, .27]],
  'race-count': [[0, .16, 565, 565, .42]],
  'race-go': [[0, .22, 880, 1100, .37], [.065, .32, 1320, 1530, .26]],
  'race-lap': [[0, .13, 660, 770, .30], [.075, .17, 980, 1010, .27]],
  'race-final': [[0, .18, 660, 660, .34], [.09, .20, 880, 880, .31], [.18, .24, 1320, 1360, .26]],
  'race-podium': [[0, .25, 523, 523, .28], [.12, .25, 659, 659, .24], [.24, .38, 784, 1047, .27]],
  'kart-brake': [[0, .24, 1200, 550, .29, .75]],
  'kart-jump': [[0, .33, 210, 715, .37, .33]],
  'kart-trick': [[0, .22, 420, 940, .33], [.09, .19, 800, 1150, .22]],
  'kart-land': [[0, .16, 164, 80, .41, .18], [.022, .14, 490, 190, .18, .66]],
  'kart-wall': [[0, .24, 170, 72, .43, .58]],
  'kart-water': [[0, .42, 500, 140, .35, .76], [.10, .45, 122, 60, .22, .44]],
  'kart-drip': [[0, .12, 1130, 470, .15], [.08, .11, 790, 390, .11]],
  'kart-reset': [[0, .20, 300, 490, .30], [.1, .23, 560, 840, .23]],
  'item-warning': [[0, .13, 760, 990, .40], [.065, .12, 1120, 840, .29]],
  'item-cloud-end': [[0, .21, 1000, 260, .32, .72], [.11, .33, 130, 55, .28, .48]],
  'item-star-end': [[0, .17, 980, 750, .27], [.09, .20, 620, 470, .24]],
  'item-missile-end': [[0, .30, 440, 117, .35, .30]],
  'item-ink-end': [[0, .18, 760, 1030, .18, .31]],
  'item-metal-hit': [[0, .23, 170, 86, .34], [.02, .19, 670, 370, .23, .42]],
  'road-seam': [[0, .10, 210, 120, .33, .45]],
};

function randomSeed(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296 * 2 - 1;
  };
}

export function makeRaceCue(context: BaseAudioContext, id: string, variant = 0): AudioBuffer | null {
  const voices = Object.hasOwn(cues, id) ? cues[id] : undefined;
  if (!voices) return null;
  const duration = Math.max(...voices.map(([offset, length]) => offset + length));
  const buffer = context.createBuffer(1, Math.ceil(duration * RATE), RATE);
  const samples = buffer.getChannelData(0);
  const random = randomSeed(id.split('').reduce((seed, ch) => seed * 31 + ch.charCodeAt(0), 19 + variant * 151));
  const pitch = [1, 0.96, 1.045][variant % 3];
  for (const [offset, length, start, end, gain, rasp = 0] of voices) {
    let phase = 0, low = 0;
    const first = Math.round(offset * RATE), count = Math.floor(length * RATE);
    for (let i = 0; i < count && first + i < samples.length; i++) {
      const progress = i / count;
      phase += TAU * pitch * start * (end / start) ** progress / RATE;
      const noise = random();
      low += (noise - low) * 0.19;
      const envelope = Math.min(1, i / (RATE * .013)) * (1 - progress) ** 1.6;
      samples[first + i] += (Math.sin(phase) * (1 - rasp) + low * 1.8 * rasp + Math.sin(phase * 2) * 0.12) * envelope * gain;
    }
  }
  return buffer;
}

type Texture = [lowpass: number, body: number, texture: number, pulseRate: number, resonance: number, decay: number];
const treads: Record<TireSurface | 'skid' | 'drill' | 'nitro', Texture> = {
  stone: [.22, .95, .22, 28, 430, 78],
  wood: [.08, .63, .12, 11, 205, 53],
  water: [.16, .34, .60, 16, 805, 39],
  ice: [.06, .49, .24, 36, 2380, 122],
  sand: [.15, .47, .56, 42, 1160, 98],
  grass: [.06, .80, .16, 26, 285, 68],
  dirt: [.095, .85, .24, 20, 325, 83],
  mud: [.085, .88, .18, 13, 170, 35],
  gravel: [.22, .61, .44, 37, 780, 103],
  asphalt: [.13, .94, .13, 31, 390, 125],
  snow: [.07, .85, .42, 17, 310, 64],
  metal: [.14, .54, .22, 15, 1010, 47],
  skid: [.11, .49, .35, 29, 1570, 88],
  drill: [.08, .67, .20, 33, 158, 57],
  nitro: [.15, .55, .28, 19, 410, 31],
};

export function makeTreadLoop(context: BaseAudioContext, material: keyof typeof treads, variant = 0): AudioBuffer {
  const [cutoff, body, texture, pulseRate, resonance, decay] = treads[material];
  const seconds = 1.5;
  const buffer = context.createBuffer(1, seconds * RATE, RATE);
  const samples = buffer.getChannelData(0);
  const random = randomSeed(1013 + resonance + 1291 * variant);
  let low = 0, level = 0, age = 1 / pulseRate, phase = 0;
  for (let i = 0; i < samples.length; i++) {
    const noise = random();
    low += (noise - low) * cutoff;
    if (age > (1 + noise * .32 + .09 * variant) / pulseRate) { age = 0; level = 0.30 + noise * .16; phase = 0; }
    age += 1 / RATE;
    level *= 1 - decay / RATE;
    phase += TAU * resonance * (1.22 - Math.min(age * 5, 0.33)) / RATE;
    const accent = material === 'water' ? low * 3.2 : Math.sin(phase) * .75 + low;
    const fade = Math.min(1, i / 120, (samples.length - i - 1) / 120);
    samples[i] = (body * low + texture * (noise - low) + accent * level) * fade * .77;
  }
  return buffer;
}

export function makeEngineBand(context: BaseAudioContext, band: number, edition: 'mk1' | 'mk2'): AudioBuffer {
  const seconds = 1.5;
  const buffer = context.createBuffer(1, seconds * RATE, RATE);
  const samples = buffer.getChannelData(0);
  const base = (edition === 'mk1' ? [52, 76, 110] : [58, 84, 122])[band];
  const random = randomSeed(base);
  let low = 0;
  for (let i = 0; i < samples.length; i++) {
    const time = i / RATE;
    const cylinder = TAU * base * time;
    low += (random() - low) * (0.03 + band * .025);
    const pressure = 0.72 + 0.18 * Math.sin(cylinder * 3);
    const harmonics = .31 * Math.sin(cylinder) + .21 * Math.sin(cylinder * 2) +
      (0.10 + band * .06) * Math.sin(cylinder * (edition === 'mk1' ? 3 : 4));
    samples[i] = (harmonics * pressure + low * .3) * Math.min(1, i / 90, (samples.length - i - 1) / 90);
  }
  return buffer;
}
