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
  '40002': [[0, .28, 310, 780, .34], [.045, .34, 560, 1180, .24, .12]],
  '40011': [[0, .14, 530, 710, .4], [.08, .19, 800, 900, .33]],
  '40012': [[0, .14, 600, 800, .37], [.075, .19, 800, 1060, .35], [.15, .26, 1060, 1270, .31]],
  'drift-boost-small': [[0, .24, 340, 880, .35, .10], [.045, .21, 720, 1220, .22]],
  'drift-boost-big': [[0, .36, 280, 820, .36, .12], [.045, .30, 580, 1280, .27], [.12, .25, 980, 1620, .18]],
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
  'race-count': [[0, .24, 785, 785, .44], [.02, .16, 1570, 1570, .16]],
  'race-go': [[0, .20, 1046.5, 1046.5, .40], [.05, .38, 1568, 1585, .32], [.10, .42, 2093, 2093, .18]],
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
    return make8BitRouletteCue(context, ROULETTE_SOUND_DURATION_NORMAL, false);
  }
  if (id === 'item-roulette-crazy') {
    return make8BitRouletteCue(context, ROULETTE_SOUND_DURATION_CRAZY, true);
  }
  if (id === 'item-roulette-done') {
    return make8BitRouletteDoneCue(context);
  }
  if (id === 'item-box-pickup') {
    return make8BitItemBoxPickupCue(context, variant);
  }
  if (Object.hasOwn(uiCueSpecs, id)) {
    return make8BitUiCue(context, id as UiCueId, variant);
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

type ChipWave = 'pulse' | 'tri' | 'noise';

interface ChipNote {
  delay: number;
  dur: number;
  hzStart: number;
  hzEnd: number;
  gain: number;
  wave: ChipWave;
  duty?: number;
  noiseHz?: number;
  stepHz?: number;
  attackSec?: number;
  decayPower?: number;
}

interface UiCueSpec {
  duration: number;
  echoMix: number;
  quantLevels: number;
  notes: ChipNote[];
}

type UiCueId = 'ui-click' | 'ui-confirm' | 'ui-back' | 'ui-cancel' | 'ui-toggle' | 'ui-locked' | 'ui-error';

const UI_VARIANT_PROFILES: ReadonlyArray<{
  semitones: number;
  secondInterval: number;
  duty: number;
  altDuty: number;
  tempoMul: number;
  sparkleSemitones: number;
}> = [
  { semitones: 0, secondInterval: 0, duty: 0.25, altDuty: 0.125, tempoMul: 1.0, sparkleSemitones: 12 },
  { semitones: 2, secondInterval: 1, duty: 0.125, altDuty: 0.5, tempoMul: 0.94, sparkleSemitones: 19 },
  { semitones: -2, secondInterval: -1, duty: 0.5, altDuty: 0.25, tempoMul: 1.06, sparkleSemitones: 12 },
  { semitones: 4, secondInterval: 2, duty: 0.25, altDuty: 0.5, tempoMul: 0.9, sparkleSemitones: 24 },
  { semitones: -3, secondInterval: 0, duty: 0.125, altDuty: 0.25, tempoMul: 1.08, sparkleSemitones: 7 },
];

const uiCueSpecs: Record<UiCueId, UiCueSpec> = {
  'ui-click': {
    duration: 0.082,
    echoMix: 0.1,
    quantLevels: 48,
    notes: [
      { delay: 0, dur: 0.006, hzStart: 7000, hzEnd: 4200, gain: 0.18, wave: 'noise', noiseHz: 8500, decayPower: 1.8 },
      { delay: 0, dur: 0.032, hzStart: 783.99, hzEnd: 987.77, gain: 0.34, wave: 'pulse', duty: 0.25, stepHz: 90, decayPower: 1.3 },
      { delay: 0.024, dur: 0.048, hzStart: 1318.51, hzEnd: 1318.51, gain: 0.28, wave: 'pulse', duty: 0.125, stepHz: 120, decayPower: 1.5 },
    ],
  },
  'ui-confirm': {
    duration: 0.23,
    echoMix: 0.15,
    quantLevels: 52,
    notes: [
      { delay: 0, dur: 0.068, hzStart: 523.25, hzEnd: 523.25, gain: 0.3, wave: 'pulse', duty: 0.25, decayPower: 1.2 },
      { delay: 0.046, dur: 0.072, hzStart: 659.25, hzEnd: 659.25, gain: 0.31, wave: 'pulse', duty: 0.25, decayPower: 1.2 },
      { delay: 0.092, dur: 0.125, hzStart: 1046.5, hzEnd: 1046.5, gain: 0.33, wave: 'pulse', duty: 0.125, decayPower: 1.35 },
      { delay: 0, dur: 0.19, hzStart: 261.63, hzEnd: 392.0, gain: 0.24, wave: 'tri', stepHz: 30, decayPower: 1.2 },
    ],
  },
  'ui-back': {
    duration: 0.16,
    echoMix: 0.12,
    quantLevels: 48,
    notes: [
      { delay: 0, dur: 0.062, hzStart: 783.99, hzEnd: 783.99, gain: 0.31, wave: 'pulse', duty: 0.25, decayPower: 1.35 },
      { delay: 0.048, dur: 0.105, hzStart: 523.25, hzEnd: 493.88, gain: 0.3, wave: 'pulse', duty: 0.5, stepHz: 45, decayPower: 1.4 },
      { delay: 0.048, dur: 0.105, hzStart: 261.63, hzEnd: 246.94, gain: 0.22, wave: 'tri', stepHz: 45, decayPower: 1.3 },
    ],
  },
  'ui-cancel': {
    duration: 0.15,
    echoMix: 0.1,
    quantLevels: 44,
    notes: [
      { delay: 0, dur: 0.008, hzStart: 5400, hzEnd: 3200, gain: 0.16, wave: 'noise', noiseHz: 6800, decayPower: 1.9 },
      { delay: 0, dur: 0.056, hzStart: 659.25, hzEnd: 587.33, gain: 0.3, wave: 'pulse', duty: 0.125, stepHz: 60, decayPower: 1.4 },
      { delay: 0.042, dur: 0.098, hzStart: 440.0, hzEnd: 392.0, gain: 0.29, wave: 'pulse', duty: 0.25, stepHz: 50, decayPower: 1.45 },
    ],
  },
  'ui-toggle': {
    duration: 0.108,
    echoMix: 0.11,
    quantLevels: 48,
    notes: [
      { delay: 0, dur: 0.036, hzStart: 698.46, hzEnd: 698.46, gain: 0.28, wave: 'pulse', duty: 0.125, decayPower: 1.35 },
      { delay: 0.032, dur: 0.068, hzStart: 1046.5, hzEnd: 1046.5, gain: 0.3, wave: 'pulse', duty: 0.5, decayPower: 1.45 },
      { delay: 0.032, dur: 0.06, hzStart: 523.25, hzEnd: 523.25, gain: 0.17, wave: 'tri', decayPower: 1.35 },
    ],
  },
  'ui-locked': {
    duration: 0.18,
    echoMix: 0.08,
    quantLevels: 40,
    notes: [
      { delay: 0, dur: 0.064, hzStart: 220.0, hzEnd: 196.0, gain: 0.36, wave: 'pulse', duty: 0.5, stepHz: 45, decayPower: 1.45 },
      { delay: 0.066, dur: 0.098, hzStart: 174.61, hzEnd: 146.83, gain: 0.35, wave: 'pulse', duty: 0.5, stepHz: 45, decayPower: 1.5 },
      { delay: 0, dur: 0.022, hzStart: 3600, hzEnd: 2400, gain: 0.19, wave: 'noise', noiseHz: 4200, decayPower: 1.7 },
    ],
  },
  'ui-error': {
    duration: 0.21,
    echoMix: 0.1,
    quantLevels: 40,
    notes: [
      { delay: 0, dur: 0.078, hzStart: 329.63, hzEnd: 311.13, gain: 0.35, wave: 'pulse', duty: 0.5, stepHz: 40, decayPower: 1.35 },
      { delay: 0.08, dur: 0.12, hzStart: 233.08, hzEnd: 185.0, gain: 0.36, wave: 'pulse', duty: 0.25, stepHz: 35, decayPower: 1.45 },
      { delay: 0.08, dur: 0.055, hzStart: 4200, hzEnd: 2600, gain: 0.16, wave: 'noise', noiseHz: 4800, decayPower: 1.8 },
    ],
  },
};

/* @module-meta NyxKy:rev1 */
function addChipVoice(
  out: Float32Array,
  sampleRate: number,
  note: ChipNote,
  random: () => number,
): void {
  const startIdx = Math.max(0, Math.round(note.delay * sampleRate));
  const count = Math.max(1, Math.floor(note.dur * sampleRate));
  const duty = note.duty ?? 0.25;
  const stepCount = note.stepHz ? Math.max(1, Math.round(note.dur * note.stepHz)) : 0;
  const attackSamples = Math.max(1, Math.round((note.attackSec ?? 0.0014) * sampleRate));
  const decayPower = note.decayPower ?? 1.4;
  let phase = 0;
  let noiseTick = 0;
  let noiseSample = random();

  for (let i = 0; i < count && startIdx + i < out.length; i++) {
    const progress = i / count;
    const pitchProgress = stepCount > 0 ? Math.floor(progress * stepCount) / stepCount : progress;
    const freq = note.hzStart * Math.pow(note.hzEnd / Math.max(1, note.hzStart), pitchProgress);

    let sample = 0;
    if (note.wave === 'noise') {
      const clockHz = Math.max(400, note.noiseHz ?? freq);
      const holdSamples = Math.max(1, Math.round(sampleRate / clockHz));
      if (noiseTick <= 0) {
        noiseSample = Math.round(random() * 7) / 7;
        noiseTick = holdSamples;
      }
      noiseTick -= 1;
      sample = noiseSample;
    } else if (note.wave === 'tri') {
      phase = (phase + freq / sampleRate) % 1;
      sample = Math.round((1 - 4 * Math.abs(phase - 0.5)) * 7) / 7;
    } else {
      phase = (phase + freq / sampleRate) % 1;
      sample = phase < duty ? 0.92 : -0.92;
    }

    const attack = i < attackSamples ? i / attackSamples : 1;
    const tailFade = progress > 0.84 ? Math.cos(((progress - 0.84) / 0.16) * (Math.PI * 0.5)) : 1;
    const env = attack * Math.pow(1 - progress, decayPower) * tailFade;
    out[startIdx + i] += sample * env * note.gain;
  }
}

function finalizeChipBuffer(
  context: BaseAudioContext,
  samples: Float32Array,
  sampleRate: number,
  echoMix: number,
  quantLevels: number,
  fadeOutSec = 0.012,
): AudioBuffer {
  const len = samples.length;
  const tap1 = Math.round(0.016 * sampleRate);
  const tap2 = Math.round(0.031 * sampleRate);
  const tailSamples = Math.min(len, Math.max(1, Math.round(fadeOutSec * sampleRate)));
  const buffer = context.createBuffer(1, len, sampleRate);
  const out = buffer.getChannelData(0);

  // Gentle 25 Hz 1-pole DC blocker keeps asymmetric narrow-duty pulses centered at zero.
  const dcCoeff = Math.exp((-TAU * 25) / sampleRate);
  let prevX = 0;
  let prevY = 0;

  for (let i = 0; i < len; i++) {
    let s = samples[i];
    if (echoMix > 0) {
      if (i >= tap1) s += samples[i - tap1] * (echoMix * 0.6);
      if (i >= tap2) s += samples[i - tap2] * (echoMix * 0.28);
    }
    const y = s - prevX + dcCoeff * prevY;
    prevX = s;
    prevY = y;
    s = y;

    if (quantLevels > 0) {
      s = Math.round(s * quantLevels) / quantLevels;
    }
    const remaining = len - 1 - i;
    if (remaining < tailSamples) {
      s *= remaining / tailSamples;
    }
    if (Math.abs(s) > 0.84) {
      s = Math.tanh(s * 1.15) * 0.92;
    }
    out[i] = Math.max(-0.94, Math.min(0.94, s));
  }
  return buffer;
}

function semitoneRatio(semitones: number): number {
  return Math.pow(2, semitones / 12);
}

function make8BitUiCue(context: BaseAudioContext, id: UiCueId, variant: number): AudioBuffer {
  const spec = uiCueSpecs[id];
  const v = ((variant % UI_VARIANT_PROFILES.length) + UI_VARIANT_PROFILES.length) % UI_VARIANT_PROFILES.length;
  const prof = UI_VARIANT_PROFILES[v];
  const total = Math.max(1, Math.round(spec.duration * UI_RATE));
  const buf = new Float32Array(total);
  const random = randomSeed(id.split('').reduce((acc, ch) => acc * 33 + ch.charCodeAt(0), 701 + v * 97));

  spec.notes.forEach((n, idx) => {
    const noteDelay = Math.min(spec.duration - 0.012, n.delay * (idx === 0 ? 1 : prof.tempoMul));
    const noteDur = Math.max(0.005, Math.min(spec.duration - noteDelay, n.dur * (idx === 0 ? 1 : prof.tempoMul)));
    if (n.wave === 'noise') {
      addChipVoice(buf, UI_RATE, {
        ...n,
        delay: noteDelay,
        dur: noteDur,
        noiseHz: (n.noiseHz ?? 6000) * (0.88 + v * 0.07),
      }, random);
      return;
    }
    const extraSemi = idx > 0 && n.wave === 'pulse' ? prof.secondInterval : 0;
    const mul = semitoneRatio(prof.semitones + extraSemi);
    const duty = n.wave === 'pulse'
      ? (idx % 2 === 0 ? prof.duty : prof.altDuty)
      : n.duty;
    addChipVoice(buf, UI_RATE, {
      ...n,
      delay: noteDelay,
      dur: noteDur,
      hzStart: n.hzStart * mul,
      hzEnd: n.hzEnd * mul,
      duty,
    }, random);
  });

  if (id === 'ui-click' || id === 'ui-confirm') {
    const sparkleDelay = id === 'ui-confirm' ? 0.138 * prof.tempoMul : 0.036;
    const sparkleBase = spec.notes[spec.notes.length - 1].hzEnd * semitoneRatio(prof.semitones);
    const sparkleHz = sparkleBase * semitoneRatio(prof.sparkleSemitones - 12);
    const sparkleDur = Math.max(0.012, spec.duration - sparkleDelay - 0.006);
    if (sparkleDur > 0.012) {
      addChipVoice(buf, UI_RATE, {
        delay: sparkleDelay,
        dur: sparkleDur,
        hzStart: sparkleHz,
        hzEnd: sparkleHz,
        gain: 0.16,
        wave: 'pulse',
        duty: prof.altDuty,
        decayPower: 1.7,
      }, random);
    }
  }

  return finalizeChipBuffer(context, buf, UI_RATE, spec.echoMix, spec.quantLevels, 0.009);
}

const ROULETTE_SCALE_HZ = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98];

