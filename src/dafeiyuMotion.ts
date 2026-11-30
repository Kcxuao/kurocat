
export type MoodMotion = 'walk' | 'grip' | 'tug' | 'stumble' | 'crouch' | 'hop' | 'land' | 'rebound' | 'stop';
export const DAILY_ANIMATIONS = {
  stretch: { label: '伸懒腰', duration: 3000 },
  'rub-eyes': { label: '揉眼睛', duration: 2600 },
  'look-around': { label: '左右张望', duration: 3200 },
  wave: { label: '挥手摆尾', duration: 2600 },
  phone: { label: '偷偷刷手机', duration: 6200 },
  'tail-play': { label: '和尾巴较劲', duration: 4800 },
  peek: { label: '躲到键盘后面', duration: 4800 },
  bubble: { label: '吹泡泡翻车', duration: 5000 },
} as const;
export type DailyAnimation = keyof typeof DAILY_ANIMATIONS;
export function isDailyAnimation(value: unknown): value is DailyAnimation {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(DAILY_ANIMATIONS, value);
}
type Phase = Exclude<MoodMotion, 'stop'> | 'doze' | 'wake' | 'codex-work' | 'codex-done' | 'codex-approval' | DailyAnimation;
type Hand = readonly [x: number, y: number];
type Body = readonly [x: number, y: number, angle: number, squash: number, tailX: number, tailY: number];
type Keyframe = readonly [ms: number, ...body: Body];

interface Clip {
  keys: readonly Keyframe[];
  left: Hand;
  right: Hand;
}

