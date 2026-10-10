import { useEffect, useRef } from "react";
import type { GameView } from "../../shared/types";
import { EventShow, NumberBoard, RevealOverlay, Standings, useSfx, WinnerOverlay } from "../game";
import { unlockAudio } from "../sound";
import { Badge, Button, cx, FullMessage, joinUrl, Logo, PrefButtons, QR, StatusBadge } from "../ui";
import { ROLL_MS, useGame } from "../useGame";

/** 会場のスクリーンやプロジェクターに映す表示専用画面（操作はできない） */
export function ScreenApp({ code }: { code: string }) {
  const { view, reveal, fatal } = useGame(code, { role: "guest" });
  const play = useSfx("screen");

  // 「次の演出」で数字が1つ公開されるたびに音を鳴らす
  const step = view?.stage?.step ?? 0;
  const prevStep = useRef(0);
  useEffect(() => {
    if (step > prevStep.current) play.step();
    prevStep.current = step;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  if (fatal) return <FullMessage icon="🔍" title="ゲームが見つかりません">参加コード「{code}」をご確認ください。</FullMessage>;
  if (!view) return <FullMessage icon="🎯" title="接続しています…" />;

  return (
    <div className="flex h-dvh flex-col gap-[1.6vmin] overflow-hidden p-[2.4vmin] text-[2.1vmin]" onPointerDown={unlockAudio}>
      <header className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-baseline gap-[1.2em]">
          <span className="text-[1.5em]"><Logo size="sm" /></span>
          <h1 className="truncate text-[1.5em] font-black">{view.title}</h1>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {view.status !== "lobby" && <span className="font-bold text-mute">参加コード <span className="font-display text-[1.3em] tracking-widest text-gold">{view.code}</span></span>}
          <StatusBadge status={view.status} />
          <PrefButtons scope="screen" />
          <Button size="sm" variant="soft" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())} aria-label="全画面表示の切り替え">⛶</Button>
        </div>
      </header>

      {view.status === "lobby" ? <Lobby view={view} /> : view.status === "finished" ? <Result view={view} /> : <Live view={view} />}

      <RevealOverlay reveal={reveal} view={view} scope="screen" rollMs={ROLL_MS} />
      {view.status === "won" && <WinnerOverlay view={view} scope="screen" />}
    </div>
  );
}

function Lobby({ view }: { view: GameView }) {
  const ready = view.teams.filter((t) => t.confirmed).length;
  return (
    <main className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] gap-[2.4vmin]">
      <section className="glass flex flex-col items-center justify-center gap-[1.4em] rounded-[2em] p-[2em] text-center">
        <p className="text-[1.6em] font-black">スマホで読み取って参加！</p>
        <QR text={joinUrl(view.code)} className="w-[min(46vmin,70%)]" />
        <div>
          <p className="text-[0.95em] text-mute">{location.host} で参加コードを入力</p>
          <p className="text-gilded font-display text-[4.2em] leading-tight font-black tracking-[0.25em]">{view.code}</p>
        </div>
      </section>
      <section className="glass flex min-h-0 flex-col rounded-[2em] p-[1.6em]">
        <div className="mb-[0.8em] flex items-end justify-between">
          <h2 className="text-[1.5em] font-black">参加チーム</h2>
          <p className="font-bold text-mute">
            準備完了 <span className="text-[1.7em] font-black text-gold">{ready}</span> / {view.teams.length} チーム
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
          <ul className="grid min-h-0 flex-1 auto-rows-min grid-cols-2 content-start gap-[0.6em] overflow-hidden">
            {view.teams.map((t) => (
              <li key={t.id} className={cx("animate-pop flex items-center justify-between gap-2 rounded-[1em] px-[1em] py-[0.7em]", t.confirmed ? "bg-mint/12 ring-1 ring-mint/40" : "bg-white/6")}>
                <span className="truncate text-[1.15em] font-bold">{t.name}</span>
                {t.confirmed ? <Badge tone="mint">✓ 準備OK</Badge> : t.claimed ? <Badge>カード作成中 {t.filled}/24</Badge> : <Badge>未参加</Badge>}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-[0.8em] text-center text-[1.05em] text-mute">
          {view.groomName}さん・{view.brideName}さんにゆかりの数字を予想して、カードを作ろう！
        </p>
      </section>
    </main>
  );
}

function Live({ view }: { view: GameView }) {
  const last = view.draws.filter((d) => !d.cancelled).at(-1);
  const total = view.settings.max - view.settings.min + 1;
  return (
    <main className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-[2.4vmin]">
      <section className="glass relative grid min-h-0 place-items-center overflow-hidden rounded-[2em] p-[1.6em]">
        {view.status === "paused" && <Badge className="absolute top-[1.2em] left-[1.2em] !text-[1em]">⏸ 一時停止中</Badge>}
        {view.stage || last ? (
          <div key={view.stage ? `s${view.stage.step}` : `e${last?.seq}`} className="text-[min(9.5vmin,6.2vw)]">
            <EventShow stage={view.stage} event={last} big />
          </div>
        ) : (
          <div className="text-center">
            <div className="animate-float text-[7em]" aria-hidden>🎯</div>
            <p className="mt-2 text-[2em] font-black">ゲームスタート！</p>
            <p className="mt-1 text-[1.2em] text-mute">{view.settings.winLines} ライン完成で勝利です</p>
          </div>
        )}
      </section>
      <div className="flex min-h-0 flex-col gap-[2.4vmin]">
        <section className="glass rounded-[2em] p-[1.4em]">
          <div className="mb-[0.6em] flex items-baseline justify-between">
            <h2 className="font-black text-gold">抽選ボード</h2>
            <p className="font-bold text-mute"><span className="text-[1.5em] font-black text-cream">{view.drawn.length}</span> / {total}</p>
          </div>
          <NumberBoard view={view} />
        </section>
        <section className="glass min-h-0 flex-1 overflow-hidden rounded-[2em] p-[1.4em]">
          <h2 className="mb-[0.6em] font-black text-gold">チーム順位（{view.settings.winLines} ラインで勝利）</h2>
          <Standings view={view} big limit={6} />
        </section>
      </div>
    </main>
  );
}

function Result({ view }: { view: GameView }) {
  return (
    <main className="grid min-h-0 flex-1 grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-[2.4vmin]">
      <section className="glass min-h-0 overflow-hidden rounded-[2em] p-[1.8em]">
        <h2 className="text-gilded mb-[0.5em] text-center font-display text-[3em] font-black italic">Result</h2>
        <div className="text-[1.35em]"><Standings view={view} big limit={8} /></div>
      </section>
      <section className="glass flex min-h-0 flex-col justify-center rounded-[2em] p-[1.6em]">
        <h2 className="mb-[0.6em] font-black text-gold">抽選された数字（{view.drawn.length} 個）</h2>
        <NumberBoard view={view} />
        <p className="mt-[1.2em] text-center text-[1.3em] font-black">ご参加ありがとうございました！🥂</p>
      </section>
    </main>
  );
}
