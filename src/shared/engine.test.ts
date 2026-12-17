import { describe, expect, it, vi } from "vitest";
import {
  applyAction, buildView, cellErrors, completedLines, computeStandings, createGame, drawnNumbers,
  GameError, loveCandidates, memoryNumbers, reachCount, reservedNumbers, spurtPool, type Action,
} from "./engine";
import { drawLockRemaining, lockDuration, revealDuration } from "./timing";
import type { Actor, Cell, Game } from "./types";

const HOST: Actor = { role: "host" };
const GUEST: Actor = { role: "guest" };

const act = (g: Game, actor: Actor, action: Action) => applyAction(g, actor, action).game;
const host = (g: Game, action: Action) => act(g, HOST, action);

/** 1..24 を左上から順に並べたカード（中央は FREE） */
const seqCard = (offset = 0): Cell[] => {
  let n = offset;
  return Array.from({ length: 25 }, (_, i) => (i === 12 ? null : ++n));
};

function join(g: Game, name: string, cells: Cell[]) {
  const r = applyAction(g, GUEST, { type: "join", name });
  const teamId = r.result!.teamId as string;
  return { game: act(r.game, { role: "team", teamId }, { type: "card:confirm", cells }), teamId };
}

/** 抽選結果を固定するため、指定した数字を LOVEナンバーとして登録 → 発動 → 確定 の正規ルートで開放する */
function open(g: Game, numbers: number[]): Game {
  let game = g;
  for (const n of numbers) {
    if (!loveCandidates(game).some((c) => c.number === n)) {
      game = host(game, { type: "memory:save", memory: { kind: "number", category: "テスト", title: `n${n}`, number: n, episode: "" } });
    }
  }
  game = host(game, { type: "settings", loveMax: 10 });
  game = host(game, { type: "stage:start", rule: "love", numbers });
  return host(game, { type: "stage:commit" });
}

function started(cards: Cell[][] = [seqCard()]) {
  let game = createGame({ title: "t" }, "TEST1");
  const ids: string[] = [];
  cards.forEach((cells, i) => {
    const r = join(game, `team${i + 1}`, cells);
    game = r.game;
    ids.push(r.teamId);
  });
  // 既存の勝敗のテストは「自動で開く」方式で書いている（スタンプ方式は別の describe で確かめる）
  game = host(game, { type: "settings", markMode: "auto" });
  return { game: host(game, { type: "start" }), ids };
}

describe("カード判定", () => {
  it("中央FREEは最初から開放済みで、12ラインを判定する", () => {
    const cells = seqCard();
    expect(completedLines(cells, new Set())).toHaveLength(0);
    // 3行目は 11,12,FREE,13,14
    expect(completedLines(cells, new Set([11, 12, 13, 14]))).toHaveLength(1);
    // 斜め: 1,7,FREE,18,24
    expect(completedLines(cells, new Set([1, 7, 18, 24]))).toHaveLength(1);
    const all = new Set(Array.from({ length: 24 }, (_, i) => i + 1));
    expect(completedLines(cells, all)).toHaveLength(12);
  });

  it("リーチ数を数える", () => {
    expect(reachCount(seqCard(), new Set([11, 12, 13]))).toBe(1);
  });

  it("範囲外と重複を検知する", () => {
    const cells = seqCard();
    cells[0] = 80;
    cells[1] = 5;
    const errors = cellErrors(cells, 1, 75);
    expect(errors[0]).toBe("range");
    expect(errors[1]).toBe("dup");
    expect(errors[4]).toBe("dup");
    expect(errors[12]).toBeNull();
  });
});

describe("カード作成", () => {
  it("重複・範囲外・未入力のカードは確定できない", () => {
    const base = createGame({}, "TEST1");
    const { game, result } = applyAction(base, GUEST, { type: "join", name: "A" });
    const me: Actor = { role: "team", teamId: result!.teamId as string };
    const dup = seqCard(); dup[0] = 2;
    const out = seqCard(); out[0] = 76;
    const blank = seqCard(); blank[3] = null;
    for (const cells of [dup, out, blank]) {
      expect(() => act(game, me, { type: "card:confirm", cells })).toThrow(GameError);
    }
    const ok = act(game, me, { type: "card:confirm", cells: seqCard() });
    expect(ok.teams[0].confirmed).toBe(true);
    // 開始後は編集に戻せない
    const playing = host(ok, { type: "start" });
    expect(() => act(playing, me, { type: "card:edit" })).toThrow(GameError);
  });

  it("チーム名の重複と開始後の参加を拒否する", () => {
    const { game } = started();
    expect(() => act(game, GUEST, { type: "join", name: "late" })).toThrow(/始まっています/);
    const lobby = createGame({}, "TEST1");
    const one = act(lobby, GUEST, { type: "join", name: "A" });
    expect(() => act(one, GUEST, { type: "join", name: "A" })).toThrow(/同じ名前/);
  });
});

