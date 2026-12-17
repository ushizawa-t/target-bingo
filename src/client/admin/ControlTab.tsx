import { useEffect, useRef, useState, type ReactNode } from "react";
import { reservedNumbers, RULE_ICONS, RULE_LABELS, SPECIAL_RULES, spurtPool } from "../../shared/engine";
import { lockDuration } from "../../shared/timing";
import type { DrawItem, GameView, SpecialRule, Stage } from "../../shared/types";
import { Ball, EventShow, HistoryList, NumberBoard, Standings } from "../game";
import { attempt, Badge, Button, confirmDialog, cx, Modal, Panel, StatusBadge } from "../ui";
import type { Act } from "../useGame";
import { destinyDraft, DestinyInputs, destinyNumbers, RULE_HINTS } from "./SetupTabs";

type Run = (type: string, payload?: Record<string, unknown>) => Promise<Record<string, unknown> | undefined>;

/**
 * 直前の抽選の演出が、参加者とスクリーンの画面で終わるまでの残り時間(ms)。
 * この間に次の抽選を確定すると、参加者側では2つ目の演出が飛ばされてしまうので、抽選の操作を止める。
 * サーバー側でも同じ間隔を守らせている（worker/game.ts）。
 */
function useDrawLock(view: GameView): number {
  const count = view.draws.length;
  const type = view.draws.at(-1)?.type;
  const seen = useRef(count);
  const [until, setUntil] = useState(0);
  const [, setTick] = useState(0);
  useEffect(() => {
    // 新しい抽選が届いた瞬間から数える（端末とサーバーの時計のずれに左右されない）
    if (count > seen.current && type) setUntil(Date.now() + lockDuration(type));
    seen.current = count;
  }, [count, type]);
  useEffect(() => {
    if (until <= Date.now()) return;
    const timer = setInterval(() => {
      setTick((n) => n + 1);
      if (Date.now() >= until) clearInterval(timer);
    }, 200);
    return () => clearInterval(timer);
  }, [until]);
  return Math.max(0, until - Date.now());
}

