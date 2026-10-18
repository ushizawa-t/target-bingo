import { useEffect, useMemo, useState, type ReactNode } from "react";
import { completedLines, reachCount } from "../../shared/engine";
import type { GameView } from "../../shared/types";
import { BingoCard, Ball, CueOverlay, EventShow, HistoryList, NumberBoard, ProgressBanner, RevealOverlay, Standings, useSfx, WinnerOverlay } from "../game";
import { teamToken } from "../prefs";
import { unlockAudio } from "../sound";
import { attempt, Badge, Button, ConnectionDot, cx, FullMessage, Logo, Panel, PrefButtons, Segmented, StatusBadge } from "../ui";
import { ROLL_MS, useGame, type Act, type Credential } from "../useGame";
import { CardBuilder } from "./CardBuilder";
import { HintButton } from "./Hints";

/** 参加チーム画面（QRコードの行き先） */
export function PlayApp({ code }: { code: string }) {
  // 司会者から渡された再参加リンク（?t=トークン）で開いた場合は、そのチームとして復帰する
  const [token, setToken] = useState(() => {
    const fromLink = new URLSearchParams(location.search).get("t");
    if (fromLink) {
      teamToken.set(code, fromLink);
      history.replaceState(null, "", location.pathname);
    }
    return teamToken.get(code);
  });
  const cred = useMemo<Credential>(() => (token ? { role: "team", token } : { role: "guest" }), [token]);
  const { view, reveal, connected, fatal, act } = useGame(code, cred);

  // 次回以降の再接続・再読み込みのために、チームの参加トークンを覚えておく
  const remember = (next: string | null) => {
    teamToken.set(code, next);
    setToken(next);
  };

  // トークンを出したのに未参加扱いなら、チームが削除されている。捨てて参加し直せるようにする
  const stale = token != null && view?.role === "guest";
  useEffect(() => {
    if (stale) remember(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stale]);

  if (fatal) {
    return (
      <FullMessage icon="🔍" title="ゲームが見つかりません">
        参加コード「{code}」のゲームは存在しないか、すでに終了して削除されています。
        <a href="/" className="mt-4 block font-bold text-navy underline">コードを入力し直す</a>
      </FullMessage>
    );
  }
  if (!view) return <FullMessage icon="🎯" title="接続しています…" />;

  let body: ReactNode;
  if (!view.me) {
    body = view.status === "lobby" ? <JoinForm view={view} act={act} onJoined={remember} /> : <Spectator view={view} reason="late" />;
  } else if (view.status === "lobby") {
    body = view.me.confirmed ? <Waiting view={view} act={act} /> : <CardBuilder view={view} act={act} />;
  } else if (!view.me.confirmed) {
    body = <Spectator view={view} reason="unconfirmed" />;
  } else {
    body = <Board view={view} act={act} />;
  }

  return (
    <div className="mx-auto min-h-dvh max-w-md" onPointerDown={unlockAudio}>
      <header className="sticky top-0 z-20 flex h-12 items-center justify-between gap-2 bg-paper/90 px-4 backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-2">
          <Logo size="sm" />
          {view.me && <span className="truncate text-sm font-bold text-navy/90">{view.me.name}</span>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <ConnectionDot connected={connected} />
          <PrefButtons scope="play" />
        </div>
      </header>
      <main className="px-4 pt-2 pb-10">{body}</main>
      <RevealOverlay reveal={reveal} view={view} scope="play" rollMs={ROLL_MS} />
      {view.me?.confirmed && <CueOverlay view={view} scope="play" />}
    </div>
  );
}

/* ------------------------------ 参加 ------------------------------ */

function JoinForm({ view, act, onJoined }: { view: GameView; act: Act; onJoined: (token: string) => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const preset = view.settings.teamMode === "preset";
  const open = view.teams.filter((t) => !t.claimed);

  const join = async (type: "join" | "claim", payload: Record<string, unknown>) => {
    setBusy(true);
    const result = await attempt(act(type, payload));
    setBusy(false);
    if (typeof result?.token === "string") onJoined(result.token);
  };

  return (
    <div className="animate-rise pt-8 text-center">
      <p className="text-sm font-bold tracking-widest text-navy">WELCOME</p>
      <h1 className="mt-1 text-2xl leading-snug font-black">{view.title}</h1>
      <p className="mt-3 text-sm leading-relaxed text-mute">
        {view.groomName}さん・{view.brideName}さんにゆかりのある数字を予想して、
        <br />
        チームでビンゴカードを作りましょう！
      </p>

      {/* 司会者が登録済みのチームは、どちらの登録方法でも一覧から選んで参加できる */}
      {(preset || open.length > 0) && (
        <Panel title={preset ? "あなたのチームを選んでください" : "登録済みのチームから選ぶ"} className="mt-6 text-left">
          {open.length === 0 && <p className="py-4 text-center text-sm text-mute">選べるチームがありません。司会者にお声がけください。</p>}
          <div className="grid gap-2">
            {open.map((t) => (
              <Button key={t.id} variant="soft" size="lg" className="justify-between text-left" disabled={busy} onClick={() => join("claim", { teamId: t.id })}>
                <span className="min-w-0 break-words">{t.name}</span><span aria-hidden>→</span>
              </Button>
            ))}
          </div>
        </Panel>
      )}
      {!preset && (
        <form
          className="card mt-6 rounded-3xl p-5 text-left"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) void join("join", { name });
          }}
        >
          <label htmlFor="team" className="text-sm font-bold text-navy">{open.length > 0 ? "新しいチームを作る" : "チーム名"}</label>
          <input id="team" className="field mt-2" value={name} onChange={(e) => setName(e.target.value)} maxLength={20} placeholder="例: 高校バスケ部" autoComplete="off" />
          <Button type="submit" variant="rose" size="lg" className="mt-4 w-full" disabled={busy || !name.trim()}>このチームで参加する</Button>
          <p className="mt-3 text-xs leading-relaxed text-mute">カードは1チームにつき1枚。代表の方のスマホ1台で参加してください。</p>
        </form>
      )}
    </div>
  );
}