const clips: Record<Phase, Clip> = {
  phone: {
    keys: [[0, 0, 0, 0, 0, 0, 0], [700, 0, 6, 0.025, 0, -4, 3],
      [2900, 0, 6, 0.025, 0, -4, 3], [3400, 0, 0, 0, 0, 0, 0],
      [4050, 0, 2, -0.025, 0, 2, 0], [5500, 0, 2, -0.025, 0, 2, 0], [6200, 0, 0, 0, 0, 0, 0]],
    left: [0.42, 0.71], right: [0.59, 0.71],
  },
  'tail-play': {
    keys: [[0, 0, 0, 0, 0, 0, 0], [800, 0, 0, 0, 0, -28, 13],
      [1300, -3, -2, 0.055, 0, -28, 13], [2000, 0, 0, 0.025, 0, -28, 13],
      [2900, 0, 0, 0.025, 0, -28, 13], [3350, -6, -8, -0.075, 0, 10, -38],
      [3800, 2, 2, 0.035, 0, -5, 7], [4800, 0, 0, 0, 0, 0, 0]],
    left: [0.33, 0.76], right: [0.77, 0.71],
  },
  peek: {
    keys: [[0, 0, 0, 0, 0, 0, 0], [800, 0, 260, 0, 0, 0, 0],
      [1250, -11, 118, 0, 0, 0, 0], [1850, -11, 118, 0, 0, 0, 0],
      [2400, 11, 118, 0, 0, 0, 0], [2850, 11, 118, 0, 0, 0, 0], [3100, 0, 260, 0, 0, 0, 0], [3650, 0, -16, 0, 0, -8, -12],
      [4050, 0, 5, 0, 0, 4, 5], [4800, 0, 0, 0, 0, 0, 0]],
    left: [0.33, 0.76], right: [0.67, 0.76],
  },
  bubble: {
    keys: [[0, 0, 0, 0, 0, 0, 0], [650, -3, 1, -0.025, 0, -4, 2],
      [2800, 0, 0, 0, 0, 4, -3], [3100, -6, -13, -0.075, 0, -12, -14],
      [3500, 4, 3, 0.045, 0, 8, 7], [4200, 0, 0, 0, 0, 0, 0], [5000, 0, 0, 0, 0, 0, 0]],
    left: [0.33, 0.76], right: [0.70, 0.46],
  },
  stretch: {
    keys: [[0, 0, 0, 0, 0, 0, 0], [700, -2, -9, -0.045, 0, -8, -6],
      [1700, 3, -11, 0.035, 0, 10, -9], [2300, 0, -5, 0, 0, 3, -3], [3000, 0, 0, 0, 0, 0, 0]],
    left: [0.24, 0.35], right: [0.76, 0.35],
  },
  'rub-eyes': {
    keys: [[0, 0, 0, 0, 0, 0, 0], [500, -2, 3, -0.035, 0, -4, 4],
      [1800, 2, 2, 0.025, 0, 4, 3], [2600, 0, 0, 0, 0, 0, 0]],
    left: [0.39, 0.48], right: [0.60, 0.48],
  },
  'look-around': {
    keys: [[0, 0, 0, 0, 0, 0, 0], [700, -9, -2, -0.045, 0, -10, 2],
      [1250, -9, -2, -0.045, 0, -10, 2], [2100, 9, -2, 0.045, 0, 10, 2],
      [2600, 9, -2, 0.045, 0, 10, 2], [3200, 0, 0, 0, 0, 0, 0]],
    left: [0.33, 0.76], right: [0.67, 0.76],
  },
  wave: {
    keys: [[0, 0, 0, 0, 0, 0, 0], [500, -3, -3, -0.035, 0, 0, -4],
      [1900, -3, -3, -0.035, 0, 0, -4], [2600, 0, 0, 0, 0, 0, 0]],
    left: [0.33, 0.76], right: [0.76, 0.42],
  },
  'codex-approval': {
    keys: [[0, 0, 3, 0, 0, 0, 0], [210, 0, -10, -0.07, -0.035, 9, -13],
      [380, 0, -3, -0.02, 0, 4, -2]],
    left: [0.38, 0.71], right: [0.62, 0.71],
  },
  'codex-work': {
    keys: [[0, 0, 4, -0.07, 0.03, 2, 2]],
    left: [0.35, 0.81], right: [0.65, 0.81],
  },
  'codex-done': {
    keys: [[0, 0, 4, -0.07, 0.03, 0, 0], [215, 4, -13, 0.095, -0.05, 12, -17],
      [475, -5, -9, -0.07, 0, -10, -9], [790, 1, -10, 0.09, 0, 11, -13],
      [1350, 0, 0, 0, 0, 0, 0]],
    left: [0.28, 0.64], right: [0.72, 0.52],
  },
  walk: {
    keys: [[0, 0, 1, -0.02, 0, 6, -1]],
    left: [0.34, 0.75], right: [0.66, 0.75],
  },
  grip: {
    keys: [[0, 0, 0, 0, 0, 0, 0], [125, -5, -3, -0.12, 0, 10, 0], [260, -8, 1, -0.17, 0.045, 19, 5]],
    left: [0.28, 0.66], right: [0.48, 0.69],
  },
  tug: {
    keys: [[0, -8, 1, -0.17, 0.045, 19, 5], [125, 4, 6, 0.12, 0.05, -4, -4],
      [390, 19, 13, 0.33, 0.11, -38, 29], [530, 19, 13, 0.33, 0.11, -38, 29],
      [720, -4, -5, -0.16, -0.04, 31, -27], [820, -8, -6, -0.2, -0.03, 38, -23]],
    left: [0.23, 0.67], right: [0.44, 0.67],
  },
  stumble: {
    keys: [[0, -8, -6, -0.2, -0.03, 38, -23], [105, 26, -11, 0.29, -0.05, -43, -37],
      [225, -15, 11, -0.2, 0.14, 37, 31], [340, 12, -3, 0.11, -0.02, -23, -20],
      [460, -5, 4, -0.05, 0.06, 14, 20], [610, 0, 0, 0, 0, 0, 0]],
    left: [0.26, 0.58], right: [0.77, 0.58],
  },
  crouch: {
    keys: [[0, 0, 0, 0, 0, 0, 0], [155, -5, 22, -0.08, 0.24, -9, 29], [200, -2, 18, -0.055, 0.21, -6, 21]],
    left: [0.29, 0.77], right: [0.70, 0.77],
  },
  hop: {
    keys: [[0, -2, 18, -0.055, 0.21, -6, 21], [120, 5, -5, 0.12, -0.10, -14, -21],
      [330, 9, -12, 0.17, -0.04, -33, -35], [650, 3, -3, 0.08, 0, -12, -8]],
    left: [0.30, 0.70], right: [0.72, 0.62],
  },
  land: {
    keys: [[0, 3, -3, 0.08, 0, -12, -8], [105, 1, 20, 0.10, 0.24, 32, 31],
      [220, -4, 13, -0.11, 0.12, -21, 20], [330, 3, 4, 0.055, 0.04, 9, -8],
      [470, 0, 0, 0, 0, 0, 0]],
    left: [0.34, 0.79], right: [0.67, 0.79],
  },
  rebound: {
    keys: [[0, 0, 0, 0, 0, 0, 0], [85, 7, -30, 0.14, -0.13, -25, -40],
      [210, 8, -21, 0.19, -0.07, -34, -23], [335, -2, 12, -0.09, 0.15, 17, 23],
      [530, 0, 0, 0, 0, 0, 0]],
    left: [0.27, 0.59], right: [0.74, 0.56],
  },
  doze: {
    keys: [[0, 0, 0, 0, 0, 0, 0], [490, -2, -5, -0.06, 0, -6, 4], [1150, -3, 5, -0.07, 0, -10, 8],
      [1700, -9, 13, -0.17, 0, -15, 15], [1940, -6, 5, -0.10, 0, -11, 9],
      [2560, -12, 17, -0.23, 0, -22, 19], [2820, -10, 11, -0.16, 0, -18, 15],
      [3650, -16, 18, -0.29, 0, -28, 25]],
    left: [0.385, 0.56], right: [0.65, 0.77],
  },
  wake: {
    keys: [[0, -16, 18, -0.29, 0, -28, 25], [100, 4, -12, 0.12, 0, 19, -24],
      [220, -5, 4, -0.075, 0, -13, 10], [395, 1, 2, 0.025, 0, 5, 1],
      [730, 0, 0, 0, 0, 0, 0]],
    left: [0.30, 0.59], right: [0.72, 0.62],
  },
};

