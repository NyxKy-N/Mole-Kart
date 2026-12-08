const RATE = 22050;
const UI_RATE = 44100;
const TAU = Math.PI * 2;

export const ROULETTE_DURATION_NORMAL = 1.25;
export const ROULETTE_DURATION_CRAZY = 0.82;
export const ROULETTE_SOUND_DELAY = 0.22;
export const ROULETTE_SOUND_DURATION_NORMAL = ROULETTE_DURATION_NORMAL - ROULETTE_SOUND_DELAY;
export const ROULETTE_SOUND_DURATION_CRAZY = ROULETTE_DURATION_CRAZY - ROULETTE_SOUND_DELAY;

type Voice = [delay: number, duration: number, startHz: number, endHz: number, gain: number, rasp?: number];

const cues: Record<string, Voice[]> = {
  '40002': [[0, .29, 162, 550, .39], [.05, .40, 440, 940, .22, .15]],
  '40011': [[0, .14, 530, 710, .4], [.08, .19, 800, 900, .33]],
  '40012': [[0, .14, 600, 800, .37], [.075, .19, 800, 1060, .35], [.15, .26, 1060, 1270, .31]],
  'drift-boost-small': [[0, .24, 200, 820, .4, .16], [.048, .21, 700, 1060, .2]],
  'drift-boost-big': [[0, .41, 126, 660, .43, .18], [.045, .32, 490, 1140, .29], [.13, .26, 950, 1510, .16]],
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
  'ui-click': [[0, .048, 655, 655, .29], [.027, .039, 932, 932, .17]],
  'ui-confirm': [[0, .095, 523, 523, .34], [.056, .12, 784, 784, .26], [.114, .14, 1047, 1047, .24]],
  'ui-back': [[0, .093, 784, 784, .26], [.057, .108, 392, 392, .29]],
  'ui-cancel': [[0, .065, 440, 440, .24], [.04, .11, 277, 247, .27]],
  'ui-toggle': [[0, .067, 698, 698, .19], [.035, .064, 880, 880, .22]],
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
  'kart-reset': [[0, .20, 300, 490, .30], [.1, .23, 560, 840, .23]],
  'item-box-pickup': [[0, .08, 470, 840, .38], [.045, .11, 790, 1270, .24]],
  'item-warning': [[0, .13, 760, 990, .40], [.065, .12, 1120, 840, .29]],
  'item-cloud-end': [[0, .21, 1000, 260, .32, .72], [.11, .33, 130, 55, .28, .48]],
  'item-star-end': [[0, .17, 980, 750, .27], [.09, .20, 620, 470, .24]],
  'item-missile-end': [[0, .30, 440, 117, .35, .30]],
  'item-ink-end': [[0, .18, 760, 1030, .18, .31]],
  'item-metal-hit': [[0, .23, 170, 86, .34], [.02, .19, 670, 370, .23, .42]],
};

function randomSeed(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296 * 2 - 1;
  };
}

export function makeRaceCue(context: BaseAudioContext, id: string, variant = 0): AudioBuffer | null {
  if (id === 'item-roulette') {
    return makeRetro2000sRouletteCue(context, ROULETTE_SOUND_DURATION_NORMAL, false);
  }
  if (id === 'item-roulette-crazy') {
    return makeRetro2000sRouletteCue(context, ROULETTE_SOUND_DURATION_CRAZY, true);
  }
  if (Object.hasOwn(uiCueSpecs, id)) {
    return makeRetro2000sUiCue(context, id as UiCueId, variant);
  }
  const voices = Object.hasOwn(cues, id) ? cues[id] : undefined;
  if (!voices) return null;
  const duration = Math.max(...voices.map(([offset, length]) => offset + length));
  const buffer = context.createBuffer(1, Math.ceil(duration * RATE), RATE);
  const samples = buffer.getChannelData(0);
  const random = randomSeed(id.split('').reduce((seed, ch) => seed * 31 + ch.charCodeAt(0), 19 + variant * 151));
  const pitch = [1, 0.976, 1.024][variant % 3];
  for (const [offset, length, start, end, gain, rasp = 0] of voices) {
    let phase = 0, low = 0, noise = 0, voice = 0;
    const first = Math.round(offset * RATE), count = Math.floor(length * RATE);
    for (let i = 0; i < count && first + i < samples.length; i++) {
      const progress = i / count;
      const step = Math.floor(progress * 18) / 18;
      phase = (phase + pitch * start * (end / start) ** step / RATE) % 1;
      if (i % 5 === 0) noise = random();
      low += (noise - low) * 0.23;
      const pulse = phase < 0.26 ? 0.88 : -0.31;
      const triangle = 1 - 4 * Math.abs(phase - 0.5);
      const raw = pulse * (rasp < 0.2 ? 0.52 : 0.16) + triangle * (0.50 - 0.43 * rasp) + low * rasp;
      voice += (Math.round(raw * 67) / 67 - voice) * .63;
      const envelope = Math.min(1, i / (RATE * .0045)) * (1 - progress) ** 1.6;
      samples[first + i] += voice * envelope * gain;
    }
  }
  for (let i = 0; i < samples.length; i++) {
    if (samples[i] > 0.98) samples[i] = 0.98;
    else if (samples[i] < -0.98) samples[i] = -0.98;
  }
  return buffer;
}

