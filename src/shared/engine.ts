/**
 * ターゲットビンゴのルールエンジン。
 * すべて純粋関数で、サーバー（確定処理）とブラウザ（表示用の再計算）の両方から使う。
 * カードの開放状態は「中央FREE + 取消されていない抽選履歴」から毎回再計算する。
 */
import type {
  Actor, Candidate, Cell, DrawEvent, DrawItem, Game, GameResult, GameView, Memory, Note, Quiz,
  RuleType, Settings, SpecialRule, Stage, StageView, Stamp, Team, TeamView,
} from "./types";

export class GameError extends Error {}
const fail = (message: string): never => {
  throw new GameError(message);
};

export const CELL_COUNT = 25;
export const FREE_INDEX = 12;
export const RANGE_OPTIONS = [50, 75, 90] as const;
export const SPECIAL_RULES: SpecialRule[] = ["love", "destiny", "anniversary", "neighbors", "quiz", "lastSpurt"];

export const RULE_LABELS: Record<RuleType, string> = {
  normal: "通常抽選",
  love: "LOVEナンバーチャンス",
  destiny: "運命の数字チャンス",
  anniversary: "記念日チャンス",
  neighbors: "前後賞チャンス",
  quiz: "新郎新婦クイズ",
  lastSpurt: "ラストスパートチャンス",
};

export const RULE_ICONS: Record<RuleType, string> = {
  normal: "🎱", love: "💗", destiny: "🔮", anniversary: "💍", neighbors: "🎯", quiz: "❓", lastSpurt: "🔥",
};

/** 縦5・横5・斜め2 の計12ライン */
export const LINES: number[][] = (() => {
  const lines: number[][] = [];
  for (let r = 0; r < 5; r++) lines.push([0, 1, 2, 3, 4].map((c) => r * 5 + c));
  for (let c = 0; c < 5; c++) lines.push([0, 1, 2, 3, 4].map((r) => r * 5 + c));
  lines.push([0, 6, 12, 18, 24], [4, 8, 12, 16, 20]);
  return lines;
})();

/* --------------------------------- 乱数・ID --------------------------------- */

/** 0 以上 n 未満の一様乱数（剰余の偏りを棄却法で除く） */
export function randomInt(n: number): number {
  if (n <= 0) throw new Error("randomInt: n must be positive");
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % n;
  }
}

const ID_CHARS = "abcdefghijkmnpqrstuvwxyz23456789";
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const pick = (chars: string, len: number) =>
  Array.from({ length: len }, () => chars[randomInt(chars.length)]).join("");
export const newId = () => pick(ID_CHARS, 10);
export const newToken = () => pick(ID_CHARS, 28);
export const newCode = () => pick(CODE_CHARS, 5);
export const normalizeCode = (raw: string) => raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);

/* --------------------------------- カード判定 --------------------------------- */

export const emptyCells = (): Cell[] => Array.from({ length: CELL_COUNT }, () => null);

export const isOpen = (cells: Cell[], index: number, drawn: Set<number>) =>
  index === FREE_INDEX || (cells[index] != null && drawn.has(cells[index] as number));

export function completedLines(cells: Cell[], drawn: Set<number>): number[][] {
  return LINES.filter((line) => line.every((i) => isOpen(cells, i, drawn)));
}

/** あと1マスで完成するライン数 */
export function reachCount(cells: Cell[], drawn: Set<number>): number {
  return LINES.filter((line) => line.filter((i) => !isOpen(cells, i, drawn)).length === 1).length;
}

export type CellError = "range" | "dup";

/** マスごとの入力エラー（範囲外・重複）を返す */
export function cellErrors(cells: Cell[], min: number, max: number): (CellError | null)[] {
  const count = new Map<number, number>();
  cells.forEach((c, i) => {
    if (i !== FREE_INDEX && c != null) count.set(c, (count.get(c) ?? 0) + 1);
  });
  return cells.map((c, i) => {
    if (i === FREE_INDEX || c == null) return null;
    if (!Number.isInteger(c) || c < min || c > max) return "range";
    return (count.get(c) ?? 0) > 1 ? "dup" : null;
  });
}

export const filledCount = (cells: Cell[]) => cells.filter((c, i) => i !== FREE_INDEX && c != null).length;

function parseCells(raw: unknown): Cell[] {
  if (!Array.isArray(raw) || raw.length !== CELL_COUNT) return fail("カードの形式が正しくありません。");
  return raw.map((v, i) => {
    if (i === FREE_INDEX || v == null || v === "") return null;
    const n = Number(v);
    return Number.isInteger(n) ? n : fail("数字以外が入力されています。");
  });
}

/* --------------------------------- 抽選履歴 --------------------------------- */

/** 数字候補の計算に必要な部分（司会者画面でも同じ計算を使う） */
export type NumberSource = Pick<Game, "memories" | "settings" | "draws">;

export const activeDraws = (game: Pick<Game, "draws">) => game.draws.filter((d) => !d.cancelled);
export const drawnNumbers = (game: Pick<Game, "draws">) => activeDraws(game).flatMap((d) => d.opened);

export function remainingNumbers(game: Game): number[] {
  const drawn = new Set(drawnNumbers(game));
  const rest: number[] = [];
  for (let n = game.settings.min; n <= game.settings.max; n++) if (!drawn.has(n)) rest.push(n);
  return rest;
}

/** 有効なスタンプ（取り消された抽選の数字を除く）。押した順に並べる */
export function effectiveStamps(team: Pick<Team, "stamps">, drawn: Set<number>): Stamp[] {
  return (team.stamps ?? []).filter((st) => drawn.has(st.n)).sort((a, b) => a.at - b.at);
}