/** 司会者コントロール: 通常抽選、特殊ルール、次の演出、停止・再開、直前操作の取消 */
export function ControlTab({ view, act, goto }: { view: GameView; act: Act; goto: (tab: "lobby" | "result") => void }) {
  const host = view.host!;
  const [busy, setBusy] = useState(false);
  const [rule, setRule] = useState<SpecialRule | null>(null);
  const seq = view.draws.length;
  const active = view.draws.filter((d) => !d.cancelled);
  const last = active.at(-1);
  const total = view.settings.max - view.settings.min + 1;
  const playing = view.status === "playing";
  const stage = host.stageFull;
  const lockMs = useDrawLock(view);
  const reservedLeft = [...reservedNumbers({ memories: host.memories, quizzes: host.quizzes, settings: view.settings })]
    .filter((n) => !view.drawn.includes(n))
    .sort((a, b) => a - b);
  const locked = lockMs > 0;

  // 連打で同じ操作が二重に送られないよう、応答が返るまで操作を止める
  const run: Run = async (type, payload = {}) => {
    if (busy) return undefined;
    setBusy(true);
    const result = await attempt(act(type, payload));
    setBusy(false);
    return result;
  };

  if (view.status === "lobby") {
    return (
      <Panel className="text-center">
        <div className="py-6">
          <div className="text-5xl" aria-hidden>🎬</div>
          <p className="mt-3 text-lg font-black">ゲームはまだ始まっていません</p>
          <p className="mt-1 text-sm text-mute">待機ルームでチームの準備状況を確認してから開始します</p>
          <Button className="mt-4" onClick={() => goto("lobby")}>待機ルームへ</Button>
        </div>
      </Panel>
    );
  }

  const undo = async () => {
    // 演出中はまだ何も開いていないので、演出を中止するだけ（その前の抽選には触れない）
    if (stage) {
      const ok = await confirmDialog({
        title: "演出を中止しますか？",
        body: <>「{stage.title}」の演出を中止します。数字はまだ開いていないので、カードは変わりません。</>,
        ok: "演出を中止する",
        danger: true,
      });
      if (ok) void run("stage:cancel");
      return;
    }
    if (!last) return;
    const ok = await confirmDialog({
      title: "直前の操作を取り消しますか？",
      body: (
        <>
          <span className="font-bold text-navy">#{last.seq} {RULE_LABELS[last.type]}（{last.opened.join("・") || "開放なし"}）</span>
          を取り消します。開いたマスは閉じ、勝敗も計算し直して、全員の画面に反映されます。
        </>
      ),
      ok: "取り消す",
      danger: true,
    });
    if (ok) void run("undo", { expectSeq: seq });
  };

  const finish = async () => {
    const ok = await confirmDialog({ title: "ゲームを終了しますか？", body: "全員の画面に最終結果が表示されます。終了後に再開することもできます。", ok: "終了して結果発表" });
    if (ok && (await run("finish"))) goto("result");
  };

  const winners = view.teams.filter((t) => view.newWinners.includes(t.id));

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <div className="space-y-5">
        {/* 状態と進行ボタン */}
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={view.status} />
          <span className="text-sm text-mute">抽選済み <span className="font-black text-navy">{view.drawn.length}</span> / {total}</span>
          {/* 通常抽選では出ない数字。特殊ルールで出し忘れないように残りを見せる */}
          {reservedLeft.length > 0 && (
            <span className="text-sm text-mute" title={`まだ出ていない二人の数字: ${reservedLeft.join("・")}`}>
              ・まだ出ていない二人の数字 <span className="font-black text-coral-ink">残り {reservedLeft.length} 個</span>
            </span>
          )}
          <span className="flex-1" />
          {playing && <Button size="sm" variant="soft" onClick={() => run("pause")} disabled={busy}>⏸ 一時停止</Button>}
          {view.status === "paused" && <Button size="sm" onClick={() => run("resume")} disabled={busy}>▶ 再開</Button>}
          {view.status === "finished" && <Button size="sm" onClick={() => run("reopen")} disabled={busy}>▶ ゲームを再開</Button>}
          <Button size="sm" variant="soft" onClick={undo} disabled={busy || (!last && !stage) || view.status === "finished"}>↩ 直前の操作を取り消す</Button>
          {view.status !== "finished" && <Button size="sm" variant="soft" onClick={finish} disabled={busy}>🏁 終了</Button>}
        </div>

        {view.status === "won" && view.winPending && (
          // スタンプ方式: ビンゴしたチームがいる。順位はまだ暫定で、司会者の確定で決まる
          <Panel className="animate-rise text-center ring-2 ring-coral">
            <p className="text-pop font-display text-4xl font-black italic">BINGO!</p>
            <p className="mt-1 text-sm text-mute">ビンゴしたチームがいます。順位はまだ暫定です</p>
            <ol className="mx-auto mt-3 max-w-sm space-y-1.5 text-left">
              {[...winners].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99)).map((t) => (
                <li key={t.id} className="flex items-center gap-3 rounded-2xl bg-navy/5 px-3 py-2">
                  <span className="w-12 shrink-0 text-sm font-black">暫定{t.rank}位</span>
                  <span className="min-w-0 flex-1 truncate font-black">{t.name}</span>
                  <span className="shrink-0 text-xs text-mute">おてつき {t.fouls}</span>
                </li>
              ))}
            </ol>
            <p className="mt-3 text-xs leading-relaxed text-mute">
              確定するまでに同じ回でビンゴしたチームは、同時フィニッシュとしておてつきの少ない順に並びます。
              「次の数字が出る前なら間に合いますよ！」と呼びかけてから確定するのがおすすめです。
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button size="lg" variant="rose" onClick={() => run("confirm")} disabled={busy}>🏆 順位を確定して発表</Button>
            </div>
          </Panel>
        )}

        {view.status === "won" && !view.winPending && (
          <Panel className="animate-rise text-center ring-2 ring-sun-deep">
            <p className="text-pop font-display text-4xl font-black italic">BINGO!</p>
            <p className="mt-1 text-sm text-mute">
              {winners[0]?.rank === 1 ? "優勝" : `${winners[0]?.rank}位`}が決まりました{winners.length > 1 && `（${winners.length}チーム同着）`}
            </p>
            <p className="mt-2 text-2xl font-black">{winners.map((t) => t.name).join(" ・ ")}</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button variant="soft" onClick={() => run("continue")} disabled={busy}>▶ 続けて次の順位を決める</Button>
              <Button onClick={finish} disabled={busy}>🏁 終了して結果発表</Button>
            </div>
          </Panel>
        )}

        {/* 読み上げ用: いまの数字とエピソードを大きく表示 */}
        {stage ? (
          <StagePanel stage={stage} run={run} seq={seq} busy={busy} />
        ) : (
          <Panel title="いまの数字（読み上げ用）">
            {last ? (
              <div key={last.seq} className="animate-rise py-2 text-[2.6rem] sm:text-[3.4rem]"><EventShow event={last} big /></div>
            ) : (
              <p className="py-8 text-center text-mute">最初の数字を抽選しましょう</p>
            )}
          </Panel>
        )}

        <Button
          size="lg"
          variant="rose"
          className={cx("w-full !py-6 !text-2xl", playing && !stage && !busy && !locked && "animate-glow")}
          disabled={!playing || !!stage || busy || locked}
          onClick={() => run("draw", { expectSeq: seq })}
        >
          {locked && playing ? (
            // 参加者の画面で演出が流れている間は押せない。理由と残り時間を見せる
            <><span aria-hidden>⏳</span> 演出中… あと {Math.ceil(lockMs / 1000)} 秒</>
          ) : (
            <><span aria-hidden>🎱</span> 数字を抽選する</>
          )}
        </Button>

        <Panel title="特殊ルール（スペシャルチャンス）">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {SPECIAL_RULES.filter((r) => view.settings.rules[r]).map((r) => {
              const note = availability(view, r);
              return (
                <button
                  key={r}
                  type="button"
                  // 使い切った・対象がないルールは押せない（理由はバッジに出す）
                  disabled={!playing || !!stage || busy || locked || !note.ok}
                  onClick={() => setRule(r)}
                  className="flex items-center gap-3 rounded-2xl border border-navy/15 bg-navy/5 p-3 text-left transition hover:border-sun-deep/60 hover:bg-navy/8 active:scale-[0.98] disabled:opacity-40"
                >
                  <span className="text-3xl" aria-hidden>{RULE_ICONS[r]}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-black">{RULE_LABELS[r]}</span>
                    <span className="block text-xs text-mute">{RULE_HINTS[r]}</span>
                    <Badge tone={note.ok ? "gold" : "mute"} className="mt-1.5">{note.text}</Badge>
                  </span>
                </button>
              );
            })}
          </div>
          {SPECIAL_RULES.every((r) => !view.settings.rules[r]) && <p className="py-3 text-center text-sm text-mute">特殊ルールはすべて無効になっています（設定タブで変更できます）</p>}
        </Panel>
      </div>

      <div className="space-y-5">
        <Panel title={`チーム順位（${view.settings.winLines} ラインで勝利）`}><div className="max-h-[26rem] overflow-y-auto pr-1"><Standings view={view} /></div></Panel>
        <Panel title="抽選ボード"><NumberBoard view={view} /></Panel>
        <Panel title="抽選履歴"><div className="max-h-80 overflow-y-auto pr-1"><HistoryList view={view} showCancelled /></div></Panel>
      </div>

      {rule && (
        <RuleModal
          rule={rule}
          view={view}
          onClose={() => setRule(null)}
          onStart={async (payload) => {
            if (await run("stage:start", { rule, expectSeq: seq, ...payload })) setRule(null);
          }}
        />
      )}
    </div>
  );
}