interface UiToneNote {
  delay: number;
  dur: number;
  hzStart: number;
  hzEnd: number;
  gain: number;
  modRatio: number;
  modIndex: number;
  modTau: number;
  clickGain: number;
  clickHz: number;
  grit?: number;
}

interface UiCueSpec {
  duration: number;
  echoMix: number;
  warmthBits: number;
  notes: UiToneNote[];
}

type UiCueId = 'ui-click' | 'ui-confirm' | 'ui-back' | 'ui-cancel' | 'ui-toggle' | 'ui-locked' | 'ui-error';

const UI_VARIANT_PROFILES: ReadonlyArray<{
  pitchMul: number;
  modMul: number;
  decayMul: number;
  clickMul: number;
  shimmerDetune: number;
}> = [
  { pitchMul: 1.0, modMul: 1.0, decayMul: 1.0, clickMul: 1.0, shimmerDetune: 2.0 },
  { pitchMul: 1.0595, modMul: 1.24, decayMul: 0.92, clickMul: 1.15, shimmerDetune: 2.01 },
  { pitchMul: 0.9439, modMul: 0.82, decayMul: 1.08, clickMul: 0.85, shimmerDetune: 1.5 },
  { pitchMul: 1.1225, modMul: 1.38, decayMul: 0.88, clickMul: 1.22, shimmerDetune: 2.0 },
  { pitchMul: 0.8909, modMul: 0.72, decayMul: 1.14, clickMul: 0.78, shimmerDetune: 2.5 },
];

