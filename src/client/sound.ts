/** 効果音。音源ファイルを持たず、Web Audio でその場で合成する */
let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** ブラウザは操作があるまで音を鳴らせないため、最初のタップで有効化しておく */
export function unlockAudio() {
  audio();
}

function tone(freq: number, start: number, dur: number, type: OscillatorType = "sine", gain = 0.18) {
  const ac = audio();
  if (!ac) return;
  const osc = ac.createOscillator();
  const env = ac.createGain();
  const t = ac.currentTime + start;
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(gain, t + 0.015);
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(env).connect(ac.destination);
  osc.start(t);
  osc.stop(t + dur + 0.05);
}

export const sfx = {
  /** ドラムロール風に、だんだん間隔が詰まり音程が上がる */
  roll(ms: number) {
    const total = ms / 1000;
    let t = 0;
    let gap = 0.12;
    while (t < total) {
      tone(220 + (t / total) * 420, t, 0.07, "triangle", 0.12);
      gap = Math.max(0.045, gap * 0.94);
      t += gap;
    }
  },
  reveal() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.045, 0.7, "sine", 0.16));
  },
  step() {
    tone(880, 0, 0.18, "sine", 0.14);
    tone(1318.5, 0.07, 0.3, "sine", 0.12);
  },
  open() {
    [392, 523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => tone(f, i * 0.06, 0.5, "triangle", 0.14));
  },
  win() {
    const melody = [523.25, 523.25, 523.25, 659.25, 783.99, 659.25, 783.99, 1046.5];
    const at = [0, 0.14, 0.28, 0.42, 0.62, 0.82, 0.96, 1.16];
    melody.forEach((f, i) => {
      tone(f, at[i], i === melody.length - 1 ? 1.2 : 0.22, "square", 0.08);
      tone(f / 2, at[i], i === melody.length - 1 ? 1.2 : 0.22, "triangle", 0.1);
    });
  },
};