function make8BitRouletteCue(context: BaseAudioContext, durationSec: number, crazy: boolean): AudioBuffer {
  const total = Math.max(1, Math.round(durationSec * UI_RATE));
  const buf = new Float32Array(total);
  const random = randomSeed(crazy ? 20031 : 20001);
  const transpose = crazy ? semitoneRatio(4) : 1.0; // +4 semitones higher energy in crazy items mode
  const rawMinStep = crazy ? 0.028 : 0.044;
  const rawMaxStep = crazy ? 0.058 : 0.106;
  const targetSpan = Math.max(0.18, durationSec - (crazy ? 0.038 : 0.048));

  // Build normalized step timestamps first so ticks span the full normal/crazy roulette window cleanly.
  const rawTimes: number[] = [];
  let cursor = 0;
  let stepIdx = 0;
  while (cursor < targetSpan) {
    rawTimes.push(cursor);
    const estProgress = Math.min(1, cursor / targetSpan);
    const step = rawMinStep + (rawMaxStep - rawMinStep) * (estProgress * estProgress);
    cursor += step;
    stepIdx += 1;
  }
  if (rawTimes.length < 2) rawTimes.push(targetSpan * 0.5);
  const lastRaw = rawTimes[rawTimes.length - 1];
  const timeScale = lastRaw > 0.05 ? targetSpan / lastRaw : 1;

  for (let i = 0; i < rawTimes.length; i++) {
    const startSec = rawTimes[i] * timeScale;
    const progress = rawTimes.length > 1 ? i / (rawTimes.length - 1) : 1;
    const nextStart = i + 1 < rawTimes.length ? rawTimes[i + 1] * timeScale : durationSec - 0.008;
    const gap = Math.max(0.024, nextStart - startSec);
    const tickDur = Math.min(durationSec - startSec - 0.004, Math.max(0.028, gap * (crazy ? 0.88 : 0.92)));
    const noteHz = ROULETTE_SCALE_HZ[i % ROULETTE_SCALE_HZ.length] * transpose * (1 + progress * 0.04);
    const accent = progress > 0.72 ? 1.12 : 0.92 + (i % 2) * 0.08;

    addChipVoice(buf, UI_RATE, {
      delay: startSec,
      dur: tickDur,
      hzStart: noteHz,
      hzEnd: noteHz * (crazy ? 1.06 : 1.03),
      gain: 0.31 * accent,
      wave: 'pulse',
      duty: i % 2 === 0 ? 0.25 : 0.125,
      stepHz: crazy ? 90 : 75,
      decayPower: crazy ? 1.45 : 1.35,
    }, random);

    // Subtle 4-bit triangle sub-pulse glues rapid 8-bit ticks together
    addChipVoice(buf, UI_RATE, {
      delay: startSec,
      dur: tickDur * 0.9,
      hzStart: noteHz * 0.5,
      hzEnd: noteHz * 0.5,
      gain: 0.16 * accent,
      wave: 'tri',
      decayPower: 1.3,
    }, random);

    if (crazy || i % 2 === 0 || progress > 0.72) {
      addChipVoice(buf, UI_RATE, {
        delay: startSec,
        dur: Math.min(0.008, tickDur * 0.25),
        hzStart: 6200,
        hzEnd: 4000,
        gain: crazy ? 0.14 : 0.10,
        wave: 'noise',
        noiseHz: crazy ? 9200 : 7200,
        decayPower: 1.8,
      }, random);
    }
  }

  return finalizeChipBuffer(context, buf, UI_RATE, crazy ? 0.12 : 0.1, 48, 0.014);
}