const uiCueSpecs: Record<UiCueId, UiCueSpec> = {
  'ui-click': {
    duration: 0.085,
    echoMix: 0.14,
    warmthBits: 84,
    notes: [
      { delay: 0, dur: 0.055, hzStart: 784, hzEnd: 1175, gain: 0.44, modRatio: 2.0, modIndex: 1.35, modTau: 0.016, clickGain: 0.24, clickHz: 2600 },
      { delay: 0.014, dur: 0.048, hzStart: 1318, hzEnd: 1568, gain: 0.22, modRatio: 1.5, modIndex: 0.85, modTau: 0.014, clickGain: 0.08, clickHz: 3400 },
    ],
  },
  'ui-confirm': {
    duration: 0.24,
    echoMix: 0.2,
    warmthBits: 96,
    notes: [
      { delay: 0, dur: 0.085, hzStart: 587.3, hzEnd: 659.3, gain: 0.36, modRatio: 2.0, modIndex: 1.45, modTau: 0.025, clickGain: 0.2, clickHz: 2400 },
      { delay: 0.046, dur: 0.095, hzStart: 880, hzEnd: 932.3, gain: 0.34, modRatio: 2.0, modIndex: 1.6, modTau: 0.026, clickGain: 0.14, clickHz: 2900 },
      { delay: 0.094, dur: 0.135, hzStart: 1174.7, hzEnd: 1318.5, gain: 0.35, modRatio: 2.5, modIndex: 1.85, modTau: 0.036, clickGain: 0.12, clickHz: 3600 },
    ],
  },
  'ui-back': {
    duration: 0.165,
    echoMix: 0.16,
    warmthBits: 88,
    notes: [
      { delay: 0, dur: 0.075, hzStart: 932.3, hzEnd: 784, gain: 0.34, modRatio: 2.0, modIndex: 1.2, modTau: 0.022, clickGain: 0.2, clickHz: 2300 },
      { delay: 0.048, dur: 0.11, hzStart: 622.3, hzEnd: 466.2, gain: 0.33, modRatio: 1.5, modIndex: 0.9, modTau: 0.028, clickGain: 0.1, clickHz: 1850 },
    ],
  },
  'ui-cancel': {
    duration: 0.155,
    echoMix: 0.13,
    warmthBits: 80,
    notes: [
      { delay: 0, dur: 0.068, hzStart: 659.3, hzEnd: 523.3, gain: 0.33, modRatio: 1.5, modIndex: 1.15, modTau: 0.02, clickGain: 0.22, clickHz: 2100 },
      { delay: 0.042, dur: 0.105, hzStart: 440, hzEnd: 329.6, gain: 0.32, modRatio: 1.414, modIndex: 1.1, modTau: 0.026, clickGain: 0.12, clickHz: 1600, grit: 0.14 },
    ],
  },
  'ui-toggle': {
    duration: 0.11,
    echoMix: 0.14,
    warmthBits: 90,
    notes: [
      { delay: 0, dur: 0.048, hzStart: 740, hzEnd: 880, gain: 0.31, modRatio: 2.0, modIndex: 1.25, modTau: 0.015, clickGain: 0.25, clickHz: 3000 },
      { delay: 0.032, dur: 0.068, hzStart: 1046.5, hzEnd: 1174.7, gain: 0.29, modRatio: 2.0, modIndex: 1.45, modTau: 0.019, clickGain: 0.16, clickHz: 3500 },
    ],
  },
  'ui-locked': {
    duration: 0.18,
    echoMix: 0.1,
    warmthBits: 64,
    notes: [
      { delay: 0, dur: 0.072, hzStart: 245, hzEnd: 185, gain: 0.44, modRatio: 1.414, modIndex: 1.9, modTau: 0.022, clickGain: 0.28, clickHz: 1350, grit: 0.28 },
      { delay: 0.064, dur: 0.105, hzStart: 196, hzEnd: 148, gain: 0.41, modRatio: 1.414, modIndex: 1.7, modTau: 0.028, clickGain: 0.22, clickHz: 1100, grit: 0.34 },
    ],
  },
  'ui-error': {
    duration: 0.21,
    echoMix: 0.12,
    warmthBits: 68,
    notes: [
      { delay: 0, dur: 0.088, hzStart: 355, hzEnd: 295, gain: 0.4, modRatio: 1.414, modIndex: 2.1, modTau: 0.03, clickGain: 0.22, clickHz: 1700, grit: 0.32 },
      { delay: 0.078, dur: 0.125, hzStart: 277, hzEnd: 205, gain: 0.42, modRatio: 1.414, modIndex: 2.35, modTau: 0.038, clickGain: 0.2, clickHz: 1400, grit: 0.38 },
    ],
  },
};

function addFmVoice(
  out: Float32Array,
  sampleRate: number,
  delaySec: number,
  durSec: number,
  hzStart: number,
  hzEnd: number,
  gain: number,
  modRatio: number,
  modIndex: number,
  modTau: number,
  clickGain: number,
  clickHz: number,
  shimmerRatio: number,
  grit: number,
  random: () => number,
): void {
  const startIdx = Math.max(0, Math.round(delaySec * sampleRate));
  const count = Math.max(1, Math.floor(durSec * sampleRate));
  let phaseC = 0;
  let phaseM = 0;
  let phaseS = 0;
  let clickPhase = 0;
  let lp = 0;
  let prevNoise = 0;

  for (let i = 0; i < count && startIdx + i < out.length; i++) {
    const t = i / sampleRate;
    const progress = i / count;
    const glide = 1 - (1 - progress) * (1 - progress);
    const freq = hzStart + (hzEnd - hzStart) * glide;
    phaseC = (phaseC + freq / sampleRate) % 1;
    phaseM = (phaseM + (freq * modRatio) / sampleRate) % 1;
    phaseS = (phaseS + (freq * shimmerRatio) / sampleRate) % 1;

    const mod = modIndex * Math.exp(-t / Math.max(0.004, modTau)) * Math.sin(TAU * phaseM);
    const body = Math.sin(TAU * phaseC + mod) + 0.22 * Math.exp(-t / 0.025) * Math.sin(TAU * phaseS);
    const sawGrit = grit > 0 ? grit * (2 * phaseC - 1) : 0;

    // Tactile 2000s switch transient during the first 9 ms
    let tick = 0;
    if (t < 0.009 && clickGain > 0) {
      clickPhase = (clickPhase + clickHz / sampleRate) % 1;
      const white = random();
      const hp = white - prevNoise * 0.72;
      prevNoise = white;
      lp += (hp - lp) * 0.48;
      const clickEnv = Math.exp(-t / 0.0024);
      tick = (0.58 * Math.sin(TAU * clickPhase) + 0.42 * lp) * clickGain * clickEnv;
    }

    const attack = Math.min(1, t / 0.0018);
    const tailFade = progress > 0.76 ? Math.cos(((progress - 0.76) / 0.24) * (Math.PI * 0.5)) : 1;
    const env = attack * Math.exp(-t / Math.max(0.012, durSec * 0.36)) * tailFade;
    out[startIdx + i] += (body * 0.78 + sawGrit) * env * gain + tick;
  }
}