/**
 * 各チームが規定ライン数へ最初に到達した「回」(抽選の連番)と順位、各チームの開いているマスを求める。
 * 同じ回に到達したチームは同着になる。
 *
 * - 自動で開く方式: 抽選履歴を先頭から再生し、その抽選で到達したら、その抽選の回
 * - スタンプ方式: スタンプを押した順に再生し、ラインがそろったスタンプを押した時点の回。
 *   開いているマスは、自分で押したマスだけ（押し忘れた当たりは開かない）
 */
export function computeStandings(game: Game) {
  const teams = game.teams.filter((t) => t.confirmed);
  const achieved: Record<string, number> = {};
  /** ビンゴした時点のおてつき回数（同じ回にビンゴしたチームの順位を決める） */
  const foulsAtWin: Record<string, number> = {};
  const drawn = new Set(drawnNumbers(game));
  const opened: Record<string, Set<number>> = {};
  const win = game.settings.winLines;

  if (game.settings.markMode === "stamp") {
    for (const t of teams) {
      const marked = new Set<number>();
      for (const st of effectiveStamps(t, drawn)) {
        marked.add(st.n);
        if (!(t.id in achieved) && completedLines(t.cells, marked).length >= win) {
          achieved[t.id] = st.round;
          foulsAtWin[t.id] = (t.fouls ?? []).filter((at) => at <= st.at).length;
        }
      }
      opened[t.id] = marked;
    }
  } else {
    const replay = new Set<number>();
    for (const ev of activeDraws(game)) {
      ev.opened.forEach((n) => replay.add(n));
      for (const t of teams) {
        if (!(t.id in achieved) && completedLines(t.cells, replay).length >= win) achieved[t.id] = ev.seq;
      }
    }
    for (const t of teams) opened[t.id] = drawn;
  }

  // 早い回にビンゴしたほうが上位。同じ回なら、ビンゴした時点のおてつきが少ないほうが上位。どちらも同じなら同着
  const ahead = (a: string, b: string) =>
    achieved[a] < achieved[b] || (achieved[a] === achieved[b] && (foulsAtWin[a] ?? 0) < (foulsAtWin[b] ?? 0));
  const rank: Record<string, number> = {};
  for (const id of Object.keys(achieved)) {
    rank[id] = 1 + Object.keys(achieved).filter((other) => ahead(other, id)).length;
  }
  return { achieved, rank, drawn, opened, foulsAtWin };
}

/** 当たっているのに押していない数字（スタンプ方式の「見逃し」） */
export function missedNumbers(team: Team, drawn: Set<number>): number[] {
  const marked = new Set(effectiveStamps(team, drawn).map((st) => st.n));
  return team.cells.filter((c): c is number => c != null && drawn.has(c) && !marked.has(c));
}

/** 直近の有効な抽選の回で勝利条件に到達したチームID */
export function latestWinners(game: Game): string[] {
  const last = activeDraws(game).at(-1);
  if (!last) return [];
  const { achieved } = computeStandings(game);
  const round = game.settings.markMode === "stamp" ? openRound(game) : last.seq;
  return Object.keys(achieved).filter((id) => achieved[id] === round);
}

/**
 * スタンプ方式で、いまスタンプを押すと記録される「回」。
 * ふつうは最後の抽選の連番。司会者がその回の順位を確定したあとは、少しだけ後ろの回にする
 * （確定した順位が、あとからのビンゴで覆らないように）。
 */
export function openRound(game: Pick<Game, "draws" | "closedRound">): number {
  const last = activeDraws(game).at(-1)?.seq ?? 0;
  const closed = game.closedRound ?? 0;
  return last > closed ? last : closed + 0.001;
}

/* ------------------------------ 二人にまつわる数字 ------------------------------ */

export function memoryNumbers(m: Memory): number[] {
  if (m.kind === "date") return [...new Set([m.month, m.day].filter((n): n is number => n != null))];
  return m.number != null ? [m.number] : [];
}

const memoryNote = (m: Memory): Note => ({
  title: m.title || m.category,
  detail: m.kind === "date" ? `${m.month}月${m.day}日` : undefined,
  episode: m.episode,
  hideEpisode: m.hideEpisode || undefined,
});

/** 登録済みの数字候補。同じ数字はまとめ、範囲外・抽選済みは印を付ける */
export function loveCandidates(game: NumberSource): Candidate[] {
  const drawn = new Set(drawnNumbers(game));
  const map = new Map<number, Note[]>();
  for (const m of game.memories) {
    for (const n of memoryNumbers(m)) map.set(n, [...(map.get(n) ?? []), memoryNote(m)]);
  }
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([number, notes]) => ({
      number,
      notes,
      inRange: number >= game.settings.min && number <= game.settings.max,
      drawn: drawn.has(number),
    }));
}

/**
 * カード作成中に参加者へ見せるクイズのヒント（問題文だけ）。
 * 公開を外したクイズと、正解が数字の範囲外で当たりようのないクイズは出さない。
 * カードを作る段階のためのものなので、開始後は空にする。
 */
export function quizHints(game: Pick<Game, "quizzes" | "settings" | "status">): string[] {
  if (game.status !== "lobby") return [];
  return game.quizzes
    .filter((q) => q.hint !== false && q.answer >= game.settings.min && q.answer <= game.settings.max)
    .map((q) => q.question);
}