describe("通常抽選", () => {
  it("全数字を1回ずつ、重複なく抽選する", () => {
    let { game } = started();
    game = host(game, { type: "settings", winLines: 3 });
    for (let i = 0; i < 75; i++) {
      if (game.status === "won") game = host(game, { type: "continue" });
      game = host(game, { type: "draw", expectSeq: game.draws.length });
    }
    const drawn = drawnNumbers(game);
    expect(drawn).toHaveLength(75);
    expect(new Set(drawn).size).toBe(75);
    expect(Math.min(...drawn)).toBe(1);
    expect(Math.max(...drawn)).toBe(75);
    if (game.status === "won") game = host(game, { type: "continue" });
    expect(() => host(game, { type: "draw" })).toThrow(/すべての数字/);
  });

  it("二人の数字とクイズの正解は、ほかの数字がなくなるまで通常抽選に出ない", () => {
    let { game } = started();
    game = host(game, { type: "settings" });
    game = host(game, { type: "memory:save", memory: { kind: "date", category: "誕生日", title: "A", month: 5, day: 12, episode: "" } });
    game = host(game, { type: "memory:save", memory: { kind: "number", category: "年数", title: "B", number: 80, episode: "" } }); // 範囲外
    game = host(game, { type: "quiz:save", quiz: { question: "Q", answer: 33, episode: "" } });
    game = host(game, { type: "destiny:set", groom: [44], bride: [] });
    expect([...reservedNumbers(game)].sort((a, b) => a - b)).toEqual([5, 12, 33]);
    const order: number[] = [];
    for (let i = 0; i < 75; i++) {
      if (game.status === "won") game = host(game, { type: "continue" });
      game = host(game, { type: "draw" });
      order.push(game.draws.at(-1)!.opened[0]);
    }
    // 先に 72 個のふつうの数字（運命の数字 44 を含む）が出て、最後の 3 個が二人の数字とクイズの正解
    expect(order.slice(0, 72).some((n) => [5, 12, 33].includes(n))).toBe(false);
    expect(order.slice(0, 72)).toContain(44);
    expect(order.slice(72).sort((a, b) => a - b)).toEqual([5, 12, 33]);
  });

  it("二重送信（古い expectSeq）を拒否する", () => {
    const { game } = started();
    const next = host(game, { type: "draw", expectSeq: 0 });
    expect(() => host(next, { type: "draw", expectSeq: 0 })).toThrow(/古く/);
  });

  it("停止中は抽選できない", () => {
    const { game } = started();
    const paused = host(game, { type: "pause" });
    expect(() => host(paused, { type: "draw" })).toThrow(GameError);
    expect(host(host(paused, { type: "resume" }), { type: "draw" }).draws).toHaveLength(1);
  });
});

describe("二人にまつわる数字", () => {
  it("日付は月と日に分け、重複をまとめ、範囲外に印を付ける", () => {
    let g = createGame({}, "TEST1");
    g = host(g, { type: "settings", max: 50 });
    g = host(g, { type: "memory:save", memory: { kind: "date", category: "誕生日", title: "A", month: 5, day: 12, episode: "e1" } });
    g = host(g, { type: "memory:save", memory: { kind: "date", category: "入籍日", title: "B", month: 12, day: 12, episode: "e2" } });
    g = host(g, { type: "memory:save", memory: { kind: "number", category: "年数", title: "C", number: 77, episode: "" } });
    expect(memoryNumbers(g.memories[0])).toEqual([5, 12]);
    expect(memoryNumbers(g.memories[1])).toEqual([12]);
    const c = loveCandidates(g);
    expect(c.map((x) => x.number)).toEqual([5, 12, 77]);
    expect(c[1].notes).toHaveLength(2);
    expect(c[2].inRange).toBe(false);
    expect(() => host(g, { type: "memory:save", memory: { kind: "date", month: 13, day: 1 } })).toThrow(GameError);
  });
});

describe("登録データの削除", () => {
  it("日付・数字とクイズを ID 指定で削除できる", () => {
    let g = host(createGame({}, "TEST1"), { type: "sample" });
    const [m1, m2] = g.memories;
    g = host(g, { type: "memory:delete", id: m1.id });
    expect(g.memories).toHaveLength(6);
    expect(g.memories[0].id).toBe(m2.id);
    const q = g.quizzes[0];
    g = host(g, { type: "quiz:delete", id: q.id });
    expect(g.quizzes.map((x) => x.id)).not.toContain(q.id);
    expect(g.quizzes).toHaveLength(1);
    // 存在しない ID は何も消さない
    expect(host(g, { type: "memory:delete", id: "nope" }).memories).toHaveLength(6);
  });
});