function finalizeRetroBuffer(
  context: BaseAudioContext,
  samples: Float32Array,
  sampleRate: number,
  echoMix: number,
  warmthBits: number,
  fadeOutSec = 0.012,
): AudioBuffer {
  const len = samples.length;
  const tap1 = Math.round(0.017 * sampleRate);
  const tap2 = Math.round(0.033 * sampleRate);
  const tailSamples = Math.min(len, Math.max(1, Math.round(fadeOutSec * sampleRate)));
  const buffer = context.createBuffer(1, len, sampleRate);
  const out = buffer.getChannelData(0);

  for (let i = 0; i < len; i++) {
    let s = samples[i];
    if (echoMix > 0) {
      if (i >= tap1) s += samples[i - tap1] * (echoMix * 0.65);
      if (i >= tap2) s += samples[i - tap2] * (echoMix * 0.32);
    }
    if (warmthBits > 0) {
      s = Math.round(s * warmthBits) / warmthBits;
    }
    const remaining = len - 1 - i;
    if (remaining < tailSamples) {
      s *= remaining / tailSamples;
    }
    // Soft saturation keeps peaks crisp without harsh digital clipping
    if (Math.abs(s) > 0.85) {
      s = Math.tanh(s * 1.12) * 0.94;
    }
    out[i] = Math.max(-0.96, Math.min(0.96, s));
  }
  return buffer;
}

function makeRetro2000sUiCue(context: BaseAudioContext, id: UiCueId, variant: number): AudioBuffer {
  const spec = uiCueSpecs[id];
  const v = ((variant % UI_VARIANT_PROFILES.length) + UI_VARIANT_PROFILES.length) % UI_VARIANT_PROFILES.length;
  const prof = UI_VARIANT_PROFILES[v];
  const total = Math.max(1, Math.round(spec.duration * UI_RATE));
  const buf = new Float32Array(total);
  const random = randomSeed(id.split('').reduce((acc, ch) => acc * 33 + ch.charCodeAt(0), 701 + v * 97));

  spec.notes.forEach((n, idx) => {
    const noteDelay = n.delay * (idx === 0 ? 1 : (0.94 + v * 0.03));
    const noteDur = Math.min(spec.duration - noteDelay, n.dur * prof.decayMul);
    if (noteDur <= 0.005) return;
    addFmVoice(
      buf,
      UI_RATE,
      noteDelay,
      noteDur,
      n.hzStart * prof.pitchMul,
      n.hzEnd * prof.pitchMul,
      n.gain,
      n.modRatio,
      n.modIndex * prof.modMul,
      n.modTau * prof.decayMul,
      n.clickGain * prof.clickMul,
      n.clickHz * (0.92 + v * 0.04),
      prof.shimmerDetune,
      n.grit ?? 0,
      random,
    );
  });

  return finalizeRetroBuffer(context, buf, UI_RATE, spec.echoMix, spec.warmthBits, 0.01);
}

const ROULETTE_SCALE_HZ = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98];