/**
 * 通常抽選に出さない数字: 二人にまつわる日付・数字と、クイズの正解（範囲内のもの）。
 * これらは特殊ルールの演出と一緒に出すために取っておく。運命の数字は含めない。
 */
export function reservedNumbers(game: Pick<Game, "memories" | "quizzes" | "settings">): Set<number> {
  const inRange = (n: number) => n >= game.settings.min && n <= game.settings.max;
  const list = [...game.memories.flatMap(memoryNumbers), ...game.quizzes.map((q) => q.answer)];
  return new Set(list.filter(inRange));
}

/** ラストスパートで選べる数字（LOVEナンバー + 記念日数字の前後） */
export function spurtPool(game: NumberSource): { number: number; neighbor: boolean }[] {
  const direct = new Set(loveCandidates(game).map((c) => c.number));
  const pool = new Map<number, boolean>();
  direct.forEach((n) => pool.set(n, false));
  for (const m of game.memories) {
    if (m.kind !== "date") continue;
    for (const n of memoryNumbers(m)) {
      for (const k of [n - 1, n + 1]) if (!pool.has(k)) pool.set(k, true);
    }
  }
  return [...pool.entries()]
    .filter(([n]) => n >= game.settings.min && n <= game.settings.max)
    .sort((a, b) => a[0] - b[0])
    .map(([number, neighbor]) => ({ number, neighbor }));
}

/* --------------------------------- ゲーム生成 --------------------------------- */

export const defaultSettings = (): Settings => ({
  min: 1,
  max: 75,
  winLines: 3,
  rules: { love: true, destiny: true, anniversary: true, neighbors: true, quiz: true, lastSpurt: true },
  loveMax: 5,
  spurtUses: 1,
  spurtMax: 6,
  showEpisodes: true,
  teamMode: "open",
  markMode: "stamp",
});

const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const int = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) ? n : null;
};
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function createGame(input: { title?: unknown; groomName?: unknown; brideName?: unknown }, code = newCode()): Game {
  return {
    code,
    title: text(input.title, 40) || "Wedding After Party",
    groomName: text(input.groomName, 16) || "新郎",
    brideName: text(input.brideName, 16) || "新婦",
    status: "lobby",
    settings: defaultSettings(),
    memories: [],
    quizzes: [],
    destiny: { groom: [], bride: [] },
    teams: [],
    draws: [],
    stage: null,
    createdAt: Date.now(),
    closedRound: 0,
    lastConfirmed: null,
  };
}

/* --------------------------------- 演出の組み立て --------------------------------- */

const inRange = (g: Game, n: number) => n >= g.settings.min && n <= g.settings.max;

function itemStatus(game: Game, n: number, drawn: Set<number>): DrawItem["status"] {
  return !inRange(game, n) ? "out" : drawn.has(n) ? "already" : "new";
}

function intList(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const list = raw.map(int).filter((n): n is number => n != null);
  return [...new Set(list)];
}

function buildStage(game: Game, rule: SpecialRule, payload: Record<string, unknown>): Stage {
  const drawn = new Set(drawnNumbers(game));
  const candidates = loveCandidates(game);
  const notesOf = (n: number) => candidates.find((c) => c.number === n)?.notes ?? [];
  const item = (number: number, label?: string, notes = notesOf(number)): DrawItem => ({
    number, label, notes, status: itemStatus(game, number, drawn),
  });
  const base = { rule, title: RULE_LABELS[rule], step: 0 };

  switch (rule) {
    case "love": {
      const numbers = intList(payload.numbers);
      if (numbers.length === 0) fail("発表する数字を選んでください。");
      if (numbers.length > game.settings.loveMax) fail(`一度に選べるのは${game.settings.loveMax}個までです。`);
      if (numbers.some((n) => !candidates.some((c) => c.number === n))) fail("登録されていない数字が含まれています。");
      return { ...base, subtitle: "二人にゆかりのある数字", items: numbers.map((n) => item(n)) };
    }
    case "destiny": {
      const { groom, bride } = game.destiny;
      if (groom.length + bride.length === 0) fail("運命の数字がまだ登録されていません。");
      const numbers = [...new Set([...groom, ...bride])];
      const who = (n: number) =>
        [groom.includes(n) ? game.groomName : null, bride.includes(n) ? game.brideName : null]
          .filter(Boolean).join("＆");
      return { ...base, subtitle: `${game.groomName}と${game.brideName}が選んだ数字`, items: numbers.map((n) => item(n, who(n))) };
    }
    case "anniversary": {
      const m = game.memories.find((x) => x.id === payload.memoryId && x.kind === "date") ?? fail("記念日を選んでください。");
      const numbers = memoryNumbers(m);
      return {
        ...base,
        subtitle: m.title || m.category,
        message: m.episode || undefined,
        hideMessage: m.hideEpisode || undefined,
        refId: m.id,
        items: numbers.map((n, i) => item(n, numbers.length === 1 ? "月・日" : i === 0 ? "月" : "日", [])),
      };
    }
    case "neighbors": {
      const n = int(payload.base) ?? fail("基準の数字を入力してください。");
      if (!inRange(game, n)) fail(`基準の数字は${game.settings.min}〜${game.settings.max}で指定してください。`);
      return { ...base, subtitle: "基準の数字とその前後", items: [item(n, "基準"), item(n - 1, "前賞"), item(n + 1, "後賞")] };
    }
    case "quiz": {
      const q = game.quizzes.find((x) => x.id === payload.quizId) ?? fail("クイズを選んでください。");
      if (activeDraws(game).some((d) => d.type === "quiz" && d.refId === q.id)) fail("このクイズは出題済みです。");
      return {
        ...base, question: q.question, message: q.episode || undefined, refId: q.id,
        items: [item(q.answer, "正解", [])],
      };
    }
    case "lastSpurt": {
      const used = activeDraws(game).filter((d) => d.type === "lastSpurt").length;
      if (used >= game.settings.spurtUses) fail("ラストスパートの発動回数を使い切りました。");
      const numbers = intList(payload.numbers);
      if (numbers.length === 0) fail("発表する数字を選んでください。");
      if (numbers.length > game.settings.spurtMax) fail(`一度に選べるのは${game.settings.spurtMax}個までです。`);
      const pool = spurtPool(game);
      const entry = (n: number) => pool.find((p) => p.number === n) ?? fail("選択できない数字が含まれています。");
      return {
        ...base, subtitle: "終盤の大チャンス！",
        items: numbers.map((n) => item(n, entry(n).neighbor ? "前後賞" : undefined)),
      };
    }
  }
}

