import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { completedLines, FREE_INDEX, isOpen, RULE_ICONS, RULE_LABELS, sortStandings, type CellError } from "../shared/engine";
import type { Cell, DrawEvent, DrawItem, GameView, Note, RuleType, StageView } from "../shared/types";
import { usePrefs, type Scope } from "./prefs";
import { sfx } from "./sound";
import { Badge, Button, cx } from "./ui";
import type { Reveal } from "./useGame";

/* ------------------------------ 数字ボール ------------------------------ */

export function Ball({ n, tone = "gold", className, animate }: {
  n: ReactNode; tone?: "gold" | "rose" | "dim" | "hidden"; className?: string; animate?: boolean;
}) {
  return (
    <span className={cx(
      "ball w-[2.1em] shrink-0 tabular-nums",
      tone === "rose" && "ball-rose", tone === "dim" && "ball-dim", tone === "hidden" && "ball-hidden",
      animate && "animate-pop", className,
    )}>
      <span className="text-[0.95em]">{n}</span>
    </span>
  );
}

const ITEM_STATUS: Record<DrawItem["status"], string | null> = { new: null, already: "抽選済み", out: "範囲外" };

function NoteList({ notes, big, clamp }: { notes: Note[]; big?: boolean; clamp?: boolean }) {
  if (notes.length === 0) return null;
  return (
    <ul className={cx("space-y-1.5", big ? "text-[0.5em]" : "text-sm")}>
      {notes.map((note, i) => (
        <li key={i} className="leading-snug">
          <span className="font-bold text-navy">{note.title}</span>
          {note.detail && <span className="ml-1.5 text-mute">{note.detail}</span>}
          {note.episode && <p className={cx("text-navy/90", clamp && "line-clamp-4")}>{note.episode}</p>}
        </li>
      ))}
    </ul>
  );
}

/** 発表された数字の並び。未公開分は「?」で枠だけ見せる */
function ItemRow({ items, total, big }: { items: DrawItem[]; total?: number; big?: boolean }) {
  const hidden = Math.max(0, (total ?? items.length) - items.length);
  return (
    <div className="flex flex-wrap items-start justify-center gap-[0.5em]">
      {items.map((it) => (
        <div key={it.number} className="animate-pop flex w-[2.6em] flex-col items-center gap-[0.2em]">
          <Ball n={it.number} tone={it.status === "new" ? "gold" : "dim"} />
          {(it.label || ITEM_STATUS[it.status]) && (
            <span className={cx("text-center leading-tight font-bold", big ? "text-[0.3em]" : "text-[11px]", it.status === "new" ? "text-coral-ink" : "text-mute")}>
              {[it.label, ITEM_STATUS[it.status]].filter(Boolean).join("・")}
            </span>
          )}
        </div>
      ))}
      {Array.from({ length: hidden }, (_, i) => (
        <div key={`h${i}`} className="flex w-[2.6em] justify-center">
          <Ball n="?" tone="hidden" />
        </div>
      ))}
    </div>
  );
}

const RuleTitle = ({ type, title, big }: { type: RuleType; title?: string; big?: boolean }) => (
  <p className={cx("font-black tracking-wide", big ? "text-[0.62em]" : "text-base", type === "normal" ? "text-mute" : "text-pop")}>
    <span className="mr-[0.3em]" aria-hidden>{RULE_ICONS[type]}</span>
    {title ?? RULE_LABELS[type]}
  </p>
);

/** 同じエピソード（例: 誕生日の「月」と「日」）は1つにまとめ、対象の数字を並べて示す */
function groupNotes(items: DrawItem[]): Note[] {
  const groups = new Map<string, { numbers: number[]; note: Note }>();
  for (const it of items) {
    for (const note of it.notes) {
      const key = [note.title, note.detail, note.episode].join("\u0000");
      const group = groups.get(key) ?? { numbers: [], note };
      group.numbers.push(it.number);
      groups.set(key, group);
    }
  }
  return [...groups.values()].map(({ numbers, note }) => ({ ...note, title: `${numbers.join("・")}｜${note.title}` }));
}

