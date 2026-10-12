import { useEffect, useRef, useState } from "react";
import { sortStandings } from "../../shared/engine";
import type { GameView, TeamView } from "../../shared/types";
import { HistoryList, NumberBoard, Standings } from "../game";
import { adminKey } from "../prefs";
import { attempt, Badge, Button, confirmDialog, ConnectionDot, cx, Field, FullMessage, joinUrl, Logo, Modal, Panel, QR, StatusBadge, toast } from "../ui";
import { useGame, type Act } from "../useGame";
import { Login, PasscodeWarning, useAdminAuth } from "./AdminApp";
import { ControlTab } from "./ControlTab";
import { NumbersTab, SettingsTab } from "./SetupTabs";

type Tab = "settings" | "numbers" | "lobby" | "control" | "result";
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "settings", label: "設定", icon: "⚙️" },
  { id: "numbers", label: "二人の数字", icon: "💗" },
  { id: "lobby", label: "待機ルーム", icon: "🥂" },
  { id: "control", label: "進行", icon: "🎱" },
  { id: "result", label: "結果", icon: "🏆" },
];

/** /admin/CODE: 司会者パスコードを確認してから、ゲームの管理画面を開く */
export function HostApp({ code }: { code: string }) {
  const { auth, passcodeSet, check } = useAdminAuth();
  if (auth === "checking") return <FullMessage icon="🎯" title="確認しています…" />;
  if (auth === "need") return <Login check={check} />;
  return <HostGame code={code} passcodeSet={passcodeSet} />;
}

const defaultTab = (view: GameView): Tab =>
  view.status === "finished" ? "result" : view.status !== "lobby" ? "control" : view.host!.memories.length === 0 ? "numbers" : "lobby";