/** ルールごとの「あと何回・何個使えるか」。ok が false のルールは、いまは発動できない */
function availability(view: GameView, rule: SpecialRule): { text: string; ok: boolean } {
  const host = view.host!;
  const { min, max } = view.settings;
  const drawn = new Set(view.drawn);
  const usable = (n?: number) => n != null && n >= min && n <= max && !drawn.has(n);
  switch (rule) {
    case "love": {
      const fresh = host.candidates.filter((c) => c.inRange && !c.drawn).length;
      return fresh > 0 ? { text: `未発表 ${fresh}個`, ok: true } : { text: host.candidates.length ? "すべて発表済み" : "数字が未登録", ok: false };
    }
    case "destiny": {
      // 数字は発動の画面でその場で入力できるので、未登録や発表済みでも押せる
      const numbers = [...new Set([...host.destiny.groom, ...host.destiny.bride])];
      if (numbers.length === 0) return { text: "発動時に入力", ok: true };
      const fresh = numbers.filter(usable).length;
      return { text: fresh > 0 ? `${numbers.length}個 登録済み` : "発表済み（入力し直せます）", ok: true };
    }
    case "anniversary": {
      const dates = host.memories.filter((m) => m.kind === "date");
      const fresh = dates.filter((m) => usable(m.month) || usable(m.day)).length;
      return fresh > 0 ? { text: `記念日 ${fresh}件`, ok: true } : { text: dates.length ? "すべて発表済み" : "記念日が未登録", ok: false };
    }
    case "neighbors":
      return { text: "数字を指定", ok: true };
    case "quiz": {
      const rest = host.quizzes.filter((q) => !host.usedQuizIds.includes(q.id)).length;
      return rest > 0 ? { text: `残り ${rest}問`, ok: true } : { text: host.quizzes.length ? "すべて出題済み" : "クイズが未登録", ok: false };
    }
    case "lastSpurt": {
      const rest = Math.max(0, view.settings.spurtUses - host.spurtUsed);
      if (rest === 0) return { text: "使用済み（残り 0回）", ok: false };
      const fresh = spurtPool({ memories: host.memories, settings: view.settings, draws: view.draws }).filter((p) => !drawn.has(p.number)).length;
      return fresh > 0 ? { text: `残り ${rest}回`, ok: true } : { text: "選べる数字がありません", ok: false };
    }
  }
}

