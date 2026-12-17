/**
 * 起動中のサーバーに対する通し確認（受け入れ基準の主要項目）。
 *   npm run dev を起動した状態で:  node scripts/smoke.mjs [URL] [ADMIN_KEY]
 * 確認用のゲームを1つ作り、最後に削除する。
 */
const BASE = process.argv[2] ?? "http://localhost:5173";
const KEY = process.argv[3] ?? process.env.ADMIN_KEY ?? "";
const WS = BASE.replace(/^http/, "ws");

let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "✅" : "❌"} ${name}${ok || !detail ? "" : `  → ${detail}`}`);
};

const api = (path, init = {}) =>
  fetch(BASE + path, { ...init, headers: { "x-admin-key": KEY, "content-type": "application/json", ...init.headers } });

/** 接続して、最新ビューの保持とアクション送信（ack 待ち）を行う小さなクライアント */
function connect(params) {
  const ws = new WebSocket(`${WS}/ws?${new URLSearchParams(params)}`);
  const pending = new Map();
  const client = { ws, view: null, closeCode: null, views: 0 };
  let seq = 0;
  let onView = null;
  client.ready = new Promise((resolve) => {
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.t === "gone") {
        client.gone = true;
        ws.close();
      } else if (msg.t === "view") {
        client.view = msg.view;
        client.views++;
        resolve(client);
        onView?.();
      } else if (pending.has(msg.rid)) {
        const { ok, ng } = pending.get(msg.rid);
        pending.delete(msg.rid);
        msg.t === "ack" ? ok(msg.result ?? {}) : ng(new Error(msg.message));
      }
    };
    ws.onclose = (e) => {
      client.closeCode = e.code;
      resolve(client);
    };
  });
  client.act = (type, payload = {}) =>
    new Promise((ok, ng) => {
      const rid = String(++seq);
      pending.set(rid, { ok, ng });
      ws.send(JSON.stringify({ ...payload, rid, type }));
    });
  /** 条件を満たすビューが届くまで待つ */
  client.until = (pred, ms = 3000) =>
    new Promise((ok, ng) => {
      const timer = setTimeout(() => ng(new Error("timeout waiting for view")), ms);
      const test = () => {
        if (client.view && pred(client.view)) {
          clearTimeout(timer);
          onView = null;
          ok(client.view);
        }
      };
      onView = test;
      test();
    });
  return client;
}
/** 抽選のあと、参加者の画面の演出が終わって次の抽選を始められるようになるまで待つ */
const settle = (ms = 2600) => new Promise((r) => setTimeout(r, ms));
const rejects = async (promise, pattern) => {
  try {
    await promise;
    return false;
  } catch (e) {
    return pattern.test(e.message);
  }
};
const card = (offset = 0) => {
  let n = offset;
  return Array.from({ length: 25 }, (_, i) => (i === 12 ? null : ++n));
};

// ---------- 管理API・認証 ----------
check("パスコードなしでは管理APIを使えない", KEY === "" || (await fetch(BASE + "/api/games")).status === 401);
const created = await (await api("/api/games", { method: "POST", body: JSON.stringify({ title: "スモークテスト", groomName: "太郎", brideName: "花子" }) })).json();
const code = created.code;
check("ゲームを作成できる", /^[A-Z0-9]{5}$/.test(code ?? ""), JSON.stringify(created));
check("一覧に表示される", (await (await api("/api/games")).json()).games.some((g) => g.code === code));

const none = await connect({ code: "ZZZZ9" }).ready;
check("存在しないコードは 4404 で閉じる", none.closeCode === 4404, String(none.closeCode));
if (KEY) {
  const bad = await connect({ code, role: "host", key: "wrong" }).ready;
  check("パスコード違いの司会者接続は 4401 で閉じる", bad.closeCode === 4401, String(bad.closeCode));
}

// ---------- 準備 ----------
const host = await connect({ code, role: "host", key: KEY }).ready;
check("司会者として接続できる", host.view?.role === "host");
await host.act("sample");
await host.act("settings", { winLines: 1, loveMax: 6, markMode: "auto" });
check("サンプルの数字が登録される", host.view.host.memories.length === 7 && host.view.host.quizzes.length === 2);

// 登録データの追加・削除（削除は対象を id で指定する）
await host.act("memory:save", { memory: { kind: "number", category: "その他の数字", title: "消す数字", number: 70, episode: "" } });
const extra = host.view.host.memories.find((m) => m.title === "消す数字");
await host.act("memory:delete", { id: extra.id });
check("日付・数字を削除できる", host.view.host.memories.length === 7 && !host.view.host.memories.some((m) => m.id === extra.id));
await host.act("quiz:save", { quiz: { question: "消すクイズ", answer: 70, episode: "" } });
const extraQuiz = host.view.host.quizzes.find((q) => q.question === "消すクイズ");
await host.act("quiz:delete", { id: extraQuiz.id });
check("クイズを削除できる", host.view.host.quizzes.length === 2);
await host.act("team:add", { name: "消すチーム" });
await host.act("team:remove", { teamId: host.view.teams.find((t) => t.name === "消すチーム").id });
check("チームを削除できる", host.view.teams.length === 0);

const g1 = await connect({ code }).ready;
check("参加者は guest として接続される", g1.view.role === "guest" && !g1.view.host);
check("参加者は抽選できない", await rejects(g1.act("draw"), /司会者だけ/));
check("参加者は設定を変更できない", await rejects(g1.act("settings", { winLines: 1 }), /司会者だけ/));
check("参加者に二人の数字が漏れない", !JSON.stringify(g1.view).includes("誕生日"));
const hintQuiz = host.view.host.quizzes[0];
check("クイズの問題文がヒントとして参加者に届く", g1.view.hints.includes(hintQuiz.question) && g1.view.hints.length === 2);
check("ヒントに正解とエピソードは含まれない", !JSON.stringify(g1.view).includes(hintQuiz.episode));
await host.act("quiz:save", { quiz: { ...hintQuiz, hint: false } });
await g1.until((v) => v.hints.length === 1);
check("公開を外したクイズはヒントから消える", !g1.view.hints.includes(hintQuiz.question));
await host.act("quiz:save", { quiz: { ...hintQuiz, hint: true } });

const j1 = await g1.act("join", { name: "チーム桜" });
await g1.until((v) => v.role === "team");
check("チームとして参加できる", g1.view.me?.name === "チーム桜" && typeof j1.token === "string");
const dup = card(); dup[0] = 2;
check("重複のあるカードは確定できない", await rejects(g1.act("card:confirm", { cells: dup }), /同じ数字/));
const out = card(); out[0] = 99;
check("範囲外のカードは確定できない", await rejects(g1.act("card:confirm", { cells: out }), /1〜75/));
// チーム桜: 1行目が 5,7,12,9,11（記念日 5/12・7/7 と前後賞で揃う並び）
const c1 = card(30); [c1[0], c1[1], c1[2], c1[3], c1[4]] = [5, 12, 7, 23, 9];
await g1.act("card:confirm", { cells: c1 });

const g2 = await connect({ code }).ready;
await g2.act("join", { name: "チーム楓" });
const c2 = card(30); [c2[0], c2[1], c2[2], c2[3], c2[4]] = [9, 23, 7, 12, 5];
await g2.act("card:confirm", { cells: c2 });
await host.until((v) => v.teams.filter((t) => t.confirmed).length === 2);
check("司会者にカード確定状況が届く", true);
check("司会者以外に他チームのカードは渡らない", g1.view.teams.every((t) => t.cells === undefined && t.token === undefined));

// ---------- 進行 ----------
await host.act("start");
await g1.until((v) => v.status === "playing");
check("開始後はヒントを配らない", g1.view.hints.length === 0);
check("開始が全画面に届く", g2.view.status === "playing" || (await g2.until((v) => v.status === "playing")) != null);
check("開始後は参加できない", await rejects(connect({ code }).ready.then((c) => c.act("join", { name: "遅刻" })), /始まっています/));

// 通常抽選（当たらないことが確実ではないので、結果は取り消して以後を決定的にする）
await host.act("draw", { expectSeq: 0 });
await g1.until((v) => v.draws.length === 1);
check("通常抽選が参加者に届く", g1.view.drawn.length === 1 && g1.view.draws[0].type === "normal");
check("演出中は次の抽選を始められない", await rejects(host.act("draw", { expectSeq: 1 }), /演出が終わるまで/));
check("演出中は特殊ルールも始められない", await rejects(host.act("stage:start", { rule: "neighbors", base: 40 }), /演出が終わるまで/));
// 押し間違いにすぐ対処できるよう、取り消しは演出中でもできる
await host.act("undo", { expectSeq: 1 });
await settle(5600);
check("二重送信を拒否する", await rejects(host.act("draw", { expectSeq: 0 }), /古く/));
await g1.until((v) => v.drawn.length === 0);
check("直前の抽選を取り消すと全画面で元に戻る", g1.view.draws[0].cancelled === true && g1.view.status === "playing");

// 記念日チャンス（5月12日）: 演出 → 一斉オープン
const birthday = host.view.host.memories.find((m) => m.month === 5 && m.day === 12);
await host.act("stage:start", { rule: "anniversary", memoryId: birthday.id });
await g1.until((v) => v.stage?.rule === "anniversary");
check("演出開始時点では数字が参加者に届かない", g1.view.stage.items.length === 0 && g1.view.stage.total === 2);
await host.act("stage:next");
await g1.until((v) => v.stage?.items.length === 1);
check("「次の演出」で1つずつ公開される", g1.view.stage.items[0].number === 5 && g1.view.drawn.length === 0);
await host.act("stage:commit", { expectSeq: host.view.draws.length });
await g1.until((v) => v.drawn.length === 2);
check("一斉オープンでカードが開く", g1.view.drawn.join() === "5,12" && g1.view.teams.find((t) => t.id === g1.view.me.id).mask[0]);
await settle();

// クイズ: 正解発表前に答えが漏れない
const quiz = host.view.host.quizzes[0];
await host.act("stage:start", { rule: "quiz", quizId: quiz.id });
await g2.until((v) => v.stage?.rule === "quiz");
check("クイズの正解は発表まで参加者に渡らない", g2.view.stage.question === quiz.question && g2.view.stage.items.length === 0);
await host.act("stage:commit", { expectSeq: host.view.draws.length });
await settle();

// 前後賞（基準 8 → 7,8,9）と LOVEナンバー（23, 範囲内, 既出の 5 を含める）
await host.act("stage:start", { rule: "neighbors", base: 8 });
await host.act("stage:commit", { expectSeq: host.view.draws.length });
await host.until((v) => !v.stage && v.drawn.includes(9));
check("前後賞で n-1, n, n+1 が開く", [7, 8, 9].every((n) => host.view.drawn.includes(n)));
check("まだ勝者はいない", host.view.status === "playing");
await settle();
await host.act("stage:start", { rule: "love", numbers: [5, 23, 11] });
check("既出の数字は「抽選済み」になる", host.view.host.stageFull.items.find((i) => i.number === 5).status === "already");
await host.act("stage:commit", { expectSeq: host.view.draws.length });
await g1.until((v) => v.status === "won");
const last = host.view.draws.at(-1);
check("既出を除いて新規分だけ開放される", last.opened.join() === "23,11", last.opened.join());
check("同じ抽選で到達した2チームが同着で勝利する", g1.view.newWinners.length === 2 && g1.view.teams.every((t) => t.rank === 1));
check("勝者確定でゲームが停止する", await rejects(host.act("draw"), /いまは/));

// ---------- 再接続・状態復元 ----------
g1.ws.close();
const back = await connect({ code, token: j1.token }).ready;
check("再接続でカードと履歴が復元される", back.view.role === "team" && back.view.me.cells.join() === c1.join() && back.view.drawn.length === host.view.drawn.length);

// 取消で勝敗が再計算される
await host.act("undo", { expectSeq: host.view.draws.length });
await back.until((v) => v.status === "playing");
check("取消で勝利が取り消され、ライン数が再計算される", back.view.newWinners.length === 0 && back.view.teams.every((t) => t.rank === null && t.lines === 0));

// 停止・再開・終了
await host.act("pause");
check("停止中は抽選できない", await rejects(host.act("draw"), /いまは/));
await host.act("resume");
await host.act("finish");
await back.until((v) => v.status === "finished");
check("終了が参加者に届く", true);
const listed = (await (await api("/api/games")).json()).games.find((g) => g.code === code);
check("結果が D1 に保存される", listed.status === "finished" && listed.finishedAt > 0);

// ---------- 削除 ----------
const del = await api(`/api/games/${code}`, { method: "DELETE" });
check("ゲームを削除できる", del.ok);
await new Promise((r) => setTimeout(r, 300));
check("削除が接続中の端末に通知される", back.gone === true);
const gone = await connect({ code }).ready;
check("削除後は参加できない", gone.closeCode === 4404);

for (const c of [host, g2, back]) c.ws.close();

// ---------- スタンプ方式 ----------
{
  const { code: sc } = await (await api("/api/games", { method: "POST", body: JSON.stringify({ title: "スタンプ確認" }) })).json();
  const sh = await connect({ code: sc, role: "host", key: KEY }).ready;
  check("新しいゲームはスタンプ方式になっている", sh.view.settings.markMode === "stamp");
  await sh.act("sample");
  await sh.act("settings", { winLines: 1, loveMax: 6 });
  const sa = await connect({ code: sc }).ready;
  await sa.act("join", { name: "A" });
  await sa.act("card:confirm", { cells: card(30).map((c, i) => (i < 5 ? [5, 12, 7, 23, 9][i] : c)) });
  const sb = await connect({ code: sc }).ready;
  await sb.act("join", { name: "B" });
  await sb.act("card:confirm", { cells: card(30).map((c, i) => (i < 5 ? [9, 23, 7, 12, 5][i] : c)) });
  await sh.act("start");
  await sh.act("stage:start", { rule: "love", numbers: [5, 12, 7, 23, 9] });
  await sh.act("stage:commit", { expectSeq: sh.view.draws.length });
  await sa.until((v) => v.drawn.length === 5);
  check("抽選だけではマスが開かず、ビンゴにもならない", sa.view.status === "playing" && sa.view.teams.every((t) => t.lines === 0));
  const foul = await sa.act("stamp", { number: 36 });
  check("まだ出ていない数字を押すと「おてつき」になる", foul.foul === true && foul.fouls === 1);
  check("カードにない数字は押せない", await rejects(sa.act("stamp", { number: 31 }), /カードにありません/));
  check("おてつきの回数が全員に見える", sb.view.teams.find((t) => t.name === "A").fouls === 1 || (await sb.until((v) => v.teams.find((t) => t.name === "A").fouls === 1)) != null);
  check("司会者は押せない", await rejects(sh.act("stamp", { number: 5 }), /チームとして/));
  for (const n of [5, 12, 7, 23]) await sa.act("stamp", { number: n });
  check("押した数字が自分の画面に反映される", sa.view.me.stamps.length === 4);
  check("押していない当たりは他のチームから分からない", sb.view.teams.find((t) => t.name === "A").mask.filter(Boolean).length === 5);
  check("司会者には見逃しの数が見える", sh.view.teams.find((t) => t.name === "B").missed === 5);
  await sa.act("stamp", { number: 9 });
  await sb.until((v) => v.status === "won");
  check("押してそろった瞬間にビンゴになる", sb.view.newWinners.length === 1 && sb.view.stampInfo.stamped === 1);
  for (const n of [9, 23, 7, 12, 5]) await sb.act("stamp", { number: n });
  await sa.until((v) => v.newWinners.length === 2);
  check("同じ回なら、おてつきの少ないチームが上位", sa.view.teams.find((t) => t.name === "B").rank === 1 && sa.view.teams.find((t) => t.name === "A").rank === 2);
  check("司会者が確定するまでは確定待ち", sa.view.winPending === true);
  check("参加者は順位を確定できない", await rejects(sa.act("confirm"), /司会者だけ/));
  await sh.act("confirm");
  await sa.until((v) => v.winPending === false);
  check("司会者が確定すると、確定した順位が全員に発表される", sa.view.newWinners.length === 2 && sa.view.status === "won");
  await sh.act("finish");
  await sa.until((v) => v.status === "finished");
  check("終了後は見逃しの答え合わせができる", Array.isArray(sa.view.me.missed) && sa.view.me.missed.length === 0);
  await api(`/api/games/${sc}`, { method: "DELETE" });
  for (const c of [sh, sa, sb]) c.ws.close();
}
console.log(failed ? `\n${failed} 件失敗` : "\nすべて成功");
process.exit(failed ? 1 : 0);
