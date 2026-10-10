import { useCallback, useEffect, useState } from "react";
import type { GameSummary } from "../../shared/types";
import { adminKey } from "../prefs";
import { attempt, Button, confirmDialog, Field, FullMessage, Logo, Panel, StatusBadge } from "../ui";

/** 管理API（司会者パスコードをヘッダーで送る） */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", "x-admin-key": adminKey.get(), ...init.headers },
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw Object.assign(new Error(body.error ?? "通信に失敗しました。"), { status: res.status });
  return body;
}

type Auth = "checking" | "need" | "ok";

/** パスコードを確認し、通るまでログイン画面を出す */
export function useAdminAuth() {
  const [auth, setAuth] = useState<Auth>("checking");
  const [passcodeSet, setPasscodeSet] = useState(true);
  const check = useCallback(async () => {
    try {
      const res = await api<{ passcode: boolean }>("/api/auth");
      setPasscodeSet(res.passcode);
      setAuth("ok");
      return true;
    } catch (e) {
      // パスコード違い以外（通信エラーなど）は、入力し直しても直らないのでそのまま再試行させる
      setAuth("need");
      return (e as { status?: number }).status === 401 ? false : null;
    }
  }, []);
  useEffect(() => void check(), [check]);
  return { auth, passcodeSet, check };
}

export function Login({ check }: { check: () => Promise<boolean | null> }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  return (
    <main className="mx-auto grid min-h-dvh max-w-sm place-items-center p-6">
      <form
        className="glass animate-rise w-full rounded-3xl p-6 text-center"
        onSubmit={async (e) => {
          e.preventDefault();
          adminKey.set(value);
          const ok = await check();
          if (ok === false) setError("パスコードが違います。");
          else if (ok === null) setError("サーバーに接続できませんでした。");
        }}
      >
        <Logo size="md" />
        <p className="mt-2 text-sm text-mute">司会者・主催者ログイン</p>
        <input
          type="password"
          className="field mt-5 text-center"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="司会者パスコード"
          autoComplete="current-password"
          aria-label="司会者パスコード"
          autoFocus
        />
        {error && <p className="mt-2 text-sm font-bold text-[#ff9aa5]" role="alert">{error}</p>}
        <Button type="submit" size="lg" className="mt-4 w-full" disabled={!value}>ログイン</Button>
        <a href="/" className="mt-4 block text-xs text-mute underline">参加者の方はこちら</a>
      </form>
    </main>
  );
}

export const PasscodeWarning = () => (
  <p className="rounded-2xl border border-[#ff5a6b]/40 bg-[#ff5a6b]/10 px-4 py-3 text-sm leading-relaxed text-[#ffc2c9]">
    ⚠️ 司会者パスコード（ADMIN_KEY）が未設定です。このままだと、URLを知っている人は誰でも管理画面を操作できます。
    本番では <code className="rounded bg-black/30 px-1">npx wrangler secret put ADMIN_KEY</code> で設定してください。
  </p>
);

/** /admin: ゲームの一覧と新規作成 */
export function AdminApp() {
  const { auth, passcodeSet, check } = useAdminAuth();
  const [games, setGames] = useState<GameSummary[] | null>(null);
  const [form, setForm] = useState({ title: "", groomName: "", brideName: "" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await attempt(api<{ games: GameSummary[] }>("/api/games"));
    if (res) setGames(res.games);
  }, []);
  useEffect(() => {
    if (auth === "ok") void load();
  }, [auth, load]);

  if (auth === "checking") return <FullMessage icon="🎯" title="確認しています…" />;
  if (auth === "need") return <Login check={check} />;

  const create = async () => {
    setBusy(true);
    const res = await attempt(api<{ code: string }>("/api/games", { method: "POST", body: JSON.stringify(form) }));
    setBusy(false);
    if (res) location.href = `/admin/${res.code}`;
  };

  const remove = async (g: GameSummary) => {
    const ok = await confirmDialog({
      title: `「${g.title}」を削除しますか？`,
      body: "チーム・カード・抽選履歴・登録した数字とエピソードがすべて消え、元に戻せません。",
      ok: "完全に削除する",
      danger: true,
    });
    if (ok && (await attempt(api(`/api/games/${g.code}`, { method: "DELETE" })))) void load();
  };

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value });

  return (
    <main className="mx-auto max-w-2xl space-y-5 p-4 pb-16 sm:p-6">
      <header className="flex items-center justify-between pt-2">
        <a href="/admin"><Logo size="md" /></a>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            adminKey.set(null);
            location.reload();
          }}
        >
          ログアウト
        </Button>
      </header>
      {!passcodeSet && <PasscodeWarning />}

      <Panel title="新しいゲームを作る">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <Field label="タイトル（参加者の画面に表示されます）">
            <input className="field" value={form.title} onChange={set("title")} maxLength={40} placeholder="例: 太郎 & 花子 Wedding After Party" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="新郎のお名前"><input className="field" value={form.groomName} onChange={set("groomName")} maxLength={16} placeholder="太郎" /></Field>
            <Field label="新婦のお名前"><input className="field" value={form.brideName} onChange={set("brideName")} maxLength={16} placeholder="花子" /></Field>
          </div>
          <Button type="submit" size="lg" className="w-full" disabled={busy}>ゲームを作成する</Button>
        </form>
      </Panel>

      <Panel title="作成済みのゲーム">
        {games == null ? (
          <p className="py-4 text-center text-sm text-mute">読み込み中…</p>
        ) : games.length === 0 ? (
          <p className="py-4 text-center text-sm text-mute">まだゲームがありません</p>
        ) : (
          <ul className="space-y-2">
            {games.map((g) => (
              <li key={g.code} className="flex items-center gap-3 rounded-2xl bg-white/5 p-3">
                <a href={`/admin/${g.code}`} className="min-w-0 flex-1">
                  <span className="block truncate font-bold">{g.title}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-mute">
                    <span className="font-display text-sm tracking-widest text-gold">{g.code}</span>
                    <StatusBadge status={g.status} />
                    <span>{new Date(g.createdAt).toLocaleDateString("ja-JP")} 作成</span>
                  </span>
                </a>
                <Button size="sm" variant="soft" onClick={() => (location.href = `/admin/${g.code}`)}>開く</Button>
                <Button size="sm" variant="danger" onClick={() => remove(g)} aria-label={`${g.title} を削除`}>削除</Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </main>
  );
}