const STATUS_LABEL: Record<DrawItem["status"], string> = { new: "開放されます", already: "抽選済み", out: "範囲外" };

/**
 * 演出の進行。司会者にだけ台本（未発表の数字とエピソード）が見えている。
 * 「次の数字を発表」で1つずつ会場に見せ、「一斉オープン」で全カードを同時に開ける。
 */
function StagePanel({ stage, run, seq, busy }: { stage: Stage; run: Run; seq: number; busy: boolean }) {
  const total = stage.items.length;
  const done = stage.step >= total;
  const single = total === 1;
  const willOpen = stage.items.filter((it) => it.status === "new").length;
  const commit = () => run("stage:commit", { expectSeq: seq });

  return (
    <Panel
      className="animate-rise ring-2 ring-sun-deep/70"
      title={<><span className="mr-1.5" aria-hidden>{RULE_ICONS[stage.rule]}</span>{stage.title} を演出中</>}
      action={<Badge tone="gold">{stage.step} / {total} 発表済み</Badge>}
    >
      {stage.subtitle && <p className="mb-2 font-bold">{stage.subtitle}</p>}
      {stage.question && (
        <p className="mb-3 rounded-2xl bg-navy/5 px-4 py-3 text-xl leading-snug font-black">
          <span className="mr-2 text-coral-ink">Q.</span>{stage.question}
        </p>
      )}

      <ol className="space-y-2">
        {stage.items.map((it, i) => {
          const shown = i < stage.step;
          const next = i === stage.step;
          return (
            <li key={it.number} className={cx("flex items-start gap-3 rounded-2xl p-3 transition", next ? "bg-sun/30 ring-1 ring-sun-deep" : shown ? "bg-navy/5" : "bg-navy/5 opacity-70")}>
              <Ball n={it.number} tone={it.status === "new" ? "gold" : "dim"} className="text-3xl" />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5">
                  {it.label && <Badge tone="rose">{it.label}</Badge>}
                  <Badge tone={it.status === "new" ? "mint" : "mute"}>{STATUS_LABEL[it.status]}</Badge>
                  <Badge tone={shown ? "mute" : next ? "gold" : "mute"}>{shown ? "✓ 発表済み" : next ? "▶ 次に発表" : "未発表"}</Badge>
                </p>
                {it.notes.map((n, k) => (
                  <div key={k} className="mt-1.5 leading-snug">
                    <p className="font-bold text-navy">{n.title}{n.detail && <span className="ml-2 text-sm font-medium text-mute">{n.detail}</span>}</p>
                    {n.episode && <p className="text-base text-navy/95">{n.episode}{n.hideEpisode && <span className="ml-1 text-xs text-mute">（参加者には非表示）</span>}</p>}
                  </div>
                ))}
              </div>
            </li>
          );
        })}
      </ol>

      {stage.message && (
        <div className="mt-3 rounded-2xl bg-navy/5 p-3">
          <p className="text-xs font-bold text-mute">エピソード（{single ? "正解発表" : "すべて発表"}のあとに会場へ表示{stage.hideMessage && "されません・司会者のみ"}）</p>
          <p className="mt-1 text-base leading-relaxed">{stage.message}</p>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {single ? (
          <Button size="lg" variant="rose" className="flex-1" disabled={busy} onClick={async () => {
            // 数字が1つだけのとき（クイズなど）は、発表とオープンを1タップで行う
            if (!done && !(await run("stage:next"))) return;
            void run("stage:commit", { expectSeq: seq });
          }}>
            {stage.rule === "quiz" ? "正解を発表してオープン！" : "発表してオープン！"}
          </Button>
        ) : done ? (
          <Button size="lg" variant="rose" className="animate-glow flex-1" disabled={busy} onClick={commit}>💥 一斉オープン！（{willOpen}個）</Button>
        ) : (
          <>
            <Button size="lg" className="flex-1" disabled={busy} onClick={() => run("stage:next")}>▶ 次の数字を発表（{stage.step + 1} / {total}）</Button>
            <Button variant="soft" disabled={busy} onClick={commit}>残りもまとめてオープン</Button>
          </>
        )}
        <Button variant="ghost" disabled={busy} onClick={() => run("stage:cancel")}>中止</Button>
      </div>
      {willOpen === 0 && <p className="mt-2 text-xs text-mute">※ すべて抽選済み・範囲外のため、新しく開く数字はありません。</p>}
    </Panel>
  );
}

/* ------------------------------ 特殊ルールの発動設定 ------------------------------ */

function RuleModal({ rule, view, onClose, onStart }: {
  rule: SpecialRule; view: GameView; onClose: () => void; onStart: (payload: Record<string, unknown>) => void;
}) {
  const host = view.host!;
  const { min, max } = view.settings;
  const drawn = new Set(view.drawn);
  const [picked, setPicked] = useState<number[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [base, setBase] = useState("");
  // 運命の数字は何度でも発動できる。発動の画面には、まだ出ていない数字だけを最初から入れておく
  // （前回の数字がすべて出ていれば空欄で開き、新しい数字をそのまま打てる）
  const [destiny, setDestiny] = useState(() => {
    const notDrawn = (list: number[]) => list.filter((n) => !view.drawn.includes(n));
    return destinyDraft({ groom: notDrawn(host.destiny.groom), bride: notDrawn(host.destiny.bride) });
  });

  const toggle = (n: number, limit: number) =>
    setPicked((p) => (p.includes(n) ? p.filter((x) => x !== n) : p.length < limit ? [...p, n] : p));

  let body: ReactNode = null;
  let payload: Record<string, unknown> | null = null;
  let startLabel = "演出スタート";

  if (rule === "love" || rule === "lastSpurt") {
    const limit = rule === "love" ? view.settings.loveMax : view.settings.spurtMax;
    const pool = rule === "love"
      ? host.candidates.filter((c) => c.inRange).map((c) => ({ number: c.number, neighbor: false }))
      : spurtPool({ memories: host.memories, settings: view.settings, draws: view.draws });
    const fresh = pool.filter((p) => !drawn.has(p.number));
    const titles = (n: number) => host.candidates.find((c) => c.number === n)?.notes.map((x) => x.title).join("、");
    const auto = () => {
      const rest = [...fresh];
      const count = Math.min(rule === "love" ? Math.min(3, limit) : limit, rest.length);
      setPicked(Array.from({ length: count }, () => rest.splice(Math.floor(Math.random() * rest.length), 1)[0].number));
    };
    payload = picked.length > 0 ? { numbers: picked } : null;
    body = (
      <>
        <div className="mb-3 flex items-center justify-between gap-2">
          <p className="text-sm text-mute">
            発表する数字を選択（<span className="font-black text-navy">{picked.length}</span> / 最大{limit}個）。選んだ順に発表します。
          </p>
          <Button size="sm" variant="soft" onClick={auto} disabled={fresh.length === 0}>🎲 おまかせ</Button>
        </div>
        {pool.length === 0 && <p className="py-6 text-center text-sm text-mute">候補がありません。「二人の数字」タブで登録してください。</p>}
        <ul className="grid gap-1.5 sm:grid-cols-2">
          {pool.map((p) => {
            const order = picked.indexOf(p.number);
            const used = drawn.has(p.number);
            return (
              <li key={p.number}>
                <button
                  type="button"
                  aria-pressed={order >= 0}
                  onClick={() => toggle(p.number, limit)}
                  className={cx("flex w-full items-center gap-3 rounded-2xl border p-2.5 text-left transition", order >= 0 ? "border-sun-deep bg-sun/30" : "border-navy/15 bg-navy/5", used && "opacity-55")}
                >
                  <Ball n={p.number} tone={used ? "dim" : "gold"} className="text-xl" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold">{titles(p.number) ?? "記念日数字の前後賞"}</span>
                    <span className="text-xs text-mute">{used ? "抽選済み" : p.neighbor ? "前後賞" : "未発表"}</span>
                  </span>
                  {order >= 0 && <span className="grid size-6 place-items-center rounded-full bg-sun text-xs font-black text-navy">{order + 1}</span>}
                </button>
              </li>
            );
          })}
        </ul>
        {rule === "lastSpurt" && <p className="mt-3 text-xs text-mute">発動できるのは残り {Math.max(0, view.settings.spurtUses - host.spurtUsed)} 回です。</p>}
      </>
    );
  } else if (rule === "anniversary") {
    const dates = host.memories.filter((m) => m.kind === "date");
    payload = chosen ? { memoryId: chosen } : null;
    body = (
      <>
        <p className="mb-3 text-sm text-mute">発表する記念日を1つ選びます。「月」と「日」の数字が一斉に開きます。</p>
        {dates.length === 0 && <p className="py-6 text-center text-sm text-mute">記念日が登録されていません。</p>}
        <ul className="space-y-1.5">
          {dates.map((m) => (
            <li key={m.id}>
              <button type="button" aria-pressed={chosen === m.id} onClick={() => setChosen(m.id)} className={cx("flex w-full items-center gap-3 rounded-2xl border p-3 text-left", chosen === m.id ? "border-sun-deep bg-sun/30" : "border-navy/15 bg-navy/5")}>
                <span className="flex gap-1 text-xl">{[...new Set([m.month, m.day])].map((n) => <Ball key={n} n={n} tone={drawn.has(n as number) ? "dim" : "gold"} />)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold">{m.title}<span className="ml-2 text-sm font-medium text-mute">{m.month}月{m.day}日</span></span>
                  {m.episode && <span className="block truncate text-xs text-mute">{m.episode}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </>
    );
  } else if (rule === "quiz") {
    payload = chosen ? { quizId: chosen } : null;
    startLabel = "問題を出題する";
    body = (
      <>
        <p className="mb-3 text-sm text-mute">出題するクイズを選びます。問題文が全員の画面に表示され、正解はあなたが発表するまで伏せられます。</p>
        {host.quizzes.length === 0 && <p className="py-6 text-center text-sm text-mute">クイズが登録されていません。</p>}
        <ul className="space-y-1.5">
          {host.quizzes.map((q) => {
            const used = host.usedQuizIds.includes(q.id);
            return (
              <li key={q.id}>
                <button type="button" disabled={used} aria-pressed={chosen === q.id} onClick={() => setChosen(q.id)} className={cx("flex w-full items-center gap-3 rounded-2xl border p-3 text-left disabled:opacity-45", chosen === q.id ? "border-sun-deep bg-sun/30" : "border-navy/15 bg-navy/5")}>
                  <Ball n={q.answer} className="text-xl" tone={drawn.has(q.answer) ? "dim" : "gold"} />
                  <span className="min-w-0 flex-1 font-bold">Q. {q.question}</span>
                  {used ? <Badge>出題済み</Badge> : drawn.has(q.answer) && <Badge>正解は抽選済み</Badge>}
                </button>
              </li>
            );
          })}
        </ul>
      </>
    );
  } else if (rule === "neighbors") {
    const n = base.trim() === "" ? null : Number(base);
    const valid = n != null && Number.isInteger(n) && n >= min && n <= max;
    payload = valid ? { base: n } : null;
    const quick = host.candidates.filter((c) => c.inRange);
    body = (
      <>
        <p className="mb-3 text-sm text-mute">基準の数字と、その前後（−1・+1）を同時に開けます。二人にゆかりの数字から選ぶのがおすすめです。</p>
        <input className="field text-center !text-3xl font-black" inputMode="numeric" value={base} onChange={(e) => setBase(e.target.value.replace(/\D/g, "").slice(0, 2))} placeholder={`${min}〜${max}`} aria-label="基準の数字" autoFocus />
        {quick.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2 text-lg">
            {quick.map((c) => (
              <button key={c.number} type="button" onClick={() => setBase(String(c.number))} title={c.notes.map((x) => x.title).join("、")} aria-label={`基準を ${c.number} にする`}>
                <Ball n={c.number} tone={String(c.number) === base ? "rose" : "gold"} />
              </button>
            ))}
          </div>
        )}
        {valid && (
          <div className="mt-4 flex justify-center gap-4 rounded-2xl bg-navy/5 p-3 text-2xl">
            {[[n - 1, "前賞"], [n, "基準"], [n + 1, "後賞"]].map(([k, label]) => {
              const num = k as number;
              const state = num < min || num > max ? "範囲外" : drawn.has(num) ? "抽選済み" : null;
              return (
                <div key={label} className="flex flex-col items-center gap-1">
                  <Ball n={num} tone={state ? "dim" : "gold"} />
                  <span className="text-xs font-bold text-mute">{label}{state && `・${state}`}</span>
                </div>
              );
            })}
          </div>
        )}
      </>
    );
  } else {
    // この画面で入力した数字を、そのまま発動に使う（保存の操作は要らない）
    const groom = destinyNumbers(destiny.groom);
    const bride = destinyNumbers(destiny.bride);
    const all = [...new Set([...groom, ...bride])];
    const invalid = all.filter((n) => n < min || n > max);
    payload = all.length > 0 && invalid.length === 0 && groom.length <= 3 && bride.length <= 3 ? { groom, bride } : null;
    body = (
      <>
        <p className="mb-3 text-sm text-mute">
          {view.groomName}さん・{view.brideName}さんが選んだ数字（それぞれ最大3個）を一斉に発表します。ここに入力されている数字が、そのまま使われます。
        </p>
        <DestinyInputs view={view} value={destiny} onChange={setDestiny} />
        <div className="mt-2 flex justify-end">
          <Button size="sm" variant="ghost" onClick={() => setDestiny(destinyDraft({ groom: [], bride: [] }))}>入力欄を空にする</Button>
        </div>
        {invalid.length > 0 && <p className="mt-2 text-sm font-bold text-danger" role="alert">{min}〜{max} の数字で入力してください（{invalid.join("・")}）</p>}
        {all.length > 0 && invalid.length === 0 && (
          <div className="mt-4 flex flex-wrap justify-center gap-3 rounded-2xl bg-navy/5 p-3 text-2xl">
            {all.map((n) => (
              <div key={n} className="flex flex-col items-center gap-1">
                <Ball n={n} tone={drawn.has(n) ? "dim" : "gold"} />
                <span className="text-xs font-bold text-mute">{drawn.has(n) ? "抽選済み" : "開放されます"}</span>
              </div>
            ))}
          </div>
        )}
      </>
    );
  }

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={<><span className="mr-2" aria-hidden>{RULE_ICONS[rule]}</span>{RULE_LABELS[rule]}</>}
      footer={
        <>
          <Button variant="soft" onClick={onClose}>やめる</Button>
          <Button variant="rose" disabled={!payload} onClick={() => payload && onStart(payload)}>{startLabel}</Button>
        </>
      }
    >
      {body}
      <p className="mt-4 rounded-2xl bg-navy/5 px-3 py-2 text-xs leading-relaxed text-mute">
        スタートすると、全員の画面にルール名が表示されます。数字はあなたの操作で1つずつ発表され、最後の「一斉オープン」で全カードが同時に開きます。
      </p>
    </Modal>
  );
}
