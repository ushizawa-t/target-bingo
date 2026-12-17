/**
 * D1 へのアクセス。D1 が持つのは「事前登録データ」と「結果」:
 * ゲーム設定(games)、二人に関係する数字(couple_numbers)、クイズ・運命の数字(special_events)。
 */
import { buildResult, defaultSettings } from "../src/shared/engine";
import type { Game, GameSummary, Memory, Quiz, Settings, Status } from "../src/shared/types";

/** D1 に保存する部分（事前登録データ） */
export type GameConfig = Pick<
  Game, "code" | "title" | "groomName" | "brideName" | "settings" | "memories" | "quizzes" | "destiny" | "createdAt"
>;

type GameRow = {
  code: string; title: string; groom_name: string; bride_name: string; settings: string;
  status: Status; created_at: number; finished_at: number | null;
};
type MemoryRow = {
  id: string; kind: "date" | "number"; category: string; title: string;
  month: number | null; day: number | null; number: number | null; episode: string; hide_episode: number;
};
type EventRow = { id: string; type: "quiz" | "destiny"; numbers: string; message: string; config: string };

const parse = <T>(raw: string | null | undefined, fallback: T): T => {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

export async function listGames(db: D1Database): Promise<GameSummary[]> {
  const { results } = await db
    .prepare("SELECT code, title, groom_name, bride_name, status, created_at, finished_at FROM games ORDER BY created_at DESC LIMIT 100")
    .all<GameRow>();
  return results.map((r) => ({
    code: r.code, title: r.title, groomName: r.groom_name, brideName: r.bride_name,
    status: r.status, createdAt: r.created_at, finishedAt: r.finished_at,
  }));
}

export async function gameExists(db: D1Database, code: string): Promise<boolean> {
  return (await db.prepare("SELECT 1 FROM games WHERE code = ?").bind(code).first()) != null;
}

/** 参加コードが衝突した場合は false を返す */
export async function insertGame(db: D1Database, game: Game): Promise<boolean> {
  const res = await db
    .prepare("INSERT OR IGNORE INTO games (code, title, groom_name, bride_name, settings, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(game.code, game.title, game.groomName, game.brideName, JSON.stringify(game.settings), game.status, game.createdAt)
    .run();
  return res.meta.changes > 0;
}

export async function deleteGame(db: D1Database, code: string): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM couple_numbers WHERE game_code = ?").bind(code),
    db.prepare("DELETE FROM special_events WHERE game_code = ?").bind(code),
    db.prepare("DELETE FROM games WHERE code = ?").bind(code),
  ]);
}

export async function loadConfig(db: D1Database, code: string): Promise<GameConfig | null> {
  const [games, memories, events] = await db.batch([
    db.prepare("SELECT * FROM games WHERE code = ?").bind(code),
    db.prepare("SELECT * FROM couple_numbers WHERE game_code = ? ORDER BY sort_order").bind(code),
    db.prepare("SELECT * FROM special_events WHERE game_code = ? ORDER BY sort_order").bind(code),
  ]);
  const row = (games.results as GameRow[])[0];
  if (!row) return null;

  const destiny = { groom: [] as number[], bride: [] as number[] };
  const quizzes: Quiz[] = [];
  for (const e of events.results as EventRow[]) {
    const numbers = parse<number[]>(e.numbers, []);
    const config = parse<{ question?: string; hint?: boolean; side?: "groom" | "bride" }>(e.config, {});
    // hint は後から足した項目。保存済みのクイズには無いので、無ければ公開として扱う
    if (e.type === "quiz") quizzes.push({ id: e.id, question: config.question ?? "", answer: numbers[0], episode: e.message, hint: config.hint !== false });
    else if (config.side === "groom" || config.side === "bride") destiny[config.side] = numbers;
  }

  return {
    code: row.code,
    title: row.title,
    groomName: row.groom_name,
    brideName: row.bride_name,
    // 後から設定項目が増えても、保存済みゲームが壊れないよう既定値で補う
    settings: { ...defaultSettings(), ...parse<Partial<Settings>>(row.settings, {}) },
    memories: (memories.results as MemoryRow[]).map((m): Memory => ({
      id: m.id, kind: m.kind, category: m.category, title: m.title,
      month: m.month ?? undefined, day: m.day ?? undefined, number: m.number ?? undefined,
      episode: m.episode, hideEpisode: m.hide_episode ? true : undefined,
    })),
    quizzes,
    destiny,
    createdAt: row.created_at,
  };
}

const changed = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);

/** 状態の差分から、D1 に反映すべき書き込みを組み立てる（変更がなければ空） */
export function configStatements(db: D1Database, prev: Game, next: Game): D1PreparedStatement[] {
  const code = next.code;
  const out: D1PreparedStatement[] = [];

  if (changed([prev.title, prev.groomName, prev.brideName, prev.settings, prev.status],
              [next.title, next.groomName, next.brideName, next.settings, next.status])) {
    out.push(
      db.prepare("UPDATE games SET title = ?, groom_name = ?, bride_name = ?, settings = ?, status = ? WHERE code = ?")
        .bind(next.title, next.groomName, next.brideName, JSON.stringify(next.settings), next.status, code),
    );
  }
  if (next.status === "finished" && prev.status !== "finished") {
    const result = buildResult(next);
    out.push(db.prepare("UPDATE games SET result = ?, finished_at = ? WHERE code = ?").bind(JSON.stringify(result), result.finishedAt, code));
  } else if (prev.status === "finished" && next.status !== "finished") {
    out.push(db.prepare("UPDATE games SET result = NULL, finished_at = NULL WHERE code = ?").bind(code));
  }

  if (changed(prev.memories, next.memories)) {
    out.push(db.prepare("DELETE FROM couple_numbers WHERE game_code = ?").bind(code));
    next.memories.forEach((m, i) => out.push(
      db.prepare("INSERT INTO couple_numbers (id, game_code, kind, category, title, month, day, number, episode, hide_episode, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(m.id, code, m.kind, m.category, m.title, m.month ?? null, m.day ?? null, m.number ?? null, m.episode, m.hideEpisode ? 1 : 0, i),
    ));
  }

  if (changed([prev.quizzes, prev.destiny], [next.quizzes, next.destiny])) {
    const insert = "INSERT INTO special_events (id, game_code, type, numbers, message, config, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)";
    out.push(db.prepare("DELETE FROM special_events WHERE game_code = ?").bind(code));
    next.quizzes.forEach((q, i) => out.push(
      db.prepare(insert).bind(q.id, code, "quiz", JSON.stringify([q.answer]), q.episode, JSON.stringify({ question: q.question, hint: q.hint !== false }), i),
    ));
    (["groom", "bride"] as const).forEach((side, i) => out.push(
      db.prepare(insert).bind(`${code}:${side}`, code, "destiny", JSON.stringify(next.destiny[side]), "", JSON.stringify({ side }), 1000 + i),
    ));
  }
  return out;
}