/** 運命の数字の入力を検証する（新郎・新婦それぞれ最大3個、範囲内） */
function parseDestiny(game: Game, groom: unknown, bride: unknown): Game["destiny"] {
  const side = (raw: unknown) => {
    const list = intList(raw);
    if (list.length > 3) fail("運命の数字はそれぞれ3個までです。");
    if (list.some((n) => !inRange(game, n))) fail(`運命の数字は${game.settings.min}〜${game.settings.max}で入力してください。`);
    return list;
  };
  return { groom: side(groom), bride: side(bride) };
}

/** いまの回の順位を確定する（スタンプ方式） */
function closeRound(game: Game) {
  const round = openRound(game);
  game.closedRound = round;
  game.lastConfirmed = round;
}

/** 抽選イベントを確定する。同一イベント内の到達者は同着として扱う */
function commitDraw(game: Game, ev: Omit<DrawEvent, "seq" | "at" | "opened">): void {
  const drawn = new Set(drawnNumbers(game));
  const items = ev.items.map((it) => ({ ...it, status: itemStatus(game, it.number, drawn) }));
  const opened = [...new Set(items.filter((it) => it.status === "new").map((it) => it.number))];
  game.draws.push({ ...ev, items, opened, seq: game.draws.length + 1, at: Date.now() });
  game.stage = null;
  if (game.settings.markMode === "auto" && latestWinners(game).length > 0) game.status = "won";
}

/* --------------------------------- アクション --------------------------------- */

export interface Action {
  type: string;
  [key: string]: unknown;
}

const HOST_ONLY = new Set([
  "settings", "memory:save", "memory:delete", "quiz:save", "quiz:delete", "destiny:set", "sample",
  "team:add", "team:rename", "team:hide", "team:remove", "team:unlock",
  "start", "pause", "resume", "confirm", "continue", "finish", "reopen", "reset",
  "draw", "stage:start", "stage:next", "stage:commit", "stage:cancel", "undo",
]);

function teamName(game: Game, raw: unknown, selfId?: string): string {
  const name = text(raw, 20);
  if (!name) fail("チーム名を入力してください。");
  if (game.teams.some((t) => t.id !== selfId && t.name === name)) fail("同じ名前のチームがすでにあります。");
  return name;
}

function addTeam(game: Game, name: string, claimed: boolean): Team {
  if (game.teams.length >= 60) fail("チーム数が上限に達しました。");
  const team: Team = {
    id: newId(), name, token: newToken(), claimed, cells: emptyCells(), confirmed: false, joinedAt: Date.now(), stamps: [], fouls: [],
  };
  game.teams.push(team);
  return team;
}

/** 連打や二重送信で同じ操作が2回確定しないよう、画面が見ていた抽選回数と照合する */
function checkSeq(game: Game, action: Action) {
  if (action.expectSeq != null && action.expectSeq !== game.draws.length) {
    fail("画面の状態が古くなっていました。もう一度操作してください。");
  }
}

/**
 * アクションを適用して新しいゲーム状態を返す（引数は変更しない）。
 * 権限・状態が合わない操作は GameError を投げる。
 */