function make8BitRouletteDoneCue(context: BaseAudioContext): AudioBuffer {
  const durationSec = 0.21;
  const total = Math.max(1, Math.round(durationSec * UI_RATE));
  const buf = new Float32Array(total);
  const random = randomSeed(50002);
  addChipVoice(buf, UI_RATE, {
    delay: 0,
    dur: 0.072,
    hzStart: 1046.5,
    hzEnd: 1046.5,
    gain: 0.34,
    wave: 'pulse',
    duty: 0.25,
    decayPower: 1.35,
  }, random);
  addChipVoice(buf, UI_RATE, {
    delay: 0.056,
    dur: 0.142,
    hzStart: 1567.98,
    hzEnd: 1567.98,
    gain: 0.36,
    wave: 'pulse',
    duty: 0.125,
    decayPower: 1.45,
  }, random);
  addChipVoice(buf, UI_RATE, {
    delay: 0.056,
    dur: 0.135,
    hzStart: 783.99,
    hzEnd: 783.99,
    gain: 0.22,
    wave: 'tri',
    decayPower: 1.35,
  }, random);
  addChipVoice(buf, UI_RATE, {
    delay: 0.098,
    dur: 0.095,
    hzStart: 2093.0,
    hzEnd: 2093.0,
    gain: 0.16,
    wave: 'pulse',
    duty: 0.125,
    decayPower: 1.7,
  }, random);
  return finalizeChipBuffer(context, buf, UI_RATE, 0.14, 52, 0.012);
}

