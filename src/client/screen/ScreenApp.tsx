import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { sortStandings } from "../../shared/engine";
import type { GameView, TeamView } from "../../shared/types";
import { CueOverlay, EventShow, MEDALS, MiniMask, NumberBoard, RevealOverlay, WinnerOverlay } from "../game";
import { unlockAudio } from "../sound";
import { Button, cx, FullMessage, joinUrl, Logo, PrefButtons, QR, StatusBadge } from "../ui";
import { ROLL_MS, useGame } from "../useGame";

/** 会場のスクリーンやプロジェクターに映す表示専用画面（操作はできない） */
export function ScreenApp({ code }: { code: string }) {
  const { view, reveal, fatal } = useGame(code, { role: "guest" });

  if (fatal) return <FullMessage icon="🔍" title="ゲームが見つかりません">参加コード「{code}」をご確認ください。</FullMessage>;
  if (!view) return <FullMessage icon="🎯" title="接続しています…" />;

  const toggleFullscreen = () => {
    // 全画面表示に対応していない端末（iPhone など）では何もしない
    if (document.fullscreenElement) void document.exitFullscreen?.();
    else void document.documentElement.requestFullscreen?.();
  };

  return (
    <div className="flex h-dvh flex-col gap-[1.6vmin] overflow-hidden p-[2.4vmin] text-[2.1vmin]" onPointerDown={unlockAudio}>
      <header className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-baseline gap-[1.2em]">
          <span className="text-[1.5em]"><Logo size="sm" /></span>
          <h1 className="truncate text-[1.5em] font-black">{view.title}</h1>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {view.status !== "lobby" && <span className="font-bold whitespace-nowrap text-mute">参加コード <span className="font-display text-[1.3em] tracking-widest text-navy">{view.code}</span></span>}
          <StatusBadge status={view.status} />
          <PrefButtons scope="screen" />
          <Button size="sm" variant="soft" onClick={toggleFullscreen} aria-label="全画面表示の切り替え">⛶</Button>
        </div>
      </header>

      {view.status === "lobby" ? <Lobby view={view} /> : view.status === "finished" ? <Result view={view} /> : <Live view={view} />}

      <RevealOverlay reveal={reveal} view={view} scope="screen" rollMs={ROLL_MS} />
      <CueOverlay view={view} scope="screen" />
      {view.status !== "lobby" && <LineToasts view={view} />}
      {view.status === "won" && <WinnerOverlay view={view} scope="screen" />}
    </div>
  );
}

/* ------------------------------ 枠に収めるための部品 ------------------------------ */

/**
 * 枠の高さに入る行数だけを並べ、入りきらない分は「ほか N チーム」とまとめる。
 * 列数は枠の幅から決める（1行に minWidth[em] を確保できる範囲で、最大 maxColumns 列）。
 * スクリーンはスクロールできないので、切れて見えなくなる項目や、潰れて読めない名前を作らない。
 */