function makeRetro2000sRouletteCue(context: BaseAudioContext, durationSec: number, crazy: boolean): AudioBuffer {
  const total = Math.max(1, Math.round(durationSec * UI_RATE));
  const buf = new Float32Array(total);
  const random = randomSeed(crazy ? 20031 : 20001);
  const transpose = crazy ? 1.1892 : 1.0; // +3 semitones higher energy in crazy items mode
  const minStep = crazy ? 0.036 : 0.050;
  const maxStep = crazy ? 0.070 : 0.112;
  const usableEnd = Math.max(0.12, durationSec - 0.042);

  let cursor = 0;
  let stepIdx = 0;
  while (cursor < usableEnd) {
    const progress = cursor / usableEnd;
    const baseHz = ROULETTE_SCALE_HZ[stepIdx % ROULETTE_SCALE_HZ.length] * transpose * (1 + progress * 0.05);
    const tickDur = Math.min(durationSec - cursor, crazy ? 0.068 : 0.088);
    const accent = progress > 0.74 ? 1.12 : 0.94 + (stepIdx % 2) * 0.08;
    addFmVoice(
      buf,
      UI_RATE,
      cursor,
      tickDur,
      baseHz * 0.985,
      baseHz * 1.045,
      0.34 * accent,
      crazy ? 2.5 : 2.0,
      crazy ? 1.85 : 1.45,
      crazy ? 0.018 : 0.022,
      crazy ? 0.22 : 0.18,
      (crazy ? 3400 : 2800) + (stepIdx % 3) * 280,
      crazy ? 2.0 : 1.5,
      0,
      random,
    );
    const step = minStep + (maxStep - minStep) * (progress * progress);
    cursor += step;
    stepIdx += 1;
  }

  return finalizeRetroBuffer(context, buf, UI_RATE, crazy ? 0.18 : 0.15, 92, 0.018);
}

const continuousEffects = {
  drill: [.10, .57, .33, 29, 172, 44],
  nitro: [.08, .68, .06, 13, 410, 23],
} as const;

export function makeTreadLoop(context: BaseAudioContext, effect: keyof typeof continuousEffects): AudioBuffer {
  const [cutoff, body, texture, pulseRate, resonance, decay] = continuousEffects[effect];
  const seconds = 1.5;
  const total = Math.round(seconds * RATE);
  const xfade = Math.round(0.06 * RATE);
  const raw = new Float32Array(total + xfade);
  const random = randomSeed(1013 + resonance);
  let low = 0, level = 0, age = 1 / pulseRate, phase = 0, noise = 0;
  for (let i = 0; i < raw.length; i++) {
    if (i % 4 === 0) noise = random();
    low += (noise - low) * cutoff;
    if (age > (1 + noise * .32) / pulseRate) { age = 0; level = 0.30 + noise * .16; phase = 0; }
    age += 1 / RATE;
    level *= 1 - decay / RATE;
    phase += TAU * resonance * (1.22 - Math.min(age * 5, 0.33)) / RATE;
    const accent = Math.sin(phase) * .75 + low;
    raw[i] = (body * low + texture * (noise - low) + accent * level) * .77;
  }
  const buffer = context.createBuffer(1, total, RATE);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < total; i++) {
    samples[i] = i < xfade ? raw[i] * (i / xfade) + raw[total + i] * (1 - i / xfade) : raw[i];
  }
  return buffer;
}

export function makeEngineBand(context: BaseAudioContext, band: number, edition: 'mk1' | 'mk2'): AudioBuffer {
  const seconds = 1.5;
  const total = Math.round(seconds * RATE);
  const xfade = Math.round(0.06 * RATE);
  const raw = new Float32Array(total + xfade);
  const base = (edition === 'mk1' ? [52, 76, 110] : [58, 84, 122])[band];
  const random = randomSeed(base);
  let low = 0;
  for (let i = 0; i < raw.length; i++) {
    const time = i / RATE;
    const cylinder = TAU * base * time;
    low += (random() - low) * (0.03 + band * .025);
    const pressure = 0.72 + 0.18 * Math.sin(cylinder * 3);
    const harmonics = .29 * Math.sin(cylinder) + .21 * Math.sin(cylinder * 2) +
      (0.10 + band * .06) * Math.sin(cylinder * (edition === 'mk1' ? 3 : 4));
    raw[i] = Math.round((harmonics * pressure + low * .29) * 78) / 78;
  }
  const buffer = context.createBuffer(1, total, RATE);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < total; i++) {
    samples[i] = i < xfade ? raw[i] * (i / xfade) + raw[total + i] * (1 - i / xfade) : raw[i];
  }
  return buffer;
}