/**
 * 演出中の特殊ルール、または確定した抽選イベントの表示。
 * big は会場スクリーン用（親要素の font-size に比例して全体が大きくなる）。
 * focus は表示量を絞る: 演出中は「いま発表した数字」のエピソードだけ、
 * 複数の数字を開けた後は数字だけを見せる（スクリーンや、カードの上に出す欄で使う）。
 */
export function EventShow({ event, stage, big, focus, className }: {
  event?: DrawEvent; stage?: StageView | null; big?: boolean; focus?: boolean; className?: string;
}) {
  const src = stage ?? event;
  if (!src) return null;
  const type: RuleType = stage ? stage.rule : (event as DrawEvent).type;
  const noted = !focus ? src.items : stage ? src.items.slice(-1) : src.items.length === 1 ? src.items : [];
  const notes = groupNotes(noted);
  return (
    <div className={cx("flex flex-col items-center gap-[0.45em] text-center", className)}>
      <RuleTitle type={type} title={src.title} big={big} />
      {src.subtitle && <p className={cx("font-bold text-navy/90", big ? "text-[0.42em]" : "text-sm")}>{src.subtitle}</p>}
      {src.question && (
        <p className={cx("rounded-[1em] bg-navy/5 px-[1em] py-[0.6em] font-black leading-snug", big ? "text-[0.6em]" : "text-lg")}>
          <span className="mr-[0.3em] text-coral-ink">Q.</span>{src.question}
        </p>
      )}
      <ItemRow items={src.items} total={stage?.total} big={big} />
      {src.message && <p className={cx("max-w-[34em] leading-relaxed text-navy/90", big ? "text-[0.45em]" : "text-sm")}>{src.message}</p>}
      {/* スマホの絞り込み表示では、長いエピソードがカードを画面の外へ押し出さないよう数行に収める */}
      <div className="max-w-[40em] text-left"><NoteList notes={notes} big={big} clamp={focus && !big} /></div>
      {stage && stage.step < stage.total && (
        <p className={cx("animate-pulse font-bold text-mute", big ? "text-[0.36em]" : "text-xs")}>
          {stage.step === 0 ? "まもなく発表…" : `あと ${stage.total - stage.step} 個…`}
        </p>
      )}
    </div>
  );
}

/* ------------------------------ ビンゴカード ------------------------------ */