function HostGame({ code, passcodeSet }: { code: string; passcodeSet: boolean }) {
  const { view, connected, fatal, act } = useGame(code, { role: "host", key: adminKey.get() }, { immediate: true });
  const [tab, setTab] = useState<Tab | null>(null);

  // 開始・終了したら、対応するタブへ自動で切り替える
  const status = view?.status;
  const prevStatus = useRef(status);
  useEffect(() => {
    const prev = prevStatus.current;
    prevStatus.current = status;
    if (!prev || !status || prev === status) return;
    if (prev === "lobby") setTab("control");
    else if (status === "finished") setTab("result");
    else if (status === "lobby") setTab("lobby");
  }, [status]);

  // 最初に開くタブは接続時の状態から一度だけ決める（操作中に勝手に切り替わらないように）
  const loaded = view?.host != null;
  useEffect(() => {
    if (loaded) setTab((t) => t ?? defaultTab(view as GameView));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  if (fatal === "unauthorized") return <FullMessage icon="🔒" title="パスコードが変更されました"><a href="/admin" className="font-bold text-navy underline">ログインし直す</a></FullMessage>;
  if (fatal) return <FullMessage icon="🔍" title="ゲームが見つかりません"><a href="/admin" className="font-bold text-navy underline">ゲーム一覧へ戻る</a></FullMessage>;
  if (!view?.host) return <FullMessage icon="🎯" title="接続しています…" />;

  const current = tab ?? defaultTab(view);
  const ready = view.teams.filter((t) => t.confirmed).length;

  return (
    <div className="mx-auto min-h-dvh max-w-6xl px-3 pb-16 sm:px-5">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <a href="/admin" title="ゲーム一覧へ"><Logo size="sm" /></a>
          <h1 className="truncate font-black">{view.title}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-sm text-mute">参加コード <span className="font-display text-lg tracking-widest text-navy">{view.code}</span></span>
          <StatusBadge status={view.status} />
          <ConnectionDot connected={connected} />
          <Button size="sm" variant="soft" onClick={() => window.open(`/screen/${view.code}`, "_blank")}>📺 スクリーン表示</Button>
        </div>
      </header>

      <nav className="no-scrollbar sticky top-0 z-20 -mx-3 mb-5 flex gap-1 overflow-x-auto bg-paper/90 px-3 py-2 backdrop-blur-md sm:-mx-5 sm:px-5" aria-label="管理メニュー">
        {TABS.map((t, i) => (
          <button
            key={t.id}
            type="button"
            aria-current={current === t.id ? "page" : undefined}
            onClick={() => setTab(t.id)}
            className={cx("flex shrink-0 items-center gap-1.5 rounded-2xl px-3.5 py-2 text-sm font-bold whitespace-nowrap transition", current === t.id ? "bg-sun text-navy shadow" : "text-mute hover:bg-navy/5 hover:text-navy")}
          >
            <span className={cx("grid size-5 place-items-center rounded-full text-[11px]", current === t.id ? "bg-navy/15" : "bg-navy/8")}>{i + 1}</span>
            <span aria-hidden>{t.icon}</span>{t.label}
            {t.id === "lobby" && view.teams.length > 0 && <span className="text-xs opacity-80">{ready}/{view.teams.length}</span>}
          </button>
        ))}
      </nav>

      {!passcodeSet && <div className="mb-5"><PasscodeWarning /></div>}

      {current === "settings" && <SettingsTab view={view} act={act} />}
      {current === "numbers" && <NumbersTab view={view} act={act} />}
      {current === "lobby" && <LobbyTab view={view} act={act} />}
      {current === "control" && <ControlTab view={view} act={act} goto={setTab} />}
      {current === "result" && <ResultTab view={view} act={act} />}
    </div>
  );
}

/* ================================ 待機ルーム ================================ */

async function copy(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    window.prompt("コピーしてください", text);
  }
}

function LobbyTab({ view, act }: { view: GameView; act: Act }) {
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const url = joinUrl(view.code);
  const lobby = view.status === "lobby";
  const ready = view.teams.filter((t) => t.confirmed).length;
  const waiting = view.teams.length - ready;
  const local = /^(localhost|127\.|\[::1\])/.test(location.host);
  const team = view.teams.find((t) => t.id === editing);

  const start = async () => {
    const ok = await confirmDialog({
      title: "ゲームを開始しますか？",
      body: waiting > 0
        ? <><span className="font-bold text-danger">カード未確定のチームが {waiting} あります。</span>開始すると、未確定のチームは参加できず、カードの編集もできなくなります。</>
        : `${ready} チームで開始します。開始後はカードを編集できません。`,
      ok: "開始する",
    });
    if (ok) void attempt(act("start"));
  };

  const add = async () => {
    if (name.trim() && (await attempt(act("team:add", { name })))) setName("");
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <Panel title="参加用QRコード">
        <div className="text-center">
          <QR text={url} className="mx-auto w-full max-w-64" />
          <p className="text-pop mt-3 font-display text-5xl font-black tracking-[0.2em]">{view.code}</p>
          <p className="mt-1 text-xs break-all text-mute">{url}</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <Button size="sm" variant="soft" onClick={() => copy(url, "参加URLをコピーしました")}>URLをコピー</Button>
            <Button size="sm" variant="soft" onClick={() => window.open(`/screen/${view.code}`, "_blank")}>📺 スクリーンに映す</Button>
          </div>
          {local && (
            <p className="mt-3 rounded-2xl bg-danger/10 px-3 py-2 text-left text-xs leading-relaxed text-danger">
              ⚠️ いまは localhost で開いているため、このQRコードは他の端末から開けません。公開URL（workers.dev など）で管理画面を開き直してください。
            </p>
          )}
        </div>
      </Panel>

      <div className="space-y-5">
        <Panel
          title={`参加チーム（${view.teams.length}）`}
          action={<span className="text-sm text-mute">カード確定 <span className="text-lg font-black text-navy">{ready}</span> / {view.teams.length}</span>}
        >
          {view.teams.length === 0 && (
            <p className="py-8 text-center text-sm leading-relaxed text-mute">
              まだチームがいません。
              <br />
              QRコードを会場のスクリーンに映して、参加を呼びかけましょう。
            </p>
          )}
          <ul className="space-y-1.5">
            {view.teams.map((t) => (
              <li key={t.id} className="flex items-center gap-3 rounded-2xl bg-navy/5 px-3 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold">{t.name}</span>
                  {t.hidden && <span className="text-xs text-mute">参加者には別名で表示中</span>}
                </span>
                <TeamStatus team={t} />
                <Button size="sm" variant="soft" onClick={() => setEditing(t.id)} aria-label={`${t.name} を管理`}>管理</Button>
              </li>
            ))}
          </ul>
          {lobby && (
            <form
              className="mt-3 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void add();
              }}
            >
              <input className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={20} placeholder="チームを事前登録（例: 新郎友人テーブル）" aria-label="事前登録するチーム名" />
              <Button type="submit" variant="soft" disabled={!name.trim()} className="shrink-0">追加</Button>
            </form>
          )}
          {view.settings.teamMode === "preset" && <p className="mt-2 text-xs text-mute">「事前登録」モード: 参加者は、ここに登録されたチームから選んで参加します。</p>}
        </Panel>

        {lobby ? (
          <Panel>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-black">
                  {ready === 0 ? "カードを確定したチームを待っています" : waiting === 0 ? "全チームの準備ができました！" : `あと ${waiting} チームがカード作成中です`}
                </p>
                <p className="text-sm text-mute">1〜{view.settings.max}・{view.settings.winLines}ラインで勝利（設定タブで変更できます）</p>
              </div>
              <Button size="lg" variant="rose" className={cx(ready > 0 && waiting === 0 && "animate-glow")} disabled={ready === 0} onClick={start}>🎬 ゲームを開始する</Button>
            </div>
          </Panel>
        ) : (
          <Panel><p className="text-center text-sm text-mute">ゲームは開始済みです。新しいチームは参加できません。</p></Panel>
        )}
      </div>

      {team && <TeamModal team={team} view={view} act={act} onClose={() => setEditing(null)} />}
    </div>
  );
}