function sample(keys: readonly Keyframe[], ms: number): Body {
  let previous = keys[0];
  for (const next of keys.slice(1)) {
    if (ms <= next[0]) {
      const t = Math.max(0, (ms - previous[0]) / (next[0] - previous[0]));
      const eased = t * t * (3 - 2 * t);
      return [
        previous[1] + (next[1] - previous[1]) * eased,
        previous[2] + (next[2] - previous[2]) * eased,
        previous[3] + (next[3] - previous[3]) * eased,
        previous[4] + (next[4] - previous[4]) * eased,
        previous[5] + (next[5] - previous[5]) * eased,
        previous[6] + (next[6] - previous[6]) * eased,
      ];
    }
    previous = next;
  }
  return [previous[1], previous[2], previous[3], previous[4], previous[5], previous[6]];
}

export function sampleDaFeiYuMotion(phase: Phase, ms: number) {
  const clip = clips[phase];
  let [x, y, tilt, squash, tailX, tailY] = sample(clip.keys, ms);
  let { left, right } = clip;
  let face: 'idle' | 'blink' | 'shy' | 'happy' = 'idle';
  let gazeX = 0;
  let gazeY = 0;
  let phone = 0;
  let tailContact = 0;
  let bubble = 0;
  let bubbleLift = 0;
  let bubblePop = 0;
  let surprise = 0;
  let mouthOpen = 0;
  let mouthPucker = 0;
  const ease = (start: number, end: number) => {
    const t = Math.max(0, Math.min(1, (ms - start) / (end - start)));
    return t * t * (3 - 2 * t);
  };
  if (isDailyAnimation(phase)) {
    const edge = Math.max(0, Math.min(1, ms / 450, (DAILY_ANIMATIONS[phase].duration - ms) / 550));
    const amount = edge * edge * (3 - 2 * edge);
    if (phase === 'phone') {
      phone = ease(150, 700) * (1 - ease(3400, 4050));
      gazeY = phone * 3.8;
      const typing = ease(3500, 4050);
      const tap = Math.sin(ms * 0.026) * 0.014;
      const handY = (0.94 - 0.24 * phone) * (1 - typing) + 0.81 * typing;
      left = [0.42 - typing * 0.07, handY + tap];
      right = [0.59 + typing * 0.06, handY - tap];
      if (ms > 1000 && ms < 2900) face = 'happy';
      if (ms > 2900 && ms < 3400) gazeX = 3 * Math.sin((ms - 2900) / 500 * Math.PI);
    } else if (phase === 'tail-play') {
      const tease = ease(100, 450) * (1 - ease(850, 1200));
      tailX += Math.sin(ms * 0.020) * 12 * tease;
      tailY += Math.cos(ms * 0.020) * 8 * tease;
      tailContact = ease(1300, 2000) * (1 - ease(2850, 3300));
      gazeX = 4 * ease(500, 1000) * (1 - ease(3800, 4500));
      if (ms > 2000 && ms < 2900) face = 'happy';
      surprise = ease(3150, 3330) * (1 - ease(3500, 3780));
    } else if (phase === 'peek') {
      const looking = ease(800, 1250) * (1 - ease(2850, 3100));
      gazeX = x / 11 * 3.5 * looking;
      if (ms > 1500 && ms < 1640) face = 'blink';
      if (ms > 3550 && ms < 4200) face = 'happy';
    } else if (phase === 'bubble') {
      bubbleLift = ease(1500, 3000);
      bubble = ms < 3000 ? ease(650, 1650) : 0;
      bubblePop = ms >= 3000 ? 1 - ease(3000, 3400) : 0;
      surprise = ease(3000, 3080) * (1 - ease(3300, 3580));
      const reach = ease(1800, 2800) * (1 - ease(3600, 4200));
      right = [0.67 + 0.03 * reach, 0.76 - 0.30 * reach];
      gazeX = bubbleLift * 3 * (1 - ease(3800, 4400));
      if (ms > 3800 && ms < 4500) face = 'shy';
    } else if (phase === 'rub-eyes') {
      const rub = Math.sin(ms * 0.023) * 0.016;
      left = [left[0] + rub, left[1] + Math.cos(ms * 0.023) * 0.009];
      right = [right[0] - rub, right[1] - Math.cos(ms * 0.023) * 0.009];
      if (amount > 0.2) face = 'blink';
    } else if (phase === 'wave') {
      right = [right[0] + Math.sin(ms * 0.021) * 0.045, right[1] + Math.cos(ms * 0.021) * 0.012];
      tailX += Math.sin(ms * 0.014) * 19 * amount;
      tailY += Math.cos(ms * 0.014) * 7 * amount;
      if (amount > 0.2) face = 'happy';
    } else if (phase === 'stretch') {
      if (amount > 0.4) face = 'blink';
    } else if (phase === 'look-around') {
      gazeX = x / 9 * 3.5 * amount;
    }
    left = [0.33 + (left[0] - 0.33) * amount, 0.76 + (left[1] - 0.76) * amount];
    right = [0.67 + (right[0] - 0.67) * amount, 0.76 + (right[1] - 0.76) * amount];
  } else if (phase === 'codex-work') {
    const beat = Math.sin(ms * 0.035);
    y += Math.abs(beat) * 2;
    left = [0.35, 0.81 + beat * 0.028];
    right = [0.65, 0.81 - beat * 0.028];
  } else if (phase === 'codex-done') {
    face = 'happy';
    right = [0.72 + Math.sin(ms * 0.026) * 0.047, 0.50 + Math.sin(ms * 0.021) * 0.025];
  } else if (phase === 'walk') {
    const step = Math.sin(ms * 0.024);
    x += step * 3;
    y -= Math.abs(step) * 7;
    tailY += step * 11;
    left = [0.32, 0.75 + step * 0.068];
    right = [0.67, 0.75 - step * 0.068];
  } else if (phase === 'tug' && ms > 180 && ms < 670) {
    face = 'blink';
  } else if (phase === 'land' && ms < 165) {
    face = 'blink';
  } else if (phase === 'hop' || phase === 'rebound') {
    face = 'happy';
  } else if (phase === 'doze') {
    face = 'blink';
    if (ms > 3650) {
      const breath = Math.sin((ms - 3650) * 0.0028);
      y += breath * 2.4;
      tilt += breath * 0.015;
      tailY += Math.sin((ms - 3650) * 0.0028 - 0.55) * 4;
    }
  } else if (phase === 'wake' && ms > 230) {
    face = 'shy';
  }
  const yawn = phase === 'doze' && ms < 1000 ? Math.sin(Math.PI * ms / 1000) : 0;
  const eyesWide = (phase === 'stumble' || phase === 'wake') && ms < 230 || surprise > 0;
  const sleeping = phase === 'doze' && ms > 2810;
  if (phase === 'stretch') {
    const breath = Math.max(0, Math.min(1, (ms - 450) / 1800));
    mouthOpen = Math.sin(breath * Math.PI) * 0.55;
  } else if (phase === 'rub-eyes') {
    mouthOpen = ease(350, 650) * (1 - ease(1800, 2300)) * (0.15 + Math.sin(ms * 0.006) * 0.04);
  } else if (phase === 'doze') {
    mouthOpen = Math.max(yawn, sleeping ? 0.14 + Math.sin((ms - 3650) * 0.0028) * 0.05 : 0);
  } else if (phase === 'bubble') {
    mouthPucker = ease(350, 800) * (1 - ease(1450, 1750));
  } else if (phase === 'wake') {
    mouthOpen = 0.55 * (1 - ease(100, 350));
  }
  if (face === 'happy') mouthOpen = Math.max(mouthOpen, 0.35 + Math.sin(ms * 0.008) * 0.10);
  mouthOpen = Math.max(mouthOpen, surprise * 0.7);
  const resting = phase === 'doze' || phase === 'wake';
  const tailInFront = phase === 'tail-play' && ms > 450 && ms < 4000;
  return { x, y, tilt, squash, tailX, tailY, left, right, face, gazeX, gazeY, mouthOpen, mouthPucker, phone, tailContact, tailInFront, bubble, bubbleLift, bubblePop, surprise, yawn, eyesWide, sleeping, resting, ms, holdingSign: phase === 'codex-approval' };
}