export function BingoCard({ cells, drawn, fresh, missed, shake, selected, errors, onCell, className }: {
  cells: Cell[];
  /** 開いている数字（自動で開く方式は抽選済みの数字、スタンプ方式は押した数字） */
  drawn?: Set<number>;
  /** 直前に開いた数字（スタンプ演出を付ける） */
  fresh?: Set<number>;
  /** 当たっていたのに押していなかった数字（終了後の答え合わせ） */
  missed?: Set<number>;
  /** 揺らすマス（まだ出ていない数字を押したとき） */
  shake?: number | null;
  selected?: number | null;
  errors?: (CellError | null)[];
  onCell?: (index: number) => void;
  className?: string;
}) {
  const open = drawn ?? new Set<number>();
  const lineCells = useMemo(() => new Set(completedLines(cells, open).flat()), [cells, open]);
  return (
    <div className={cx("@container", className)}>
      <div className="card grid grid-cols-5 gap-[2.2cqw] rounded-[6cqw] p-[3.4cqw]">
        {cells.map((value, i) => {
          const free = i === FREE_INDEX;
          const opened = drawn != null && isOpen(cells, i, open);
          const inLine = opened && lineCells.has(i);
          const isFresh = value != null && fresh?.has(value);
          const isMissed = !opened && value != null && missed?.has(value);
          const label = free ? "FREE（開放済み）" : value == null ? "未入力" : `${value}${inLine ? " ライン完成" : opened ? " 開放済み" : isMissed ? " 見逃し" : ""}`;
          const body = free ? (
            <span className="flex flex-col items-center leading-none">
              <span className="text-[6cqw]" aria-hidden>♥</span>
              <span className="text-[3.2cqw] tracking-widest">FREE</span>
            </span>
          ) : (
            <>
              <span className="text-[7.4cqw] tabular-nums">{value ?? "+"}</span>
              {opened && (
                <span className={cx("absolute top-[6%] right-[9%] text-[3.4cqw]", isFresh && "animate-stamp")} aria-hidden>
                  {inLine ? "★" : "♥"}
                </span>
              )}
              {errors?.[i] && <span className="absolute -top-1 -right-1 grid size-[5cqw] place-items-center rounded-full bg-danger text-[3cqw] text-white">!</span>}
              {isMissed && <span className="absolute bottom-[6%] left-1/2 -translate-x-1/2 text-[2.6cqw] font-black whitespace-nowrap text-coral-ink">見逃し</span>}
            </>
          );
          const cls = cx(
            "cell",
            value == null && !free && "cell-empty",
            (opened || (free && drawn == null)) && "cell-open",
            inLine && "cell-line",
            isFresh && "animate-pop",
            isMissed && "cell-missed",
            shake === i && "animate-[shake_0.1s_linear_4]",
            selected === i && "cell-selected",
            errors?.[i] && "ring-2 ring-danger",
          );
          return onCell && !free ? (
            <button key={i} type="button" className={cls} aria-label={label} aria-pressed={selected === i} onClick={() => onCell(i)}>{body}</button>
          ) : (
            <div key={i} className={cls} aria-label={label} role="img">{body}</div>
          );
        })}
      </div>
    </div>
  );
}

/** 開放済みマスの配置だけを示す小さなカード（数字は見せない） */
export function MiniMask({ mask, className }: { mask: boolean[] | null; className?: string }) {
  if (!mask) return null;
  return (
    <span className={cx("grid w-[2.6em] shrink-0 grid-cols-5 gap-[2px]", className)} aria-hidden>
      {mask.map((on, i) => <span key={i} className={cx("aspect-square rounded-[2px]", on ? "bg-coral" : "bg-navy/10")} />)}
    </span>
  );
}

/* ------------------------------ 抽選ボード・履歴 ------------------------------ */