function Waiting({ view, act }: { view: GameView; act: Act }) {
  const ready = view.teams.filter((t) => t.confirmed).length;
  return (
    <div className="animate-rise pt-4 text-center">
      <div className="animate-float text-5xl" aria-hidden>🥂</div>
      <h1 className="mt-2 text-xl font-black">準備完了！</h1>
      <p className="mt-1 text-sm text-mute">ゲーム開始までしばらくお待ちください</p>
      <BingoCard cells={view.me!.cells} className="mx-auto mt-5 max-w-xs" />
      <p className="mt-4 text-sm text-mute">
        準備ができたチーム <span className="text-lg font-black text-navy">{ready}</span> / {view.teams.length}
      </p>
      <div className="mt-4 flex flex-col items-center gap-3">
        {/* 確定後もヒントを見返して、必要なら編集に戻れる */}
        <HintButton hints={view.hints} />
        <Button variant="soft" onClick={() => attempt(act("card:edit"))}>カードを編集し直す</Button>
      </div>
    </div>
  );
}

/** カードを持たずに見ている人向け（開始後に来た・未確定のまま開始された） */
function Spectator({ view, reason }: { view: GameView; reason: "late" | "unconfirmed" }) {
  const last = view.draws.filter((d) => !d.cancelled).at(-1);
  return (
    <div className="animate-rise space-y-4 pt-4">
      <Panel className="text-center">
        <div className="text-4xl" aria-hidden>👀</div>
        <h1 className="mt-1 font-black">{reason === "late" ? "ゲームはすでに始まっています" : "カードが未確定のまま開始されました"}</h1>
        <p className="mt-1 text-sm text-mute">参加をご希望の場合は、司会者にお声がけください。このまま観戦できます。</p>
      </Panel>
      {(view.stage || last) && <Panel><EventShow stage={view.stage} event={last} /></Panel>}
      <Panel title="順位"><Standings view={view} /></Panel>
      <Panel title="抽選済みの数字"><NumberBoard view={view} /></Panel>
    </div>
  );
}

/* ------------------------------ ゲーム中 ------------------------------ */