export function applyAction(prev: Game, actor: Actor, action: Action): { game: Game; result?: Record<string, unknown> } {
  const game: Game = structuredClone(prev);
  const { settings } = game;
  const type = String(action.type);

  if (HOST_ONLY.has(type) && actor.role !== "host") fail("この操作は司会者だけが行えます。");
  const need = (...statuses: Game["status"][]) => {
    if (!statuses.includes(game.status)) fail("いまはこの操作を行えません。");
  };
  const findTeam = (id: unknown) => game.teams.find((t) => t.id === id) ?? fail("チームが見つかりません。");

  switch (type) {
    /* ---------- 設定 ---------- */
    case "settings": {
      if (action.title != null) game.title = text(action.title, 40) || game.title;
      if (action.groomName != null) game.groomName = text(action.groomName, 16) || "新郎";
      if (action.brideName != null) game.brideName = text(action.brideName, 16) || "新婦";
      if (action.max != null && action.max !== settings.max) {
        need("lobby");
        const max = int(action.max);
        if (!RANGE_OPTIONS.includes(max as 50)) fail("数字の範囲が正しくありません。");
        settings.max = max as number;
        for (const t of game.teams) {
          if (t.cells.some((c) => c != null && c > settings.max)) {
            t.cells = t.cells.map((c) => (c != null && c > settings.max ? null : c));
            t.confirmed = false;
          }
        }
        game.destiny.groom = game.destiny.groom.filter((n) => inRange(game, n));
        game.destiny.bride = game.destiny.bride.filter((n) => inRange(game, n));
      }
      if (action.winLines != null && action.winLines !== settings.winLines) {
        need("lobby");
        settings.winLines = clamp(int(action.winLines) ?? 3, 1, 12);
      }
      if (action.teamMode === "open" || action.teamMode === "preset") settings.teamMode = action.teamMode;
      if ((action.markMode === "stamp" || action.markMode === "auto") && action.markMode !== settings.markMode) {
        // 判定の仕方が変わるので、ゲーム中には切り替えない
        need("lobby");
        settings.markMode = action.markMode;
      }
      if (action.rules && typeof action.rules === "object") {
        for (const r of SPECIAL_RULES) {
          const v = (action.rules as Record<string, unknown>)[r];
          if (typeof v === "boolean") settings.rules[r] = v;
        }
      }
      if (action.loveMax != null) settings.loveMax = clamp(int(action.loveMax) ?? 5, 1, 10);
      if (action.spurtUses != null) settings.spurtUses = clamp(int(action.spurtUses) ?? 1, 0, 5);
      if (action.spurtMax != null) settings.spurtMax = clamp(int(action.spurtMax) ?? 6, 1, 10);
      if (typeof action.showEpisodes === "boolean") settings.showEpisodes = action.showEpisodes;
      break;
    }
    case "memory:save": {
      const raw = (action.memory ?? {}) as Record<string, unknown>;
      const kind = raw.kind === "date" ? "date" : "number";
      const m: Memory = {
        id: typeof raw.id === "string" && raw.id ? raw.id : newId(),
        kind,
        category: text(raw.category, 20) || "その他",
        title: text(raw.title, 30) || text(raw.category, 20) || "思い出",
        episode: text(raw.episode, 300),
        hideEpisode: raw.hideEpisode === true || undefined,
      };
      if (kind === "date") {
        const month = int(raw.month);
        const day = int(raw.day);
        if (month == null || month < 1 || month > 12) return fail("月は1〜12で入力してください。");
        if (day == null || day < 1 || day > 31) return fail("日は1〜31で入力してください。");
        m.month = month;
        m.day = day;
      } else {
        const n = int(raw.number);
        if (n == null || n < 1 || n > 999) return fail("数字は1以上の整数で入力してください。");
        m.number = n;
      }
      const i = game.memories.findIndex((x) => x.id === m.id);
      if (i >= 0) game.memories[i] = m;
      else if (game.memories.length >= 60) fail("登録できるのは60件までです。");
      else game.memories.push(m);
      break;
    }
    case "memory:delete":
      game.memories = game.memories.filter((m) => m.id !== action.id);
      break;
    case "quiz:save": {
      const raw = (action.quiz ?? {}) as Record<string, unknown>;
      const answer = int(raw.answer);
      const question = text(raw.question, 120);
      if (!question) fail("問題文を入力してください。");
      if (answer == null || !inRange(game, answer)) return fail(`正解は${settings.min}〜${settings.max}の数字で入力してください。`);
      const q: Quiz = {
        id: typeof raw.id === "string" && raw.id ? raw.id : newId(), question, answer, episode: text(raw.episode, 300),
        hint: raw.hint !== false,
      };
      const i = game.quizzes.findIndex((x) => x.id === q.id);
      if (i >= 0) game.quizzes[i] = q;
      else if (game.quizzes.length >= 30) fail("登録できるのは30問までです。");
      else game.quizzes.push(q);
      break;
    }
    case "quiz:delete":
      game.quizzes = game.quizzes.filter((q) => q.id !== action.id);
      break;
    case "destiny:set":
      game.destiny = parseDestiny(game, action.groom, action.bride);
      break;
    case "sample": {
      if (game.memories.length || game.quizzes.length) fail("すでに登録があるためサンプルは追加できません。");
      const mem = (m: Omit<Memory, "id">) => game.memories.push({ id: newId(), ...m });
      mem({ kind: "date", category: "新郎の誕生日", title: `${game.groomName}の誕生日`, month: 5, day: 12, episode: "毎年この日は、手作りのチーズケーキでお祝いするのが恒例です。" });
      mem({ kind: "date", category: "新婦の誕生日", title: `${game.brideName}の誕生日`, month: 9, day: 23, episode: "初めての誕生日プレゼントは、サプライズの花束でした。" });
      mem({ kind: "date", category: "交際開始日", title: "交際記念日", month: 7, day: 7, episode: "七夕の夜、花火大会の帰り道に告白しました。" });
      mem({ kind: "date", category: "入籍日", title: "入籍記念日", month: 11, day: 22, episode: "いい夫婦の日に、二人で婚姻届を提出しました。" });
      mem({ kind: "number", category: "交際年数", title: "交際年数", number: 4, episode: "出会ってから結婚まで、ちょうど4年。" });
      mem({ kind: "number", category: "ラッキーナンバー", title: `${game.groomName}のラッキーナンバー`, number: 18, episode: "学生時代の背番号。いまでも大事な数字です。" });
      mem({ kind: "number", category: "ラッキーナンバー", title: `${game.brideName}のラッキーナンバー`, number: 33, episode: "なぜか昔から、くじ引きで33番を引くと当たります。" });
      game.quizzes.push(
        { id: newId(), question: "二人の初デート。待ち合わせに遅刻したのは何分？", answer: 15, episode: `正解は15分。遅れたのは${game.groomName}でした。` },
        { id: newId(), question: "プロポーズのとき、バラの花束は何本だった？", answer: 12, episode: "12本のバラ『ダーズンローズ』には、感謝・誠実・幸福などの意味があります。" },
      );
      if (game.destiny.groom.length + game.destiny.bride.length === 0) game.destiny = { groom: [8, 21, 30], bride: [3, 27, 30] };
      break;
    }

    /* ---------- チーム管理（司会者） ---------- */
    case "team:add":
      need("lobby");
      addTeam(game, teamName(game, action.name), false);
      break;
    case "team:rename": {
      const t = findTeam(action.teamId);
      t.name = teamName(game, action.name, t.id);
      break;
    }
    case "team:hide":
      findTeam(action.teamId).hidden = action.hidden === true || undefined;
      break;
    case "team:remove":
      findTeam(action.teamId);
      game.teams = game.teams.filter((t) => t.id !== action.teamId);
      break;
    case "team:unlock":
      need("lobby");
      findTeam(action.teamId).confirmed = false;
      break;

    /* ---------- 参加・カード作成（参加者） ---------- */
    case "join": {
      if (game.status !== "lobby") fail("ゲームはすでに始まっています。司会者にお声がけください。");
      if (settings.teamMode === "preset") fail("チームを一覧から選んでください。");
      const team = addTeam(game, teamName(game, action.name), true);
      return { game, result: { teamId: team.id, token: team.token } };
    }
    case "claim": {
      if (game.status !== "lobby") fail("ゲームはすでに始まっています。司会者にお声がけください。");
      const t = findTeam(action.teamId);
      if (t.claimed) fail("このチームはすでに他の方が参加しています。");
      t.claimed = true;
      return { game, result: { teamId: t.id, token: t.token } };
    }
    case "card:save":
    case "card:confirm": {
      if (actor.role !== "team") return fail("チームとして参加してください。");
      const t = findTeam(actor.teamId);
      if (game.status !== "lobby") fail("ゲーム開始後はカードを変更できません。");
      if (t.confirmed) fail("カードは確定済みです。");
      const cells = parseCells(action.cells);
      const errors = cellErrors(cells, settings.min, settings.max);
      if (type === "card:save") {
        // 下書きは不正なマスだけ落として保存する
        t.cells = cells.map((c, i) => (errors[i] === "range" ? null : c));
        break;
      }
      if (errors.includes("range")) fail(`数字は${settings.min}〜${settings.max}で入力してください。`);
      if (errors.includes("dup")) fail("同じ数字が複数のマスに入っています。");
      if (filledCount(cells) < CELL_COUNT - 1) fail("すべてのマスに数字を入れてください。");
      t.cells = cells;
      t.confirmed = true;
      break;
    }
    case "rejoin": {
      // 復帰用リンクで接続してきたチームを「参加済み」にする
      if (actor.role !== "team") return fail("チームとして参加してください。");
      findTeam(actor.teamId).claimed = true;
      break;
    }
    case "stamp": {
      // 出た数字を自分のカードから探して押す（スタンプ方式）
      if (actor.role !== "team") return fail("チームとして参加してください。");
      if (settings.markMode !== "stamp") fail("このゲームではマスは自動で開きます。");
      if (game.status === "paused") fail("一時停止中です。再開までお待ちください。");
      need("playing", "won");
      const t = findTeam(actor.teamId);
      if (!t.confirmed) fail("カードが確定していません。");
      const n = int(action.number) ?? fail("数字が正しくありません。");
      if (!t.cells.includes(n)) fail("その数字はカードにありません。");
      t.stamps ??= [];
      t.fouls ??= [];
      const now = Date.now();
      if (t.stamps.some((st) => st.n === n)) break;
      // 特殊ルールの演出中に発表済みの数字は、一斉オープンで確定する。それまでは押せないが、おてつきにもしない
      if (game.stage && game.stage.items.slice(0, game.stage.step).some((it) => it.number === n && it.status === "new")) {
        fail("一斉オープンまでお待ちください。オープンと同時にスタンプされます。");
      }
      if (!drawnNumbers(game).includes(n)) {
        // まだ出ていない数字を押したら「おてつき」。回数を数えて全員に見せ、同じ回にビンゴしたチームの順位に使う。
        // 押せない時間は設けない（全部のマスを押す作戦は、おてつきの数が会場に知られることで抑える）
        t.fouls.push(now);
        return { game, result: { foul: true, fouls: t.fouls.length } };
      }
      const before = latestWinners(game);
      t.stamps.push({ n, at: now, round: openRound(game) });
      // この回で新しくビンゴしたチームがいれば、ゲームを止めて「フィニッシュ」を知らせる。順位は司会者の確定で決まる
      const after = latestWinners(game);
      if (after.some((id) => !before.includes(id))) {
        game.status = "won";
        game.lastConfirmed = null;
      }
      break;
    }
    case "card:edit": {
      if (actor.role !== "team") return fail("チームとして参加してください。");
      if (game.status !== "lobby") fail("ゲーム開始後はカードを変更できません。");
      findTeam(actor.teamId).confirmed = false;
      break;
    }

    /* ---------- 進行 ---------- */
    case "start":
      need("lobby");
      if (!game.teams.some((t) => t.confirmed)) fail("カードを確定したチームがまだありません。");
      game.status = "playing";
      break;
    case "pause":
      need("playing");
      game.status = "paused";
      break;
    case "resume":
      need("paused");
      game.status = "playing";
      break;
    case "confirm": {
      // スタンプ方式: いまの回にビンゴしたチームの順位を確定して、全員に発表する
      need("won");
      if (settings.markMode !== "stamp") fail("このゲームでは順位は抽選と同時に確定します。");
      if (latestWinners(game).length === 0) fail("確定する順位がありません。");
      closeRound(game);
      break;
    }
    case "continue":
      need("won");
      // 確定し忘れたまま進めた場合も、いまの回の順位は確定させる
      if (settings.markMode === "stamp" && latestWinners(game).length > 0) closeRound(game);
      game.status = "playing";
      game.lastConfirmed = null;
      break;
    case "finish":
      need("playing", "paused", "won");
      if (settings.markMode === "stamp" && game.status === "won" && latestWinners(game).length > 0) closeRound(game);
      game.status = "finished";
      game.stage = null;
      break;
    case "reopen":
      need("finished");
      game.status = "playing";
      break;
    case "reset":
      game.draws = [];
      game.stage = null;
      game.status = "lobby";
      game.closedRound = 0;
      game.lastConfirmed = null;
      for (const t of game.teams) {
        t.stamps = [];
        t.fouls = [];
      }
      break;

    /* ---------- 抽選 ---------- */
    case "draw": {
      need("playing");
      checkSeq(game, action);
      if (game.stage) fail("特殊ルールの演出中です。先に完了または中止してください。");
      const rest = remainingNumbers(game);
      if (rest.length === 0) fail("すべての数字が抽選済みです。");
      // 二人の数字とクイズの正解は、特殊ルールで出すために通常抽選から外す。
      // ほかの数字がすべて出たあとは、外していた数字も出す（ゲームが進まなくならないように）
      const reserved = reservedNumbers(game);
      const ordinary = rest.filter((n) => !reserved.has(n));
      const pool = ordinary.length > 0 ? ordinary : rest;
      const number = pool[randomInt(pool.length)];
      const notes = loveCandidates(game).find((c) => c.number === number)?.notes ?? [];
      commitDraw(game, { type: "normal", title: RULE_LABELS.normal, items: [{ number, status: "new", notes }] });
      break;
    }
    case "stage:start": {
      need("playing");
      checkSeq(game, action);
      if (game.stage) fail("すでに演出中です。");
      const rule = action.rule as SpecialRule;
      if (!SPECIAL_RULES.includes(rule)) return fail("ルールの指定が正しくありません。");
      if (!settings.rules[rule]) fail("このルールは設定で無効になっています。");
      // 運命の数字は、発動の画面でその場で入力された数字があれば、それを保存して使う
      if (rule === "destiny" && (action.groom !== undefined || action.bride !== undefined)) {
        game.destiny = parseDestiny(game, action.groom, action.bride);
      }
      game.stage = buildStage(game, rule, action);
      break;
    }
    case "stage:next": {
      need("playing");
      const stage = game.stage ?? fail("演出中ではありません。");
      if (stage.step < stage.items.length) stage.step += 1;
      break;
    }
    case "stage:cancel":
      game.stage = null;
      break;
    case "stage:commit": {
      need("playing");
      checkSeq(game, action);
      const stage = game.stage ?? fail("演出中ではありません。");
      const { rule, step, ...rest } = stage;
      void step;
      commitDraw(game, { ...rest, type: rule });
      break;
    }
    case "undo": {
      need("playing", "paused", "won");
      checkSeq(game, action);
      // 演出中は、まだ何も開いていない。演出を中止するだけで、その前の抽選には触れない
      if (game.stage) {
        game.stage = null;
        break;
      }
      const last = activeDraws(game).at(-1) ?? fail("取り消せる抽選がありません。");
      last.cancelled = true;
      // 取り消した数字のスタンプも消す（あとで同じ数字が出たとき、古いスタンプが残らないように）
      const remain = new Set(drawnNumbers(game));
      for (const t of game.teams) t.stamps = (t.stamps ?? []).filter((st) => remain.has(st.n));
      // 取消後は履歴から勝敗を再計算する。直前の抽選で決まった勝利は無かったことになる
      if (game.status === "won") game.status = "playing";
      game.lastConfirmed = null;
      break;
    }
    default:
      fail("不明な操作です。");
  }
  return { game };
}