/** すべての数字の一覧。抽選済みは塗りつぶし、直前に出た数字は金色で示す */
export function NumberBoard({ view, className, columns = 10 }: { view: GameView; className?: string; columns?: number }) {
  const drawn = new Set(view.drawn);
  const latest = new Set(view.draws.filter((d) => !d.cancelled).at(-1)?.opened ?? []);
  const numbers = Array.from({ length: view.settings.max - view.settings.min + 1 }, (_, i) => view.settings.min + i);
  return (
    <div className={cx("@container", className)}>
      <div className="grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: `${12 / columns}cqw`, fontSize: `${36 / columns}cqw` }}>
        {numbers.map((n) => {
          const on = drawn.has(n);
          return (
            <span
              key={n}
              aria-label={`${n}${on ? " 抽選済み" : ""}`}
              className={cx(
                "grid aspect-square place-items-center rounded-full tabular-nums transition",
                latest.has(n) ? "bg-sun font-black text-navy ring-2 ring-navy"
                  : on ? "bg-coral font-black text-white"
                  : "bg-navy/5 font-medium text-navy/35",
              )}
            >
              {n}
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** 抽選イベントの履歴（新しい順） */
export function HistoryList({ view, showCancelled }: { view: GameView; showCancelled?: boolean }) {
  const events = view.draws.filter((d) => showCancelled || !d.cancelled).reverse();
  if (events.length === 0) return <p className="py-4 text-center text-sm text-mute">まだ抽選されていません</p>;
  return (
    <ol className="space-y-1.5">
      {events.map((d) => (
        <li key={d.seq} className={cx("flex items-center gap-2.5 rounded-xl bg-navy/5 px-3 py-2 text-sm", d.cancelled && "opacity-50")}>
          <span className="w-7 shrink-0 text-xs tabular-nums text-mute">#{d.seq}</span>
          <span aria-hidden>{RULE_ICONS[d.type]}</span>
          <span className={cx("min-w-0 flex-1 truncate font-bold", d.cancelled && "line-through")}>{RULE_LABELS[d.type]}</span>
          {d.cancelled && <Badge>取消</Badge>}
          <span className="flex shrink-0 flex-wrap justify-end gap-1 text-[13px]">
            {d.opened.length === 0 && <span className="text-xs text-mute">開放なし</span>}
            {d.opened.map((n) => <Ball key={n} n={n} tone={d.type === "normal" ? "rose" : "gold"} />)}
          </span>
        </li>
      ))}
    </ol>
  );
}

/* ------------------------------ 順位表 ------------------------------ */

export const MEDALS = ["🥇", "🥈", "🥉"];

export function Standings({ view, meId, big, limit }: { view: GameView; meId?: string; big?: boolean; limit?: number }) {
  const teams = sortStandings(view.teams);
  const list = limit ? teams.slice(0, limit) : teams;
  const win = view.settings.winLines;
  if (teams.length === 0) return <p className="py-4 text-center text-sm text-mute">カードを確定したチームがまだありません</p>;
  return (
    <ol className={cx("space-y-[0.45em]", big ? "text-[1em]" : "text-sm")}>
      {list.map((t) => (
        <li
          key={t.id}
          className={cx(
            "flex items-center gap-[0.7em] rounded-[1em] px-[0.8em] py-[0.55em]",
            t.rank ? "bg-sun/30 ring-1 ring-sun-deep/50" : t.id === meId ? "bg-coral/15 ring-1 ring-coral/60" : "bg-navy/5",
          )}
        >
          <span className="w-[2em] shrink-0 text-center text-[1.15em] font-black">
            {t.rank ? (MEDALS[t.rank - 1] ?? `${t.rank}位`) : <span className="text-[0.75em] text-mute">—</span>}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline font-bold">
              <span className="min-w-0 truncate">{t.name}</span>
              {t.id === meId && <span className="ml-1 shrink-0 text-[0.75em] text-coral-ink">（あなた）</span>}
            </span>
            <span className="flex flex-wrap items-center gap-[0.4em] text-[0.78em] text-mute">
              {t.rank ? <span className="font-bold text-navy">{t.rank}位 ビンゴ達成</span> : t.reach > 0 && <span className="font-bold text-coral-ink">リーチ {t.reach}</span>}
              {t.fouls > 0 && <span className="font-bold">おてつき {t.fouls}</span>}
              {t.missed != null && t.missed > 0 && <span className="font-bold text-coral-ink">見逃し {t.missed}</span>}
            </span>
          </span>
          <MiniMask mask={t.mask} />
          <span className="w-[4.6em] shrink-0 text-right font-black tabular-nums">
            <span className="text-[1.3em]">{t.lines}</span>
            <span className="text-[0.75em] text-mute"> / {win} ライン</span>
          </span>
        </li>
      ))}
      {limit && teams.length > limit && <li className="text-center text-[0.8em] text-mute">ほか {teams.length - limit} チーム</li>}
    </ol>
  );
}

/* ------------------------------ 発表の演出 ------------------------------ */

/** 効果音の設定が ON のときだけ鳴らす */
export function useSfx(scope: Scope) {
  const { sound } = usePrefs(scope);
  return useMemo(() => {
    const wrap = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A) => void (sound && fn(...a));
    return {
      roll: wrap(sfx.roll), reveal: wrap(sfx.reveal), step: wrap(sfx.step), open: wrap(sfx.open), win: wrap(sfx.win),
      stamp: wrap(sfx.stamp), miss: wrap(sfx.miss),
    };
  }, [sound]);
}

/**
 * スロットのように数字を回し、だんだん遅くして、最後は本当の当選番号で止める。
 * 当選番号は演出の開始時点で届いているので、止まる数字は必ず本物になる。
 */
function SlotNumber({ min, max, final, ms }: { min: number; max: number; final: number; ms: number }) {
  const [n, setN] = useState(min);
  useEffect(() => {
    let alive = true;
    let gap = 40;
    let elapsed = 0;
    let timer: ReturnType<typeof setTimeout>;
    const stopAt = ms - 280;
    const tick = () => {
      if (!alive) return;
      elapsed += gap;
      if (elapsed >= stopAt) {
        setN(final);
        return;
      }
      setN(min + Math.floor(Math.random() * (max - min + 1)));
      gap = Math.min(280, gap * 1.1);
      timer = setTimeout(tick, gap);
    };
    timer = setTimeout(tick, gap);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [min, max, final, ms]);
  return <>{n}</>;
}

/** 背景で回るスポットライトの光 */
function Rays({ tone }: { tone: "dark" | "light" }) {
  const ray = tone === "dark" ? "rgb(241 203 112 / 0.22)" : "rgb(241 203 112 / 0.32)";
  const vignette = tone === "dark" ? "rgb(38 52 76 / 0.9)" : "rgb(255 248 237 / 0.85)";
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      <div
        className="animate-rays absolute top-1/2 left-1/2 aspect-square w-[240vmax] -translate-x-1/2 -translate-y-1/2"
        style={{ background: `repeating-conic-gradient(from 0deg, ${ray} 0deg 8deg, transparent 8deg 22.5deg)` }}
      />
      <div className="absolute inset-0" style={{ background: `radial-gradient(circle at center, transparent 0 16vmin, ${vignette} 75vmin)` }} />
    </div>
  );
}

const ORBIT_COLORS = ["var(--color-coral)", "var(--color-sky)", "var(--color-sun)", "var(--color-paper)", "var(--color-coral)", "var(--color-sky)"];

/** 抽選中のボールの周りを回る小さなボール */
function Orbit() {
  return (
    <div className="animate-orbit pointer-events-none absolute inset-0" aria-hidden>
      {ORBIT_COLORS.map((color, i) => (
        <span
          key={i}
          className="absolute top-1/2 left-1/2 size-[0.42em] rounded-full shadow-[0_0_0.5em_rgb(255_255_255/0.6)]"
          // 大きなボール（半径 約2.4em）の外側を回るよう、半径 2.95em の軌道に置く
          style={{ background: color, transform: `translate(-50%, -50%) rotate(${i * 60}deg) translateY(-2.95em)` }}
        />
      ))}
    </div>
  );
}

const BURST_COLORS = ["var(--color-coral)", "var(--color-sun)", "var(--color-sky)", "var(--color-paper)"];

/** 発表の瞬間に、中心から粒が弾け飛ぶ */
function Burst() {
  return (
    <div className="pointer-events-none absolute top-1/2 left-1/2" aria-hidden>
      {Array.from({ length: 24 }, (_, i) => {
        const angle = (i / 24) * Math.PI * 2;
        const distance = 34 + (i % 3) * 14;
        const size = 1.4 + (i % 4) * 0.8;
        return (
          <span
            key={i}
            className="animate-burst absolute top-0 left-0 rounded-full"
            style={{
              width: `${size}vmin`,
              height: `${size}vmin`,
              background: BURST_COLORS[i % BURST_COLORS.length],
              animationDelay: `${(i % 5) * 25}ms`,
              ["--dx" as string]: `${Math.cos(angle) * distance}vmin`,
              ["--dy" as string]: `${Math.sin(angle) * distance}vmin`,
            }}
          />
        );
      })}
    </div>
  );
}

/**
 * 全画面の発表演出（ルーレット → 数字の発表 → カードへ反映）。音もここで鳴らす。
 * 通常抽選は暗転してスポットライトの中でルーレットを回し、発表の瞬間に光って揺れる。
 */
export function RevealOverlay({ reveal, view, scope, rollMs }: { reveal: Reveal | null; view: GameView; scope: Scope; rollMs: number }) {
  const play = useSfx(scope);
  const phase = reveal?.phase;
  const seq = reveal?.event.seq;
  useEffect(() => {
    if (phase === "roll") play.roll(rollMs);
    else if (phase === "show") play.reveal();
    else if (phase === "open") play.open();
    // 演出の段階が変わった瞬間にだけ鳴らす
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, seq]);
  if (!reveal) return null;
  const { event } = reveal;
  const item = event.items[0];

  // 特殊ルールの一斉オープン
  if (reveal.phase === "open") {
    return (
      <div className="animate-fade fixed inset-0 z-40 grid place-items-center overflow-hidden bg-paper/95 p-6" aria-live="assertive">
        <Rays tone="light" />
        <div className="animate-quake relative text-[clamp(2.2rem,9vmin,7rem)]">
          <p className="animate-slam text-pop text-center font-display text-[1.7em] font-black italic">OPEN!</p>
          <EventShow event={{ ...event, items: event.items.filter((it) => it.status === "new"), message: undefined }} big />
          {event.opened.length === 0 && <p className="mt-[0.5em] text-center text-[0.45em] text-mute">新しく開く数字はありませんでした</p>}
          <Burst />
        </div>
        <div className="animate-flash pointer-events-none absolute inset-0 bg-white" aria-hidden />
      </div>
    );
  }

  // 通常抽選: ルーレット → 発表
  const rolling = reveal.phase === "roll";
  return (
    <div className="animate-fade fixed inset-0 z-40 grid place-items-center overflow-hidden bg-navy/95 p-6" aria-live="assertive">
      <Rays tone="dark" />
      <div key={reveal.phase} className={cx("relative flex flex-col items-center gap-[0.4em] text-center text-[clamp(2.6rem,13vmin,9rem)]", !rolling && "animate-quake")}>
        <p className={cx("text-[0.36em] font-black tracking-[0.3em] text-paper", rolling ? "animate-throb" : "animate-slam text-sun")}>
          {rolling ? "抽選中…" : "出ました！"}
        </p>
        <div className="relative">
          {rolling ? (
            <span className="animate-wobble inline-block">
              <Ball n={<SlotNumber min={view.settings.min} max={view.settings.max} final={item.number} ms={rollMs} />} className="text-[2.3em]" />
            </span>
          ) : (
            <Ball n={item.number} className="animate-slam text-[2.3em] shadow-[0_0_0_0.07em_var(--color-paper),0_0_1.2em_0.2em_rgb(241_203_112/0.75)]" />
          )}
          {rolling && <Orbit />}
          {!rolling && <Burst />}
        </div>
        {!rolling && view.settings.markMode === "stamp" && (
          <p className="animate-rise text-[0.3em] font-black tracking-wider text-paper">カードから探して、スタンプしよう！</p>
        )}
        {!rolling && item.notes.length > 0 && (
          <div className="animate-rise mt-[0.3em] max-w-[18em] rounded-[0.6em] bg-paper px-[0.7em] py-[0.45em] text-left text-[0.56em] text-navy">
            <p className="mb-[0.2em] text-[0.5em] font-black text-coral-ink">💗 二人にゆかりの数字でした！</p>
            <NoteList notes={item.notes} big />
          </div>
        )}
      </div>
      {!rolling && <div className="animate-flash pointer-events-none absolute inset-0 bg-white" aria-hidden />}
    </div>
  );
}

/* ------------------------------ 勝利の演出 ------------------------------ */

const CONFETTI_COLORS = ["#ef766b", "#82bed1", "#f1cb70", "#26344c", "#d85f54", "#5e9fb6", "#dbae48"];

export function Confetti() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const g = canvas?.getContext("2d");
    if (!canvas || !g) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const resize = () => {
      canvas.width = innerWidth * dpr;
      canvas.height = innerHeight * dpr;
    };
    resize();
    addEventListener("resize", resize);
    const pieces = Array.from({ length: 140 }, () => ({
      x: Math.random(), y: -Math.random() * 1.2, w: 6 + Math.random() * 8, h: 8 + Math.random() * 10,
      vy: 0.12 + Math.random() * 0.22, sway: Math.random() * Math.PI * 2, spin: Math.random() * Math.PI,
      vs: (Math.random() - 0.5) * 6, color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
    }));
    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      g.clearRect(0, 0, canvas.width, canvas.height);
      for (const p of pieces) {
        p.y += p.vy * dt;
        p.sway += dt * 2;
        p.spin += p.vs * dt;
        if (p.y > 1.05) {
          p.y = -0.05;
          p.x = Math.random();
        }
        g.save();
        g.translate((p.x + Math.sin(p.sway) * 0.02) * canvas.width, p.y * canvas.height);
        g.rotate(p.spin);
        g.scale(1, Math.cos(p.sway * 1.7));
        g.fillStyle = p.color;
        g.fillRect((-p.w / 2) * dpr, (-p.h / 2) * dpr, p.w * dpr, p.h * dpr);
        g.restore();
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener("resize", resize);
    };
  }, []);
  return <canvas ref={ref} className="pointer-events-none fixed inset-0 z-40 size-full" aria-hidden />;
}

/** ビンゴ達成の発表。同着は全チームを並べて表示する */
export function WinnerOverlay({ view, meId, scope, onClose, children }: {
  view: GameView; meId?: string; scope: Scope; onClose?: () => void; children?: ReactNode;
}) {
  const play = useSfx(scope);
  const { anim } = usePrefs(scope);
  const winners = view.teams.filter((t) => view.newWinners.includes(t.id));
  const key = winners.map((t) => t.id).join();
  useEffect(() => {
    if (key) play.win();
    // 勝者が決まった瞬間にだけ鳴らす
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (winners.length === 0) return null;
  const mine = winners.some((t) => t.id === meId);
  // 同じ回にビンゴしたチームは、おてつきの少ない順に順位が付く（同じなら同着）
  const ordered = [...winners].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  const rank = ordered[0].rank ?? 1;
  const sameRank = ordered.every((t) => t.rank === rank);
  return (
    <>
      {anim && <Confetti />}
      <div className="animate-fade fixed inset-0 z-30 grid place-items-center bg-paper/92 p-6 text-center backdrop-blur-sm">
        <div className="text-[clamp(1.5rem,7vmin,5rem)]">
          <p className="animate-stamp text-pop font-display text-[2.1em] leading-none font-black italic">BINGO!</p>
          <p className="mt-[0.5em] text-[0.5em] font-bold text-mute">
            {sameRank ? <>{rank === 1 ? "優勝" : `${rank}位`}{winners.length > 1 && `（${winners.length}チーム同着）`}</>
              : "同じ回にビンゴ！ おてつきの少ない順"}
          </p>
          <ul className="mt-[0.3em] space-y-[0.15em]">
            {ordered.map((t) => (
              <li key={t.id} className="animate-pop text-[1em] font-black">
                <span aria-hidden>{sameRank ? "🎉 " : `${MEDALS[(t.rank ?? 1) - 1] ?? ""} `}</span>{t.name}
                {!sameRank && <span className="ml-[0.3em] text-[0.45em] font-bold text-mute">{t.rank}位・おてつき {t.fouls}</span>}
              </li>
            ))}
          </ul>
          {meId && <p className="mt-[0.7em] text-[0.5em] font-bold text-coral-ink">{mine ? "おめでとうございます！！" : "司会者の案内をお待ちください"}</p>}
          <div className="mt-[0.9em] text-base">{children}</div>
          {onClose && <Button variant="soft" className="mt-4" onClick={onClose}>カードを見る</Button>}
        </div>
      </div>
    </>
  );
}