const ITEM_PICKUP_SEMITONES = [0, 1, -1] as const;

function make8BitItemBoxPickupCue(context: BaseAudioContext, variant: number): AudioBuffer {
  const durationSec = 0.17;
  const total = Math.max(1, Math.round(durationSec * UI_RATE));
  const buf = new Float32Array(total);
  const v = ((variant % ITEM_PICKUP_SEMITONES.length) + ITEM_PICKUP_SEMITONES.length) % ITEM_PICKUP_SEMITONES.length;
  const mul = semitoneRatio(ITEM_PICKUP_SEMITONES[v]);
  const random = randomSeed(50001 + v * 37);
  addChipVoice(buf, UI_RATE, {
    delay: 0,
    dur: 0.055,
    hzStart: 880 * mul,
    hzEnd: 880 * mul,
    gain: 0.34,
    wave: 'pulse',
    duty: 0.25,
    decayPower: 1.35,
  }, random);
  addChipVoice(buf, UI_RATE, {
    delay: 0.044,
    dur: 0.065,
    hzStart: 1318.51 * mul,
    hzEnd: 1318.51 * mul,
    gain: 0.34,
    wave: 'pulse',
    duty: 0.125,
    decayPower: 1.35,
  }, random);
  addChipVoice(buf, UI_RATE, {
    delay: 0.084,
    dur: 0.082,
    hzStart: 1760.0 * mul,
    hzEnd: 1760.0 * mul,
    gain: 0.30,
    wave: 'pulse',
    duty: 0.125,
    decayPower: 1.5,
  }, random);
  addChipVoice(buf, UI_RATE, {
    delay: 0.044,
    dur: 0.12,
    hzStart: 880 * mul,
    hzEnd: 1318.51 * mul,
    gain: 0.16,
    wave: 'tri',
    decayPower: 1.4,
  }, random);
  return finalizeChipBuffer(context, buf, UI_RATE, 0.12, 52, 0.01);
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
/*! nk-origin:NyxKy */