/* --------------------------------- ビュー生成 --------------------------------- */

function publicItems(items: DrawItem[], showEpisodes: boolean): DrawItem[] {
  return items.map((it) => ({
    ...it,
    notes: it.notes.map((n) => ({ title: n.title, detail: n.detail, episode: showEpisodes && !n.hideEpisode ? n.episode : "" })),
  }));
}

/**
 * 役割ごとに見せてよい情報だけを抜き出す。
 * 参加者には、未公開の「二人の数字」・他チームのカード・各種トークンを渡さない。
 */
export function buildView(game: Game, who: Actor): GameView {
  // 削除されたチームのトークンで接続している場合は、未参加の閲覧者として扱う
  const actor: Actor = who.role === "team" && !game.teams.some((t) => t.id === who.teamId) ? { role: "guest" } : who;
  const isHost = actor.role === "host";
  const show = game.settings.showEpisodes;
  const { achieved, rank, drawn, opened } = computeStandings(game);
  const started = game.status !== "lobby";
  const stampMode = game.settings.markMode === "stamp";
  const finished = game.status === "finished";

  const teams: TeamView[] = game.teams.map((t, i) => {
    const mine = actor.role === "team" && actor.teamId === t.id;
    const view: TeamView = {
      id: t.id,
      name: t.hidden && !isHost && !mine ? `チーム${i + 1}` : t.name,
      claimed: t.claimed,
      confirmed: t.confirmed,
      hidden: !!t.hidden,
      filled: filledCount(t.cells),
      // スタンプ方式では、押したマスだけを数える。押していない当たりの場所は、他の画面からも分からない
      lines: t.confirmed ? completedLines(t.cells, opened[t.id] ?? drawn).length : 0,
      reach: t.confirmed ? reachCount(t.cells, opened[t.id] ?? drawn) : 0,
      mask: started && t.confirmed ? t.cells.map((_, idx) => isOpen(t.cells, idx, opened[t.id] ?? drawn)) : null,
      achievedSeq: achieved[t.id] ?? null,
      rank: rank[t.id] ?? null,
      stamped: stampMode && t.confirmed ? effectiveStamps(t, drawn).length : 0,
      fouls: stampMode ? (t.fouls ?? []).length : 0,
      missed: stampMode && t.confirmed && started && (isHost || finished) ? missedNumbers(t, drawn).length : null,
    };
    if (isHost) {
      view.token = t.token;
      view.cells = t.cells;
    }
    return view;
  });

  const draws: DrawEvent[] = isHost
    ? game.draws
    : game.draws.map((d) => ({
        ...d,
        hideMessage: undefined,
        message: show && !d.hideMessage ? d.message : undefined,
        items: publicItems(d.items, show),
      }));

  let stage: StageView | null = null;
  if (game.stage) {
    const s = game.stage;
    const done = s.step >= s.items.length;
    const visible = s.items.slice(0, s.step);
    stage = {
      rule: s.rule,
      title: s.title,
      subtitle: s.subtitle,
      question: s.question,
      message: done && (isHost || (show && !s.hideMessage)) ? s.message : undefined,
      items: isHost ? visible : publicItems(visible, show),
      total: s.items.length,
      step: s.step,
    };
  }

  const view: GameView = {
    role: actor.role,
    code: game.code,
    title: game.title,
    groomName: game.groomName,
    brideName: game.brideName,
    status: game.status,
    settings: game.settings,
    teams,
    draws,
    drawn: drawnNumbers(game),
    stage,
    ...winnerView(game, achieved),
    hints: quizHints(game),
    stampInfo: stampMode ? stampSummary(game, teams, drawn) : null,
  };

  if (actor.role === "team") {
    const t = game.teams.find((x) => x.id === actor.teamId);
    if (t) {
      view.me = {
        id: t.id, name: t.name, cells: t.cells, confirmed: t.confirmed,
        stamps: stampMode ? effectiveStamps(t, drawn).map((st) => st.n) : [],
        missed: stampMode && finished && t.confirmed ? missedNumbers(t, drawn) : null,
      };
    }
  }
  if (isHost) {
    view.host = {
      memories: game.memories,
      quizzes: game.quizzes,
      destiny: game.destiny,
      candidates: loveCandidates(game),
      stageFull: game.stage,
      usedQuizIds: activeDraws(game).filter((d) => d.type === "quiz" && d.refId).map((d) => d.refId as string),
      spurtUsed: activeDraws(game).filter((d) => d.type === "lastSpurt").length,
    };
  }
  return view;
}