describe("特殊ルール", () => {
  const setup = () => {
    let { game, ids } = started();
    game = host(game, { type: "memory:save", memory: { kind: "date", category: "入籍日", title: "入籍記念日", month: 11, day: 22, episode: "いい夫婦の日" } });
    game = host(game, { type: "memory:save", memory: { kind: "number", category: "ラッキー", title: "L", number: 75, episode: "" } });
    game = host(game, { type: "memory:save", memory: { kind: "number", category: "年数", title: "Y", number: 120, episode: "" } });
    return { game, ids };
  };

  it("LOVEナンバー: 未抽選・範囲内だけを開放し、同じ数字は1回だけ開放する", () => {
    let { game } = setup();
    game = open(game, [11]);
    game = host(game, { type: "stage:start", rule: "love", numbers: [11, 22, 120, 22] });
    expect(game.stage!.items.map((i) => i.status)).toEqual(["already", "new", "out"]);
    game = host(game, { type: "stage:commit" });
    expect(game.draws.at(-1)!.opened).toEqual([22]);
    expect(drawnNumbers(game)).toEqual([11, 22]);
  });

  it("LOVEナンバー: 上限個数と未登録の数字を拒否する", () => {
    let { game } = setup();
    game = host(game, { type: "settings", loveMax: 2 });
    expect(() => host(game, { type: "stage:start", rule: "love", numbers: [11, 22, 75] })).toThrow(/2個まで/);
    expect(() => host(game, { type: "stage:start", rule: "love", numbers: [40] })).toThrow(/登録されていない/);
  });

  it("運命の数字: 最大6個を一斉開放し、既出は開放数に含めない", () => {
    let { game } = setup();
    expect(() => host(game, { type: "destiny:set", groom: [1, 2, 3, 4], bride: [] })).toThrow(/3個まで/);
    expect(() => host(game, { type: "destiny:set", groom: [76], bride: [] })).toThrow(GameError);
    game = host(game, { type: "destiny:set", groom: [1, 2, 3], bride: [3, 4, 11] });
    game = open(game, [11]);
    game = host(game, { type: "stage:start", rule: "destiny" });
    expect(game.stage!.items).toHaveLength(5);
    expect(game.stage!.items.find((i) => i.number === 3)!.label).toBe("新郎＆新婦");
    game = host(game, { type: "stage:commit" });
    const ev = game.draws.at(-1)!;
    expect(ev.opened).toEqual([1, 2, 3, 4]);
    expect(ev.items.find((i) => i.number === 11)!.status).toBe("already");
  });

  it("運命の数字: 発動時にその場で入力した数字が使われ、保存もされる", () => {
    let { game } = setup();
    game = host(game, { type: "destiny:set", groom: [1, 2, 3], bride: [4] });
    game = host(game, { type: "stage:start", rule: "destiny", groom: [50, 51], bride: [52] });
    expect(game.stage!.items.map((i) => i.number)).toEqual([50, 51, 52]);
    expect(game.destiny).toEqual({ groom: [50, 51], bride: [52] });
    game = host(game, { type: "stage:commit" });
    expect(game.draws.at(-1)!.opened).toEqual([50, 51, 52]);
    // 入力が不正なら演出を始めず、保存済みの数字も変えない
    expect(() => host(game, { type: "stage:start", rule: "destiny", groom: [1, 2, 3, 4], bride: [] })).toThrow(/3個まで/);
    expect(() => host(game, { type: "stage:start", rule: "destiny", groom: [], bride: [] })).toThrow(/登録されていません/);
    expect(game.destiny.groom).toEqual([50, 51]);
    // 数字を渡さなければ、保存済みの数字を使う
    expect(host(game, { type: "stage:start", rule: "destiny" }).stage!.items).toHaveLength(3);
  });

  it("記念日: 月と日を一斉に開放する", () => {
    let { game } = setup();
    game = host(game, { type: "stage:start", rule: "anniversary", memoryId: game.memories[0].id });
    game = host(game, { type: "stage:commit" });
    expect(game.draws.at(-1)!.opened).toEqual([11, 22]);
    expect(game.draws.at(-1)!.message).toBe("いい夫婦の日");
  });

  it("前後賞: 範囲外と抽選済みを除外する", () => {
    let { game } = setup();
    game = host(game, { type: "stage:start", rule: "neighbors", base: 75 });
    game = host(game, { type: "stage:commit" });
    expect(game.draws.at(-1)!.opened.sort()).toEqual([74, 75]);
    expect(game.draws.at(-1)!.items.find((i) => i.number === 76)!.status).toBe("out");
    game = host(game, { type: "stage:start", rule: "neighbors", base: 73 });
    game = host(game, { type: "stage:commit" });
    expect(game.draws.at(-1)!.opened.sort()).toEqual([72, 73]);
    expect(() => host(game, { type: "stage:start", rule: "neighbors", base: 0 })).toThrow(GameError);
  });

  it("クイズ: 正解を開放し、同じ問題は再出題できない", () => {
    let { game } = setup();
    expect(() => host(game, { type: "quiz:save", quiz: { question: "Q", answer: 99 } })).toThrow(GameError);
    game = host(game, { type: "quiz:save", quiz: { question: "何分遅刻した？", answer: 15, episode: "ep" } });
    const quizId = game.quizzes[0].id;
    game = host(game, { type: "stage:start", rule: "quiz", quizId });
    // 正解発表前は、参加者のビューに正解が含まれない
    const before = buildView(game, GUEST);
    expect(before.stage!.question).toBe("何分遅刻した？");
    expect(JSON.stringify(before)).not.toContain('"number":15');
    game = host(game, { type: "stage:next" });
    expect(buildView(game, GUEST).stage!.items[0].number).toBe(15);
    game = host(game, { type: "stage:commit" });
    expect(game.draws.at(-1)!.opened).toEqual([15]);
    expect(() => host(game, { type: "stage:start", rule: "quiz", quizId })).toThrow(/出題済み/);
    // 取り消せば再出題できる
    game = host(game, { type: "undo" });
    expect(host(game, { type: "stage:start", rule: "quiz", quizId }).stage).not.toBeNull();
  });

  it("ラストスパート: 記念日数字の前後も選べ、発動回数に上限がある", () => {
    let { game } = setup();
    expect(spurtPool(game).map((p) => p.number)).toEqual([10, 11, 12, 21, 22, 23, 75]);
    expect(() => host(game, { type: "stage:start", rule: "lastSpurt", numbers: [50] })).toThrow(/選択できない/);
    game = host(game, { type: "stage:start", rule: "lastSpurt", numbers: [10, 11, 12] });
    game = host(game, { type: "stage:commit" });
    expect(game.draws.at(-1)!.opened).toEqual([10, 11, 12]);
    expect(() => host(game, { type: "stage:start", rule: "lastSpurt", numbers: [22] })).toThrow(/使い切り/);
  });

  it("無効にしたルールと、演出中の通常抽選を拒否する", () => {
    let { game } = setup();
    const off = host(game, { type: "settings", rules: { neighbors: false } });
    expect(() => host(off, { type: "stage:start", rule: "neighbors", base: 10 })).toThrow(/無効/);
    game = host(game, { type: "stage:start", rule: "neighbors", base: 10 });
    expect(() => host(game, { type: "draw" })).toThrow(/演出中/);
    expect(host(game, { type: "stage:cancel" }).stage).toBeNull();
  });
});

