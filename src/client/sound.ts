/**
 * 効果音。音源ファイルを持たず、Web Audio でその場で合成する。
 * すべての音はマスター音量 → コンプレッサーを通して鳴らす。
 * 音量を大きくしても、重なった瞬間に音割れしないよう自動で抑える。
 */
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;

/** 全体の音量（会場のスピーカーでも聞こえるよう大きめ。音割れはコンプレッサーで防ぐ） */
const MASTER_VOLUME = 1.6;

function audio(): AudioContext | null {
  try {
    if (!ctx) {
      ctx = new AudioContext();
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -12;
      comp.knee.value = 8;
      comp.ratio.value = 6;
      comp.attack.value = 0.003;
      comp.release.value = 0.2;
      master = ctx.createGain();
      master.gain.value = MASTER_VOLUME;
      master.connect(comp).connect(ctx.destination);
    }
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

function envelope(ac: AudioContext, t: number, peak: number, attack: number, dur: number) {
  const env = ac.createGain();
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(peak, t + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  env.connect(master!);
  return env;
}

/** 音程のある音。to を渡すと、鳴っている間に音程が変わる */
function tone(freq: number, start: number, dur: number, type: OscillatorType = "sine", gain = 0.2, to?: number) {
  const ac = audio();
  if (!ac || !master) return;
  const t = ac.currentTime + start;
  const osc = ac.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (to) osc.frequency.exponentialRampToValueAtTime(to, t + dur);
  osc.connect(envelope(ac, t, gain, 0.01, dur));
  osc.start(t);
  osc.stop(t + dur + 0.05);
}

/** ノイズ（スネアの響き・シンバル）。filter で音色を変える */
function noise(start: number, dur: number, gain: number, filter: BiquadFilterType, freq: number, q = 1) {
  const ac = audio();
  if (!ac || !master) return;
  if (!noiseBuffer) {
    noiseBuffer = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  const t = ac.currentTime + start;
  const src = ac.createBufferSource();
  src.buffer = noiseBuffer;
  const f = ac.createBiquadFilter();
  f.type = filter;
  f.frequency.value = freq;
  f.Q.value = q;
  src.connect(f).connect(envelope(ac, t, gain, 0.004, dur));
  src.start(t, Math.random());
  src.stop(t + dur + 0.05);
}

/** シンバルのクラッシュ */
const crash = (start: number, gain = 0.5) => {
  noise(start, 1.8, gain, "highpass", 5000, 0.7);
  noise(start, 0.9, gain * 0.6, "bandpass", 9000, 0.8);
};

/** 低い「ドン」 */
const boom = (start: number, gain = 0.9) => tone(120, start, 0.6, "sine", gain, 40);

/** 和音（金管風）。音程の配列を同時に鳴らす */
const chord = (freqs: number[], start: number, dur: number, gain = 0.12) =>
  freqs.forEach((f) => {
    tone(f, start, dur, "sawtooth", gain);
    tone(f * 1.003, start, dur, "square", gain * 0.4);
  });

export const sfx = {
  /** ドラムロール: スネアの連打がだんだん速く・大きくなり、低音もせり上がる */
  roll(ms: number) {
    const total = ms / 1000;
    let t = 0;
    let gap = 0.085;
    while (t < total) {
      const p = t / total;
      noise(t, 0.07, 0.18 + p * 0.45, "bandpass", 1800 + p * 1400, 0.9);
      tone(180 + p * 60, t, 0.05, "triangle", 0.06 + p * 0.1);
      gap = Math.max(0.028, gap * 0.955);
      t += gap;
    }
    // 下からせり上がるうなり
    tone(70, 0, total, "sawtooth", 0.12, 220);
    tone(140, total * 0.4, total * 0.6, "triangle", 0.1, 440);
  },
  /** 発表の瞬間: ドン ＋ シンバル ＋ 明るい和音 */
  reveal() {
    boom(0);
    crash(0, 0.55);
    chord([523.25, 659.25, 783.99], 0, 1.1, 0.13);
    chord([1046.5], 0.05, 0.9, 0.08);
    [1318.5, 1567.98, 2093].forEach((f, i) => tone(f, 0.12 + i * 0.07, 0.5, "sine", 0.18));
  },
  /** 特殊ルールで数字を1つ公開したとき: ドン ＋ きらめき */
  step() {
    boom(0, 0.6);
    noise(0, 0.4, 0.3, "highpass", 6000, 0.7);
    tone(880, 0, 0.3, "triangle", 0.3);
    tone(1318.5, 0.07, 0.45, "sine", 0.3);
    tone(1760, 0.14, 0.5, "sine", 0.2);
  },
  /** 一斉オープン */
  open() {
    boom(0, 0.8);
    crash(0, 0.5);
    [392, 523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
      tone(f, i * 0.06, 0.6, "triangle", 0.22);
      tone(f, i * 0.06, 0.6, "sawtooth", 0.05);
    });
  },
  /** ゲーム開始: ホイッスル ＋ ドン ＋ 上がっていく和音 */
  start() {
    tone(2600, 0, 0.18, "sine", 0.25, 2900);
    tone(2600, 0.22, 0.32, "sine", 0.25, 3100);
    boom(0.5, 0.9);
    crash(0.5, 0.5);
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      tone(f, 0.5 + i * 0.09, 0.9 - i * 0.1, "sawtooth", 0.1);
      tone(f, 0.5 + i * 0.09, 0.9 - i * 0.1, "triangle", 0.16);
    });
  },
  /** 特殊ルールの始まり: うなりが駆け上がって、ドン ＋ シンバル ＋ 和音 */
  chance() {
    tone(180, 0, 0.55, "sawtooth", 0.14, 900);
    noise(0, 0.55, 0.22, "bandpass", 1500, 0.8);
    boom(0.55, 0.9);
    crash(0.55, 0.55);
    chord([587.33, 739.99, 880], 0.55, 1.0, 0.12);
    chord([1174.66], 0.6, 0.8, 0.07);
  },
  /** ラインが1本そろった */
  line() {
    boom(0, 0.7);
    noise(0, 0.5, 0.3, "highpass", 5500, 0.7);
    chord([659.25, 830.61, 987.77], 0, 0.7, 0.12);
    [1318.5, 1661.2, 1975.5].forEach((f, i) => tone(f, 0.08 + i * 0.07, 0.4, "sine", 0.18));
  },
  /** ビンゴでフィニッシュ（順位は確定前） */
  finish() {
    boom(0, 0.9);
    crash(0, 0.55);
    chord([523.25, 659.25, 783.99, 1046.5], 0, 1.2, 0.12);
    [1046.5, 1318.5, 1567.98, 2093].forEach((f, i) => tone(f, 0.1 + i * 0.08, 0.5, "triangle", 0.18));
  },
  /** 自分のチームがリーチになった */
  reach() {
    [659.25, 880, 1174.66].forEach((f, i) => tone(f, i * 0.09, 0.3, "square", 0.12));
    tone(1760, 0.3, 0.5, "sine", 0.2);
  },
  /** スタンプを押した「ポン」 */
  stamp() {
    tone(520, 0, 0.12, "sine", 0.45, 1040);
    tone(1560, 0.02, 0.16, "triangle", 0.18);
    noise(0, 0.05, 0.2, "bandpass", 2500, 2);
  },
  /** まだ出ていない数字を押したときの「ブッ」 */
  miss() {
    tone(160, 0, 0.18, "square", 0.12, 110);
  },
  /** ビンゴ達成のファンファーレ */
  win() {
    const melody = [523.25, 523.25, 523.25, 659.25, 783.99, 659.25, 783.99, 1046.5];
    const at = [0, 0.14, 0.28, 0.42, 0.62, 0.82, 0.96, 1.16];
    melody.forEach((f, i) => {
      const long = i === melody.length - 1;
      tone(f, at[i], long ? 1.4 : 0.22, "square", 0.14);
      tone(f, at[i], long ? 1.4 : 0.22, "sawtooth", 0.08);
      tone(f / 2, at[i], long ? 1.4 : 0.22, "triangle", 0.16);
    });
    boom(1.16, 0.8);
    crash(1.16, 0.5);
  },
};