function Board({ view, act }: { view: GameView; act: Act }) {
  const me = view.me!;
  const [tab, setTab] = useState<"history" | "board" | "rank">("history");
  const [dismissed, setDismissed] = useState("");
  const drawn = useMemo(() => new Set(view.drawn), [view.drawn]);
  const last = view.draws.filter((d) => !d.cancelled).at(-1);
  const stampMode = view.settings.markMode === "stamp";
  const play = useSfx("play");

  // スタンプ方式: 自分で押したマスだけが開く。押した直後はサーバーの応答を待たずに見た目へ反映する
  const [pending, setPending] = useState<number[]>([]);
  const [justStamped, setJustStamped] = useState<number | null>(null);
  const [shake, setShake] = useState<number | null>(null);
  const [miss, setMiss] = useState<string | null>(null);
  const stamped = useMemo(() => new Set([...me.stamps, ...pending]), [me.stamps, pending]);
  const opened = stampMode ? stamped : drawn;
  const fresh = useMemo(
    () => (stampMode ? new Set(justStamped != null ? [justStamped] : []) : new Set(last?.opened ?? [])),
    [stampMode, justStamped, last],
  );
  const missed = useMemo(() => new Set(me.missed ?? []), [me.missed]);
  const canStamp = stampMode && (view.status === "playing" || view.status === "won");

  // おてつきの案内は、少し経ったら元の案内に戻す
  useEffect(() => {
    if (!miss) return;
    const timer = setTimeout(() => setMiss(null), 2500);
    return () => clearTimeout(timer);
  }, [miss]);

  // 特殊ルールの演出中に発表された数字（一斉オープンまでは未確定）。押すと「予約」になり、オープンの瞬間に自動でスタンプする
  const announced = useMemo(
    () => new Set(view.stage?.items.filter((it) => it.status === "new").map((it) => it.number) ?? []),
    [view.stage],
  );
  const [reserved, setReserved] = useState<number[]>([]);
  const reservedSet = useMemo(() => new Set(reserved), [reserved]);

  const sendStamp = async (n: number) => {
    setPending((p) => [...p, n]);
    setJustStamped(n);
    setMiss(null);
    play.stamp();
    navigator.vibrate?.(30);
    await attempt(act("stamp", { number: n }));
    setPending((p) => p.filter((x) => x !== n));
  };

  // 一斉オープンで確定した予約は自動でスタンプし、演出が中止された予約は消す
  useEffect(() => {
    if (reserved.length === 0) return;
    const opened = reserved.filter((n) => drawn.has(n));
    const keep = reserved.filter((n) => !drawn.has(n) && announced.has(n));
    if (opened.length === 0 && keep.length === reserved.length) return;
    setReserved(keep);
    opened.forEach((n) => void sendStamp(n));
    // 抽選の確定と、演出の中止にだけ反応する
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawn, announced]);

  const tapCell = async (index: number) => {
    const n = me.cells[index];
    if (n == null || stamped.has(n)) return;
    if (view.status === "paused") return setMiss("一時停止中です。再開までお待ちください");
    if (!drawn.has(n) && announced.has(n)) {
      // 発表されたけれど、まだ一斉オープン前の数字: 予約しておく（もう一度押すと取り消し）
      if (reservedSet.has(n)) {
        setReserved((r) => r.filter((x) => x !== n));
        setMiss(null);
        return;
      }
      setReserved((r) => [...r, n]);
      setMiss(`ナイス！ ${n} は一斉オープンでスタンプされます`);
      play.step();
      navigator.vibrate?.(20);
      return;
    }
    if (!drawn.has(n)) {
      // まだ出ていない数字を押したら「おてつき」。サーバーで回数を数え、順位表に出る
      setShake(index);
      setMiss(`おてつき！ ${n} はまだ出ていません`);
      play.miss();
      navigator.vibrate?.([60, 40, 60]);
      setTimeout(() => setShake((s) => (s === index ? null : s)), 500);
      await attempt(act("stamp", { number: n }));
      return;
    }
    await sendStamp(n);
  };

  const lines = completedLines(me.cells, opened).length;
  const reach = reachCount(me.cells, opened);
  const win = view.settings.winLines;
  const mine = view.teams.find((t) => t.id === me.id);
  // スタンプ方式では、出た数字の一覧（履歴・ボード）はスマホに出さない。数字は会場スクリーンで確かめてもらう。
  // ゲーム終了後は答え合わせのために出す
  const showLists = !stampMode || view.status === "finished";
  const winnersKey = `${view.winPending}:${view.newWinners.join()}`;

  return (
    <div className="space-y-4">
      {view.status === "paused" && <Notice icon="⏸">一時停止中です。再開までお待ちください。</Notice>}
      {view.status === "finished" && (
        <Panel className="animate-rise text-center">
          <p className="text-sm font-bold text-navy">ゲーム終了</p>
          <p className="mt-1 text-2xl font-black">{mine?.rank ? `${mine.rank}位 おめでとうございます！🎉` : "おつかれさまでした！"}</p>
          <p className="mt-1 text-sm text-mute">{lines} ライン完成</p>
          {stampMode && me.missed && (
            <p className="mt-2 text-sm font-bold text-coral-ink">
              {me.missed.length > 0 ? `答え合わせ: 見逃し ${me.missed.length} マス（カードの点線のマス）` : "見逃しゼロ！ 完璧なスタンプでした ✨"}
            </p>
          )}
        </Panel>
      )}

      {/* 進み具合: 色だけでなく数字と言葉でも示す */}
      <div className="flex items-center justify-between gap-3 px-1">
        <div>
          <div className="flex items-center gap-1" aria-hidden>
            {Array.from({ length: win }, (_, i) => (
              <span key={i} className={cx("text-2xl leading-none transition", i < lines ? "text-coral" : "text-navy/15")}>♥</span>
            ))}
          </div>
          <p className="mt-1 text-sm font-bold">
            {mine?.rank ? <span className="text-navy">ビンゴ達成！（{mine.rank}位）</span>
              : <>{lines} / {win} ライン<span className="ml-2 text-mute">あと {Math.max(0, win - lines)} ライン</span></>}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          {view.status !== "playing" && <StatusBadge status={view.status} />}
          {reach > 0 && !mine?.rank && <Badge tone="rose" className="animate-pulse">リーチ {reach}</Badge>}
          {stampMode && (mine?.fouls ?? 0) > 0 && <Badge>おてつき {mine?.fouls}</Badge>}
          <span className="text-xs text-mute">抽選済み {view.drawn.length} 個</span>
        </div>
      </div>

      {view.stage && <Panel className="animate-rise ring-2 ring-sun-deep"><EventShow stage={view.stage} focus /></Panel>}

      {canStamp && (
        <p className="text-center text-sm text-mute">
          {miss ? <span className="font-bold text-coral-ink" role="status">{miss}</span>
            : <>出た数字を見つけたら<span className="font-bold text-navy">マスをタップしてスタンプ！</span><br /><span className="text-xs">まだ出ていない数字を押すと「おてつき」です</span></>}
        </p>
      )}
      <BingoCard cells={me.cells} drawn={opened} fresh={fresh} missed={missed} reserved={reservedSet} shake={shake} onCell={canStamp ? tapCell : undefined} />

      {/* スタンプ方式では、出た数字は発表の演出と会場スクリーンでだけ見せる（聞き逃したら、スクリーンを見に行く）。
          終了後の答え合わせでは表示する */}
      {!view.stage && last && showLists && (
        <Panel key={last.seq} className="animate-rise">
          <p className="mb-2 text-center text-xs font-bold tracking-widest text-mute">いま出た数字</p>
          <div className="text-2xl"><EventShow event={last} /></div>
        </Panel>
      )}

      {showLists ? (
        <div className="flex justify-center">
          <Segmented
            value={tab}
            onChange={setTab}
            options={[{ value: "history", label: "履歴" }, { value: "board", label: "ボード" }, { value: "rank", label: "順位" }]}
          />
        </div>
      ) : (
        <p className="text-center text-xs text-mute">📺 出た数字は、会場のスクリーンで確認できます</p>
      )}
      {showLists && tab === "history" && (
        <Panel title={`出た数字（新しい順）`}>
          <div className="mb-3 flex flex-wrap gap-1.5 text-sm">
            {/* スタンプ方式では、カードにあるかどうかで色を分けない（探す楽しみを残す）。押した数字だけ色を付ける */}
            {[...view.drawn].reverse().map((n) => <Ball key={n} n={n} tone={(stampMode ? stamped.has(n) : me.cells.includes(n)) ? "rose" : "dim"} />)}
            {view.drawn.length === 0 && <span className="text-sm text-mute">まだ抽選されていません</span>}
          </div>
          {view.drawn.length > 0 && <p className="mb-3 text-xs text-mute">{stampMode ? "色つき＝スタンプを押した数字" : "色つき＝あなたのカードにある数字"}</p>}
          <HistoryList view={view} />
        </Panel>
      )}
      {showLists && tab === "board" && <Panel title="抽選ボード"><NumberBoard view={view} /></Panel>}
      {(!showLists || tab === "rank") && <Panel title="チーム順位"><Standings view={view} meId={me.id} /></Panel>}

      <ProgressBanner lines={lines} reach={mine?.rank ? 0 : reach} win={win} active={!mine?.rank && (view.status === "playing" || view.status === "won")} />
      {view.status === "won" && dismissed !== winnersKey && (
        <WinnerOverlay view={view} meId={me.id} scope="play" onClose={() => setDismissed(winnersKey)} />
      )}
    </div>
  );
}

const Notice = ({ icon, children }: { icon: string; children: ReactNode }) => (
  <p className="rounded-2xl bg-navy/5 px-4 py-2.5 text-center text-sm font-bold">
    <span className="mr-1.5" aria-hidden>{icon}</span>{children}
  </p>
);