/**
 * いま発表するチームと、確定待ちかどうか。
 * スタンプ方式でビンゴしたチームがいれば「確定待ち」。司会者が確定したあとは、確定したチームを発表する
 */
function winnerView(game: Game, achieved: Record<string, number>): Pick<GameView, "newWinners" | "winPending"> {
  const pending = latestWinners(game);
  if (game.settings.markMode !== "stamp") return { newWinners: pending, winPending: false };
  if (game.status === "won" && pending.length > 0) return { newWinners: pending, winPending: true };
  if (game.status === "won" && game.lastConfirmed != null) {
    return { newWinners: Object.keys(achieved).filter((id) => achieved[id] === game.lastConfirmed), winPending: false };
  }
  return { newWinners: pending, winPending: false };
}

/** 最新の抽選の数字を押したチームの数と、最速で押したチーム（会場スクリーンの実況用） */
function stampSummary(game: Game, views: TeamView[], drawn: Set<number>): GameView["stampInfo"] {
  const last = activeDraws(game).at(-1);
  if (!last || last.opened.length === 0) return null;
  const latest = new Set(last.opened);
  let stamped = 0;
  let fastest: { name: string; ms: number } | null = null;
  game.teams.forEach((t, i) => {
    const first = effectiveStamps(t, drawn).find((st) => latest.has(st.n) && st.at >= last.at);
    if (!first) return;
    stamped += 1;
    const ms = first.at - last.at;
    if (!fastest || ms < fastest.ms) fastest = { name: views[i].name, ms };
  });
  return { stamped, fastest };
}

/** 表示用の順位表（達成順 → ライン数 → リーチ数） */
export function sortStandings(teams: TeamView[]): TeamView[] {
  return teams
    .filter((t) => t.confirmed)
    .sort((a, b) =>
      (a.rank ?? 999) - (b.rank ?? 999) || b.lines - a.lines || b.reach - a.reach || a.fouls - b.fouls || a.name.localeCompare(b.name, "ja"));
}

/** 終了時に保存する結果（勝者・同着区分・最終順位・抽選履歴） */
export function buildResult(game: Game): GameResult {
  const teams = sortStandings(buildView(game, { role: "host" }).teams);
  const winners = teams.filter((t) => t.rank === 1).map((t) => t.name);
  return {
    winners,
    tie: winners.length > 1,
    standings: teams.map((t) => ({ name: t.name, rank: t.rank, lines: t.lines, fouls: t.fouls })),
    drawn: drawnNumbers(game),
    finishedAt: Date.now(),
  };
}