function TeamStatus({ team }: { team: TeamView }) {
  if (team.confirmed) return <Badge tone="mint">✓ カード確定</Badge>;
  if (!team.claimed) return <Badge>未参加</Badge>;
  return <Badge tone="gold">作成中 {team.filled}/24</Badge>;
}

/** チームごとの管理: 名前の編集・非表示、確定の解除、復帰リンク、削除 */
function TeamModal({ team, view, act, onClose }: { team: TeamView; view: GameView; act: Act; onClose: () => void }) {
  const [name, setName] = useState(team.name);
  const lobby = view.status === "lobby";
  const run = (type: string, payload: Record<string, unknown> = {}) => attempt(act(type, { teamId: team.id, ...payload }));

  const remove = async () => {
    const ok = await confirmDialog({ title: `「${team.name}」を削除しますか？`, body: "このチームのカードも消えます。", ok: "削除する", danger: true });
    if (ok && (await run("team:remove"))) onClose();
  };

  return (
    <Modal open onClose={onClose} title={`${team.name} の管理`}>
      <div className="space-y-4">
        <Field label="チーム名（不適切な名前はここで直せます）">
          <div className="flex gap-2">
            <input className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={20} />
            <Button variant="soft" className="shrink-0" disabled={!name.trim() || name === team.name} onClick={() => run("team:rename", { name })}>変更</Button>
          </div>
        </Field>
        <div className="grid gap-2">
          <Button variant="soft" onClick={() => run("team:hide", { hidden: !team.hidden })}>
            {team.hidden ? "チーム名を元どおり表示する" : "チーム名を参加者に見せない（別名で表示）"}
          </Button>
          {lobby && team.confirmed && <Button variant="soft" onClick={() => run("team:unlock")}>カードの確定を解除して編集できるようにする</Button>}
          <Button variant="soft" onClick={() => copy(`${joinUrl(view.code)}?t=${team.token}`, "復帰用リンクをコピーしました")}>
            復帰用リンクをコピー（スマホを替えるとき）
          </Button>
          <Button variant="danger" onClick={remove}>このチームを削除</Button>
        </div>
        <p className="text-xs leading-relaxed text-mute">復帰用リンクを開いた端末は、このチームのカードを引き継ぎます。代表者以外には共有しないでください。</p>
      </div>
    </Modal>
  );
}

/* ================================ 結果 ================================ */

function ResultTab({ view, act }: { view: GameView; act: Act }) {
  const winners = sortStandings(view.teams).filter((t) => t.rank === 1);
  const finished = view.status === "finished";

  const finish = async () => {
    if (await confirmDialog({ title: "ゲームを終了しますか？", body: "全員の画面に最終結果が表示されます。", ok: "終了して結果発表" })) void attempt(act("finish"));
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <div className="space-y-5">
        <Panel className="text-center">
          {winners.length > 0 ? (
            <>
              <p className="text-pop font-display text-4xl font-black italic">Winner</p>
              <p className="mt-2 text-3xl font-black">{winners.map((t) => t.name).join(" ・ ")}</p>
              {winners.length > 1 && <Badge tone="gold" className="mt-2">{winners.length}チーム同着</Badge>}
            </>
          ) : (
            <p className="py-4 text-mute">まだ勝者は決まっていません</p>
          )}
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {finished
              ? <Button variant="soft" onClick={() => attempt(act("reopen"))}>▶ ゲームを再開する</Button>
              : view.status !== "lobby" && <Button onClick={finish}>🏁 終了して結果を確定する</Button>}
          </div>
          {!finished && <p className="mt-2 text-xs text-mute">※ ゲームは終了していません（途中経過です）</p>}
        </Panel>
        <Panel title="最終順位・完成ライン数"><Standings view={view} /></Panel>
      </div>
      <div className="space-y-5">
        <Panel title={`抽選された数字（${view.drawn.length}個）`}><NumberBoard view={view} /></Panel>
        <Panel title="抽選履歴"><HistoryList view={view} showCancelled /></Panel>
      </div>
    </div>
  );
}