describe("勝敗判定", () => {
  it("同じ抽選イベントで到達したチームは同着になり、ゲームが停止する", () => {
    // A: 1行目=1..5 / B: 1行目=5,4,3,2,1 → 同じ数字で同時に1ライン
    const a = seqCard();
    const b = seqCard();
    [b[0], b[1], b[3], b[4]] = [5, 4, 2, 1];
    const c = seqCard(30);
    let { game, ids } = started([a, b, c]);
    game = host(game, { type: "settings", loveMax: 10 });
    game = open(game, [1, 2, 3, 4]);
    expect(game.status).toBe("playing");
    // この時点では winLines=3 なので、1ラインにしてから検証する
    game = host(host(game, { type: "reset" }), { type: "settings", winLines: 1 });
    game = host(game, { type: "start" });
    game = open(game, [1, 2, 3, 4]);
    expect(game.status).toBe("playing");
    game = open(game, [5]);
    expect(game.status).toBe("won");
    const view = buildView(game, GUEST);
    expect(view.newWinners.sort()).toEqual([ids[0], ids[1]].sort());
    expect(view.teams.filter((t) => t.rank === 1)).toHaveLength(2);
    expect(() => host(game, { type: "draw" })).toThrow(GameError);

    // 継続すると、次に到達したチームは 3位（同着2チームの次）になる
    game = host(game, { type: "continue" });
    game = open(game, [31, 32, 33, 34, 35]);
    expect(game.status).toBe("won");
    expect(buildView(game, GUEST).teams.find((t) => t.id === ids[2])!.rank).toBe(3);
    expect(host(game, { type: "finish" }).status).toBe("finished");
  });

  it("直前の抽選を取り消すと、カード状態と勝敗が再計算される", () => {
    let { game, ids } = started([seqCard()]);
    game = host(host(game, { type: "reset" }), { type: "settings", winLines: 1 });
    game = host(game, { type: "start" });
    game = open(game, [1, 2, 3, 4]);
    game = open(game, [5]);
    expect(game.status).toBe("won");
    game = host(game, { type: "undo", expectSeq: game.draws.length });
    expect(game.status).toBe("playing");
    expect(drawnNumbers(game)).toEqual([1, 2, 3, 4]);
    expect(computeStandings(game).achieved[ids[0]]).toBeUndefined();
    const view = buildView(game, GUEST);
    expect(view.teams[0].lines).toBe(0);
    expect(view.teams[0].mask!.filter(Boolean)).toHaveLength(5);
    // 取り消した数字は再び抽選対象に戻る
    game = open(game, [5]);
    expect(game.status).toBe("won");
    expect(game.draws.filter((d) => d.cancelled)).toHaveLength(1);
  });
});