function FitGrid<T>({ items, minWidth, maxColumns, keyOf, render, more }: {
  items: T[]; minWidth: number; maxColumns: number; keyOf: (item: T) => string; render: (item: T) => ReactNode; more: (rest: number) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ rows: 99, columns: 1 });
  const count = items.length;
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => {
      const list = box.firstElementChild as HTMLElement | null;
      const row = list?.firstElementChild as HTMLElement | null;
      if (!list || !row) return;
      const gap = parseFloat(getComputedStyle(list).rowGap) || 0;
      // 登場アニメーション中は見た目の高さが縮んでいるので、変形の影響を受けない offsetHeight で測る
      const height = row.offsetHeight;
      if (height <= 0) return;
      const rows = Math.max(1, Math.floor((box.clientHeight + gap) / (height + gap)));
      const em = parseFloat(getComputedStyle(box).fontSize) || 16;
      const byWidth = Math.max(1, Math.min(maxColumns, Math.floor(box.clientWidth / (minWidth * em))));
      // 1列で全部入るなら、無理に列を分けない
      const columns = Math.min(byWidth, Math.max(1, Math.ceil(count / rows)));
      setFit((prev) => (prev.rows === rows && prev.columns === columns ? prev : { rows, columns }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [count, minWidth, maxColumns]);

  const capacity = fit.rows * fit.columns;
  const overflow = count > capacity;
  const shown = overflow ? items.slice(0, capacity - 1) : items;
  return (
    <div ref={ref} className="min-h-0 flex-1 overflow-hidden">
      <ul className="grid gap-[0.5em]" style={{ gridTemplateColumns: `repeat(${fit.columns}, minmax(0, 1fr))` }}>
        {shown.map((item) => <li key={keyOf(item)} className="min-w-0">{render(item)}</li>)}
        {overflow && (
          <li className="grid place-items-center rounded-[0.9em] bg-navy/5 px-[0.7em] py-[0.45em] font-bold text-mute">{more(count - shown.length)}</li>
        )}
      </ul>
    </div>
  );
}

/** 中身が枠より大きいときだけ、全体を縮めて中央に収める（長い問題文やエピソードが切れないように） */
function FitBox({ children }: { children: ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const box = outer.current;
    const content = inner.current;
    if (!box || !content) return;
    const measure = () => {
      // offsetHeight は縮小前の高さを返すので、そのまま比率を出せる
      const next = Math.min(1, box.clientHeight / content.offsetHeight);
      setScale(Number.isFinite(next) && next > 0 ? next : 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={outer} className="relative size-full min-h-0 overflow-hidden">
      <div ref={inner} className="absolute inset-x-0 top-1/2 origin-center" style={{ transform: `translateY(-50%) scale(${scale})` }}>{children}</div>
    </div>
  );
}

const Pill = ({ tone, children }: { tone: "ok" | "hot" | "mute"; children: ReactNode }) => (
  <span className={cx(
    "shrink-0 rounded-full px-[0.7em] py-[0.15em] text-[0.72em] font-bold whitespace-nowrap",
    tone === "ok" && "bg-sky/45 text-navy", tone === "hot" && "bg-coral/20 text-coral-ink", tone === "mute" && "bg-navy/8 text-mute",
  )}>
    {children}
  </span>
);

/** 順位表の1行（スクリーン用に1行へ収めた形） */
function TeamRow({ team, win, pending }: { team: TeamView; win: number; pending?: boolean }) {
  return (
    <div className={cx("flex items-center gap-[0.6em] rounded-[0.9em] px-[0.7em] py-[0.45em]", team.rank ? "bg-sun/35 ring-1 ring-sun-deep/70" : "bg-navy/5")}>
      <span className="w-[1.8em] shrink-0 text-center text-[1.1em] leading-none font-black">
        {/* 司会者が確定するまでは、メダルではなくフィニッシュの旗を出す */}
        {pending ? "🏁" : team.rank ? (MEDALS[team.rank - 1] ?? `${team.rank}`) : <span className="text-[0.8em] text-mute">—</span>}
      </span>
      <span className="min-w-0 flex-1 truncate font-bold">{team.name}</span>
      {!team.rank && team.reach > 0 && <Pill tone="hot">リーチ {team.reach}</Pill>}
      {team.fouls > 0 && <Pill tone="mute">おてつき {team.fouls}</Pill>}
      {team.missed != null && team.missed > 0 && <Pill tone="mute">見逃し {team.missed}</Pill>}
      <MiniMask mask={team.mask} />
      <span className="shrink-0 font-black whitespace-nowrap tabular-nums">
        <span className="text-[1.25em]">{team.lines}</span>
        <span className="text-[0.75em] text-mute"> / {win}</span>
      </span>
    </div>
  );
}

const moreTeams = (rest: number) => `ほか ${rest} チーム`;

/**
 * どこかのチームのラインがそろったら、画面の端に「〇〇 2ライン目！」と数秒出す（司会者の実況用）。
 * 勝利に必要なライン数に届いたときは、BINGO の発表に任せて出さない。
 */
function LineToasts({ view }: { view: GameView }) {
  const prev = useRef<Map<string, number> | null>(null);
  const [toasts, setToasts] = useState<{ id: string; name: string; lines: number }[]>([]);
  const win = view.settings.winLines;
  const signature = view.teams.map((t) => `${t.id}:${t.lines}`).join();
  useEffect(() => {
    const before = prev.current;
    prev.current = new Map(view.teams.map((t) => [t.id, t.lines]));
    if (!before) return;
    const added = view.teams
      .filter((t) => t.lines > (before.get(t.id) ?? 0) && t.lines < win)
      .map((t) => ({ id: `${t.id}-${t.lines}-${Date.now()}`, name: t.name, lines: t.lines }));
    if (added.length === 0) return;
    setToasts((list) => [...list, ...added].slice(-4));
    const ids = added.map((a) => a.id);
    setTimeout(() => setToasts((list) => list.filter((x) => !ids.includes(x.id))), 4000);
    // ライン数が変わった瞬間にだけ反応する
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed right-[2.4vmin] bottom-[2.4vmin] z-20 flex flex-col items-end gap-[1vmin] text-[2.6vmin]" aria-live="polite">
      {toasts.map((t) => (
        <p key={t.id} className="animate-slam rounded-full bg-sun px-[1.1em] py-[0.45em] font-black text-navy shadow-[0_0.2em_0_var(--color-sun-deep),0_0.4em_1.4em_rgb(38_52_76/0.25)]">
          🎉 {t.name} <span className="text-coral-ink">{t.lines}ライン目！</span>
        </p>
      ))}
    </div>
  );
}

const HINT_INTERVAL_MS = 7000;

/** 参加を待つ間、クイズのヒント（問題文）を1問ずつ順番に見せる。ヒントが無ければ案内文を出す */
function HintTicker({ hints, fallback }: { hints: string[]; fallback: string }) {
  const [tick, setTick] = useState(0);
  const count = hints.length;
  useEffect(() => {
    if (count < 2) return;
    const timer = setInterval(() => setTick((n) => n + 1), HINT_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [count]);
  if (count === 0) return <p className="mt-[0.8em] text-center text-[1.05em] text-mute">{fallback}</p>;
  const index = tick % count;
  return (
    <div className="mt-[0.8em] rounded-[1em] bg-sun/40 px-[1.1em] py-[0.7em]">
      <p className="text-[0.85em] font-bold text-mute">
        <span aria-hidden>💡 </span>クイズのヒント {index + 1} / {count}　答えの数字を予想して、カードに入れておこう！
      </p>
      {/* 問題ごとに高さが変わって上のチーム一覧が動かないよう、3行ぶんの高さを確保する */}
      <p key={index} className="animate-rise mt-[0.2em] line-clamp-3 min-h-[3.9em] text-[1.15em] leading-[1.3] font-black">
        <span className="mr-[0.3em] text-coral-ink">Q.</span>{hints[index]}
      </p>
    </div>
  );
}

/* ------------------------------ 各状態の画面 ------------------------------ */

function Lobby({ view }: { view: GameView }) {
  const ready = view.teams.filter((t) => t.confirmed).length;
  return (
    <main className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] gap-[2.4vmin]">
      <section className="card flex min-h-0 flex-col items-center justify-center gap-[1.4em] rounded-[2em] p-[2em] text-center">
        <p className="text-[1.6em] font-black">スマホで読み取って参加！</p>
        <QR text={joinUrl(view.code)} className="w-[min(46vmin,70%)]" />
        <div>
          <p className="text-[0.95em] text-mute">{location.host} で参加コードを入力</p>
          <p className="text-pop font-display text-[4.2em] leading-tight font-black tracking-[0.25em]">{view.code}</p>
        </div>
      </section>
      <section className="card flex min-h-0 flex-col rounded-[2em] p-[1.6em]">
        <div className="mb-[0.8em] flex items-end justify-between gap-4">
          <h2 className="text-[1.5em] font-black whitespace-nowrap">参加チーム</h2>
          <p className="font-bold whitespace-nowrap text-mute">
            準備完了 <span className="text-[1.7em] font-black text-navy">{ready}</span> / {view.teams.length} チーム
          </p>
        </div>
        {view.teams.length === 0 ? (
          <div className="grid flex-1 place-items-center text-center text-mute">
            <div>
              <div className="animate-float text-[4em]" aria-hidden>🥂</div>
              <p className="mt-2 text-[1.2em]">最初のチームの参加をお待ちしています</p>
            </div>
          </div>
        ) : (
          <FitGrid
            items={view.teams}
            minWidth={12}
            maxColumns={3}
            keyOf={(t) => t.id}
            more={moreTeams}
            render={(t) => (
              <div className={cx("animate-pop flex items-center justify-between gap-2 rounded-[0.9em] px-[0.9em] py-[0.5em]", t.confirmed ? "bg-sky/30 ring-1 ring-sky-deep/50" : "bg-navy/5")}>
                <span className="min-w-0 truncate text-[1.1em] font-bold">{t.name}</span>
                {t.confirmed ? <Pill tone="ok">✓ 準備OK</Pill> : t.claimed ? <Pill tone="mute">作成中 {t.filled}/24</Pill> : <Pill tone="mute">未参加</Pill>}
              </div>
            )}
          />
        )}
        <HintTicker hints={view.hints} fallback={`${view.groomName}さん・${view.brideName}さんにゆかりの数字を予想して、カードを作ろう！`} />
      </section>
    </main>
  );
}

function Live({ view }: { view: GameView }) {
  const last = view.draws.filter((d) => !d.cancelled).at(-1);
  const total = view.settings.max - view.settings.min + 1;
  const teams = sortStandings(view.teams);
  const win = view.settings.winLines;
  return (
    <main className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-[2.4vmin]">
      <section className="card relative min-h-0 overflow-hidden rounded-[2em] p-[1.6em]">
        {view.status === "paused" && <span className="absolute top-[1.2em] left-[1.2em] z-10"><Pill tone="mute">⏸ 一時停止中</Pill></span>}
        <FitBox>
          {view.stage || last ? (
            <div key={view.stage ? `s${view.stage.step}` : `e${last?.seq}`} className="text-[min(9.5vmin,6.2vw)]">
              <EventShow stage={view.stage} event={last} big focus />
            </div>
          ) : (
            <div className="text-center">
              <div className="animate-float text-[7em]" aria-hidden>🎯</div>
              <p className="mt-2 text-[2em] font-black">ゲームスタート！</p>
              <p className="mt-1 text-[1.2em] text-mute">{win} ライン完成で勝利です</p>
            </div>
          )}
        </FitBox>
      </section>
      <div className="flex min-h-0 flex-col gap-[2.4vmin]">
        <section className="card rounded-[2em] p-[1.3em]">
          <div className="mb-[0.5em] flex items-baseline justify-between">
            <h2 className="font-black">抽選ボード</h2>
            <p className="font-bold text-mute"><span className="text-[1.5em] font-black text-navy">{view.drawn.length}</span> / {total}</p>
          </div>
          {/* スタンプ方式: 最新の数字を押したチームの数と、いちばん早く押したチーム（司会者の実況用） */}
          {view.stampInfo && (
            <div className="mb-[0.6em] flex flex-wrap items-center gap-[0.5em] text-[0.9em]">
              <Pill tone="ok">🖐 スタンプ {view.stampInfo.stamped} チーム</Pill>
              {view.stampInfo.fastest && (
                <span className="min-w-0 truncate font-bold">
                  <span className="text-coral-ink">⚡ 最速</span> {view.stampInfo.fastest.name}
                  <span className="ml-[0.3em] text-mute">{(view.stampInfo.fastest.ms / 1000).toFixed(1)}秒</span>
                </span>
              )}
            </div>
          )}
          {/* 順位表に高さを残すため、スクリーンでは横長（15列）に並べる */}
          <NumberBoard view={view} columns={total > 50 ? 15 : 10} />
        </section>
        <section className="card flex min-h-0 flex-1 flex-col rounded-[2em] p-[1.3em]">
          <h2 className="mb-[0.5em] font-black">チーム順位（{win} ラインで勝利）</h2>
          <FitGrid items={teams} minWidth={15} maxColumns={2} keyOf={(t) => t.id} more={moreTeams} render={(t) => <TeamRow team={t} win={win} pending={view.winPending && view.newWinners.includes(t.id)} />} />
        </section>
      </div>
    </main>
  );
}

function Result({ view }: { view: GameView }) {
  const teams = sortStandings(view.teams);
  return (
    <main className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-[2.4vmin]">
      <section className="card flex min-h-0 flex-col rounded-[2em] p-[1.6em]">
        <h2 className="text-pop mb-[0.4em] text-center font-display text-[3em] leading-tight font-black italic">Result</h2>
        <div className="flex min-h-0 flex-1 flex-col text-[1.25em]">
          <FitGrid items={teams} minWidth={15} maxColumns={2} keyOf={(t) => t.id} more={moreTeams} render={(t) => <TeamRow team={t} win={view.settings.winLines} />} />
        </div>
      </section>
      <section className="card flex min-h-0 flex-col justify-center rounded-[2em] p-[1.6em]">
        <h2 className="mb-[0.6em] font-black">抽選された数字（{view.drawn.length} 個）</h2>
        <NumberBoard view={view} />
        <p className="mt-[1.2em] text-center text-[1.3em] font-black">ご参加ありがとうございました！🥂</p>
      </section>
    </main>
  );
}