describe("クイズのヒント", () => {
  it("参加受付中は、公開にしたクイズの問題文だけを参加者に渡す（正解は渡さない）", () => {
    let g = createGame({}, "TEST1");
    g = host(g, { type: "quiz:save", quiz: { question: "遅刻は何分？", answer: 15, episode: "正解は十五分でした" } });
    g = host(g, { type: "quiz:save", quiz: { question: "当日までのお楽しみ", answer: 33, episode: "", hint: false } });
    expect(g.quizzes.map((q) => q.hint)).toEqual([true, false]);
    const view = buildView(g, GUEST);
    expect(view.hints).toEqual(["遅刻は何分？"]);
    const json = JSON.stringify(view);
    expect(json).not.toContain("当日までのお楽しみ");
    expect(json).not.toContain("正解は十五分でした");
    expect(json).not.toContain("15");
    // 公開の切り替えは編集で変えられる
    g = host(g, { type: "quiz:save", quiz: { ...g.quizzes[1], hint: true } });
    expect(buildView(g, GUEST).hints).toHaveLength(2);
  });

  it("公開の設定がない保存済みクイズは公開として扱い、範囲外の正解と開始後は出さない", () => {
    let { game } = started();
    game = host(game, { type: "reset" });
    game.quizzes.push({ id: "old", question: "昔のクイズ", answer: 20, episode: "" }, { id: "out", question: "範囲外", answer: 80, episode: "" });
    expect(buildView(game, GUEST).hints).toEqual(["昔のクイズ"]);
    expect(buildView(host(game, { type: "start" }), GUEST).hints).toEqual([]);
  });
});

describe("連続抽選の待ち時間", () => {
  it("演出の長さ + 余裕のぶんだけ、次の抽選を待たせる", () => {
    expect(drawLockRemaining([], 1000)).toBe(0);
    const normal = [{ type: "normal" as const, at: 10_000 }];
    expect(drawLockRemaining(normal, 10_000)).toBe(lockDuration("normal"));
    expect(drawLockRemaining(normal, 10_000 + lockDuration("normal") - 1)).toBe(1);
    expect(drawLockRemaining(normal, 10_000 + lockDuration("normal"))).toBe(0);
    // 一斉オープンは演出が短いぶん、待ち時間も短い
    expect(lockDuration("love")).toBeLessThan(lockDuration("normal"));
    expect(lockDuration("normal")).toBeGreaterThan(revealDuration("normal"));
    // 判定に使うのは最後の抽選だけ
    expect(drawLockRemaining([...normal, { type: "love" as const, at: 20_000 }], 20_000)).toBe(lockDuration("love"));
  });
});

describe("スタンプ方式", () => {
  /** スタンプ方式で開始したゲーム（勝利は1ライン）。A の1行目は 1..5、B の1行目も 1..5（並び違い） */
  const stampGame = () => {
    let game = createGame({}, "TEST1");
    const ids: string[] = [];
    const b = seqCard();
    [b[0], b[1], b[3], b[4]] = [5, 4, 2, 1];
    for (const [i, cells] of [seqCard(), b, seqCard(30)].entries()) {
      const r = join(game, `team${i + 1}`, cells);
      game = r.game;
      ids.push(r.teamId);
    }
    expect(game.settings.markMode).toBe("stamp");
    game = host(game, { type: "settings", winLines: 1, loveMax: 10 });
    return { game: host(game, { type: "start" }), ids };
  };
  const stamp = (g: Game, teamId: string, n: number) => act(g, { role: "team", teamId }, { type: "stamp", number: n });

  it("出ていない数字を押すと「おてつき」として数え、すぐに続けて押せる", () => {
    let { game, ids } = stampGame();
    game = open(game, [1, 2]);
    const r = applyAction(game, { role: "team", teamId: ids[0] }, { type: "stamp", number: 3 });
    expect(r.result).toMatchObject({ foul: true, fouls: 1 });
    game = r.game;
    expect(game.teams[0].stamps).toHaveLength(0);
    expect(buildView(game, GUEST).teams[0].fouls).toBe(1);
    // 待ち時間はなく、直後でも押せる
    game = stamp(game, ids[0], 1);
    expect(game.teams[0].stamps).toHaveLength(1);
    game = applyAction(game, { role: "team", teamId: ids[0] }, { type: "stamp", number: 4 }).game;
    expect(buildView(game, GUEST).teams[0].fouls).toBe(2);
    expect(host(game, { type: "reset" }).teams[0].fouls).toEqual([]);
  });

  it("同じ回にビンゴしたら、ビンゴした時点のおてつきが少ないほうが上位。同じなら同着", () => {
    vi.useFakeTimers();
    try {
      let { game, ids } = stampGame();
      game = open(game, [1, 2, 3, 4, 5]);
      // team1 は 1回おてつきしてからビンゴ
      game = applyAction(game, { role: "team", teamId: ids[0] }, { type: "stamp", number: 6 }).game;
      vi.advanceTimersByTime(10);
      for (const n of [1, 2, 3, 4, 5]) game = stamp(game, ids[0], n);
      expect(buildView(game, GUEST).teams[0].rank).toBe(1);
      // 同じ回に、おてつきなしでビンゴした team2 が上位になる
      for (const n of [5, 4, 3, 2, 1]) game = stamp(game, ids[1], n);
      let view = buildView(game, GUEST);
      expect(view.teams.find((t) => t.id === ids[1])!.rank).toBe(1);
      expect(view.teams.find((t) => t.id === ids[0])!.rank).toBe(2);
      // ビンゴしたあとのおてつきは、順位に影響しない
      vi.advanceTimersByTime(10);
      game = applyAction(game, { role: "team", teamId: ids[1] }, { type: "stamp", number: 6 }).game;
      view = buildView(game, GUEST);
      expect(view.teams.find((t) => t.id === ids[1])!.rank).toBe(1);
      expect(view.teams.find((t) => t.id === ids[1])!.fouls).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("特殊ルールの演出中に発表済みの数字を押しても、おてつきにはならない", () => {
    let { game, ids } = stampGame();
    game = host(game, { type: "memory:save", memory: { kind: "number", category: "x", title: "a", number: 1, episode: "" } });
    game = host(game, { type: "memory:save", memory: { kind: "number", category: "x", title: "b", number: 2, episode: "" } });
    game = host(game, { type: "stage:start", rule: "love", numbers: [1, 2] });
    game = host(game, { type: "stage:next" });
    // 発表済み（1）は「一斉オープンまで待って」。おてつきにはしない
    expect(() => stamp(game, ids[0], 1)).toThrow(/一斉オープン/);
    expect(game.teams[0].fouls).toHaveLength(0);
    // まだ発表していない数字（2）は、これまでどおりおてつき
    expect(applyAction(game, { role: "team", teamId: ids[0] }, { type: "stamp", number: 2 }).result?.foul).toBe(true);
    // 一斉オープンのあとは押せる
    game = host(game, { type: "stage:commit" });
    expect(stamp(game, ids[0], 1).teams[0].stamps.map((st) => st.n)).toEqual([1]);
  });

  it("おてつきが同じなら同着のまま", () => {
    let { game, ids } = stampGame();
    game = open(game, [1, 2, 3, 4, 5]);
    for (const n of [1, 2, 3, 4, 5]) game = stamp(game, ids[0], n);
    for (const n of [5, 4, 3, 2, 1]) game = stamp(game, ids[1], n);
    expect(buildView(game, GUEST).teams.filter((t) => t.rank === 1)).toHaveLength(2);
  });

  it("出た数字だけ、自分のカードにある数字だけを押せる", () => {
    let { game, ids } = stampGame();
    game = open(game, [1, 2, 60]);
    expect(applyAction(game, { role: "team", teamId: ids[0] }, { type: "stamp", number: 3 }).result?.foul).toBe(true);
    expect(() => stamp(game, ids[0], 60)).toThrow(/カードにありません/);
    expect(() => act(game, HOST, { type: "stamp", number: 1 })).toThrow(/チームとして/);
    game = stamp(game, ids[0], 1);
    expect(stamp(game, ids[0], 1).teams[0].stamps).toHaveLength(1); // 同じ数字を2回押しても1つ
    expect(() => stamp(host(game, { type: "pause" }), ids[0], 2)).toThrow(/一時停止/);
  });

  it("押したマスだけでラインを数え、押していない当たりは他の画面にも出さない", () => {
    let { game, ids } = stampGame();
    game = open(game, [1, 2, 3, 4]);
    game = stamp(game, ids[0], 1);
    const guest = buildView(game, GUEST);
    expect(guest.teams[0].mask!.filter(Boolean)).toHaveLength(2); // FREE と 1 だけ
    expect(guest.teams[0].stamped).toBe(1);
    expect(guest.teams[0].missed).toBeNull(); // 見逃しの数は、ゲーム中は司会者にだけ見せる
    expect(buildView(game, HOST).teams[0].missed).toBe(3);
    const me = buildView(game, { role: "team", teamId: ids[0] }).me!;
    expect(me.stamps).toEqual([1]);
    expect(me.missed).toBeNull();
    // 終了後は答え合わせとして見逃しを渡す
    const done = buildView(host(game, { type: "finish" }), { role: "team", teamId: ids[0] });
    expect(done.me!.missed).toEqual([2, 3, 4]);
    expect(done.teams[0].missed).toBe(3);
  });

  it("押してラインがそろった瞬間にビンゴになり、同じ回のうちに押したチームは同着", () => {
    let { game, ids } = stampGame();
    game = open(game, [1, 2, 3, 4, 5]);
    expect(game.status).toBe("playing"); // 抽選だけではビンゴにならない
    for (const n of [1, 2, 3, 4]) game = stamp(game, ids[0], n);
    expect(game.status).toBe("playing");
    game = stamp(game, ids[0], 5);
    expect(game.status).toBe("won");
    expect(buildView(game, GUEST).newWinners).toEqual([ids[0]]);
    // 次の抽選の前なら、あとから気づいて押したチームも同着
    for (const n of [5, 4, 3, 2, 1]) game = stamp(game, ids[1], n);
    let view = buildView(game, GUEST);
    expect(view.newWinners.sort()).toEqual([ids[0], ids[1]].sort());
    expect(view.teams.filter((t) => t.rank === 1)).toHaveLength(2);
    // 次の回に押してビンゴしたチームは、同着2チームの次（3位）
    game = host(game, { type: "continue" });
    game = open(game, [31, 32, 33, 34, 35]);
    for (const n of [31, 32, 33, 34, 35]) game = stamp(game, ids[2], n);
    expect(game.status).toBe("won");
    view = buildView(game, GUEST);
    expect(view.teams.find((t) => t.id === ids[2])!.rank).toBe(3);
    expect(view.newWinners).toEqual([ids[2]]);
  });

  it("ビンゴした直後は確定待ち。司会者が確定すると順位が決まり、あとから同じ回にビンゴしても覆らない", () => {
    let { game, ids } = stampGame();
    game = open(game, [1, 2, 3, 4, 5]);
    for (const n of [1, 2, 3, 4, 5]) game = stamp(game, ids[0], n);
    let view = buildView(game, GUEST);
    expect(game.status).toBe("won");
    expect(view.winPending).toBe(true);
    expect(view.newWinners).toEqual([ids[0]]);
    // 参加者は確定できない
    expect(() => act(game, { role: "team", teamId: ids[1] }, { type: "confirm" })).toThrow(/司会者だけ/);
    game = host(game, { type: "confirm" });
    view = buildView(game, GUEST);
    expect(view.winPending).toBe(false);
    expect(view.newWinners).toEqual([ids[0]]); // 確定したチームを発表する
    expect(view.teams.find((t) => t.id === ids[0])!.rank).toBe(1);
    // 確定のあとに同じ抽選のうちにビンゴした team2 は、おてつきが少なくても 2位（確定した順位は覆らない）
    game = applyAction(game, { role: "team", teamId: ids[0] }, { type: "stamp", number: 6 }).game;
    for (const n of [5, 4, 3, 2, 1]) game = stamp(game, ids[1], n);
    view = buildView(game, GUEST);
    expect(view.winPending).toBe(true);
    expect(view.newWinners).toEqual([ids[1]]);
    expect(view.teams.find((t) => t.id === ids[0])!.rank).toBe(1);
    expect(view.teams.find((t) => t.id === ids[1])!.rank).toBe(2);
    // 確定し忘れて「続ける」を押しても、その回は確定される
    game = host(game, { type: "continue" });
    expect(game.status).toBe("playing");
    expect(buildView(game, GUEST).teams.find((t) => t.id === ids[1])!.rank).toBe(2);
    expect(host(game, { type: "reset" }).closedRound).toBe(0);
  });

  it("終了すると、確定待ちの回も確定される。自動で開く方式では確定の操作は要らない", () => {
    let { game, ids } = stampGame();
    game = open(game, [1, 2, 3, 4, 5]);
    for (const n of [1, 2, 3, 4, 5]) game = stamp(game, ids[0], n);
    game = host(game, { type: "finish" });
    expect(game.closedRound).toBeGreaterThan(0);
    expect(buildView(game, GUEST).teams.find((t) => t.id === ids[0])!.rank).toBe(1);
    const auto = started().game;
    expect(() => host({ ...auto, status: "won" }, { type: "confirm" })).toThrow(/抽選と同時に確定/);
    expect(buildView(auto, GUEST).winPending).toBe(false);
  });

  it("押し忘れた数字は、あとの回に押してもよいが、その回の到達になる", () => {
    let { game, ids } = stampGame();
    game = open(game, [1, 2, 3, 4, 5]);
    game = open(game, [40]);
    for (const n of [1, 2, 3, 4, 5]) game = stamp(game, ids[0], n);
    const rounds = game.teams[0].stamps.map((st) => st.round);
    expect(new Set(rounds)).toEqual(new Set([game.draws.length]));
    expect(computeStandings(game).achieved[ids[0]]).toBe(game.draws.length);
  });

  it("抽選を取り消すと、その数字のスタンプも消えてビンゴも取り消される", () => {
    let { game, ids } = stampGame();
    game = open(game, [1, 2, 3, 4]);
    game = open(game, [5]);
    for (const n of [1, 2, 3, 4, 5]) game = stamp(game, ids[0], n);
    expect(game.status).toBe("won");
    game = host(game, { type: "undo" });
    expect(game.status).toBe("playing");
    expect(game.teams[0].stamps.map((st) => st.n)).toEqual([1, 2, 3, 4]);
    expect(buildView(game, GUEST).teams[0].rank).toBeNull();
    // もう一度 5 が出ても、古いスタンプは残っていないので押し直しが必要
    game = open(game, [5]);
    expect(buildView(game, GUEST).teams[0].lines).toBe(0);
    expect(host(game, { type: "reset" }).teams.every((t) => t.stamps.length === 0)).toBe(true);
  });

  it("会場スクリーン向けに、最新の数字を押したチーム数と最速のチームを出す", () => {
    let { game, ids } = stampGame();
    game = open(game, [1]);
    expect(buildView(game, GUEST).stampInfo).toEqual({ stamped: 0, fastest: null });
    // 押した時刻をずらして、team2 が先に押した状態にする
    const drawnAt = game.draws.at(-1)!.at;
    vi.useFakeTimers();
    try {
      vi.setSystemTime(drawnAt + 1200);
      game = stamp(game, ids[1], 1);
      vi.setSystemTime(drawnAt + 2500);
      game = stamp(game, ids[0], 1);
    } finally {
      vi.useRealTimers();
    }
    const info = buildView(game, GUEST).stampInfo!;
    expect(info.stamped).toBe(2);
    expect(info.fastest).toEqual({ name: "team2", ms: 1200 });
  });

  it("開け方の切り替えは開始前だけ。自動で開く方式ではスタンプを押せない", () => {
    const { game, ids } = stampGame();
    expect(() => host(game, { type: "settings", markMode: "auto" })).toThrow(/いまは/);
    const auto = started().game;
    expect(() => act(auto, { role: "team", teamId: auto.teams[0].id }, { type: "stamp", number: 1 })).toThrow(/自動で開きます/);
    void ids;
  });
});

describe("取消と復帰", () => {
  it("演出中の取消は演出を中止するだけで、その前の抽選は残る", () => {
    let { game } = started();
    game = open(game, [40]);
    game = host(game, { type: "stage:start", rule: "neighbors", base: 10 });
    game = host(game, { type: "undo" });
    expect(game.stage).toBeNull();
    expect(drawnNumbers(game)).toEqual([40]);
    // 演出がないときは、直前の抽選を取り消す
    game = host(game, { type: "undo" });
    expect(drawnNumbers(game)).toEqual([]);
  });

  it("復帰用リンクで接続した事前登録チームは参加済みになる", () => {
    let g = host(createGame({}, "TEST1"), { type: "team:add", name: "事前登録" });
    expect(g.teams[0].claimed).toBe(false);
    g = act(g, { role: "team", teamId: g.teams[0].id }, { type: "rejoin" });
    expect(g.teams[0].claimed).toBe(true);
    expect(() => act(g, GUEST, { type: "rejoin" })).toThrow(GameError);
  });
});

describe("権限と公開範囲", () => {
  it("参加者は抽選・設定変更・進行操作ができない", () => {
    const { game, ids } = started();
    const team: Actor = { role: "team", teamId: ids[0] };
    for (const type of ["draw", "settings", "start", "undo", "stage:start", "finish", "reset", "team:remove", "memory:save"]) {
      expect(() => act(game, team, { type }), type).toThrow(/司会者だけ/);
      expect(() => act(game, GUEST, { type }), type).toThrow(/司会者だけ/);
    }
  });

  it("参加者のビューに秘密情報（トークン・未公開の数字・他チームのカード）を含めない", () => {
    let { game, ids } = started([seqCard(), seqCard(30)]);
    game = host(game, { type: "memory:save", memory: { kind: "number", category: "x", title: "ひみつの数字", number: 64, episode: "ないしょ" } });
    const json = JSON.stringify(buildView(game, { role: "team", teamId: ids[0] }));
    expect(json).not.toContain(game.teams[0].token);
    expect(json).not.toContain("ひみつの数字");
    const view = buildView(game, { role: "team", teamId: ids[0] });
    expect(view.me!.cells).toEqual(seqCard());
    expect(view.teams[1].cells).toBeUndefined();
    expect(view.host).toBeUndefined();
    expect(buildView(game, HOST).host!.memories).toHaveLength(1);
  });

  it("エピソード非公開の設定では、本文を参加者に渡さない", () => {
    let { game } = started();
    game = host(game, { type: "memory:save", memory: { kind: "number", category: "x", title: "T", number: 64, episode: "ないしょの話" } });
    game = host(game, { type: "settings", showEpisodes: false });
    game = open(game, [64]);
    expect(JSON.stringify(buildView(game, GUEST))).not.toContain("ないしょの話");
    expect(JSON.stringify(buildView(game, HOST))).toContain("ないしょの話");
  });

  it("チーム名を伏せると、他の参加者には仮の名前で表示される", () => {
    let { game, ids } = started([seqCard(), seqCard(30)]);
    game = host(game, { type: "team:hide", teamId: ids[1], hidden: true });
    expect(buildView(game, GUEST).teams[1].name).toBe("チーム2");
    expect(buildView(game, { role: "team", teamId: ids[1] }).me!.name).toBe("team2");
  });
});
