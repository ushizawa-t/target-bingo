import { DurableObject } from "cloudflare:workers";
import { applyAction, buildView, GameError } from "../src/shared/engine";
import { drawLockRemaining, LOCKED_ACTIONS } from "../src/shared/timing";
import {
  CLOSE_NOT_FOUND, type Actor, type Cell, type ClientMessage, type DrawEvent, type Game, type ServerMessage,
  type Stage, type Stamp, type Status, type Team,
} from "../src/shared/types";
import { configStatements, loadConfig } from "./db";
import type { Env } from "./index";

/** 各 WebSocket に結び付ける接続情報（ハイバネーションを跨いで保持される） */
type Attachment = { role: "host" } | { role: "team"; teamId: string } | { role: "guest" };

type TeamRow = {
  id: string; name: string; token: string; claimed: number; confirmed: number; hidden: number;
  joined_at: number; cells: string;
};
type DrawRow = { data: string; cancelled: number };

/**
 * 1ゲーム = 1 Durable Object（参加コードごと）。
 * 抽選・ビンゴ判定・勝利確定・直前取消はすべてここで1件ずつ直列に実行する。
 *
 * - 進行中の状態（状態・チーム・カード・抽選履歴）: この Durable Object の SQLite
 * - 事前登録データ（設定・二人の数字・クイズ）と結果: D1
 * カードの開放状態は保存せず、抽選履歴から毎回再計算する。
 */
export class GameRoom extends DurableObject<Env> {
  private game: Game | null = null;
  private loading: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    const sql = this.ctx.storage.sql;
    sql.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    sql.exec(`CREATE TABLE IF NOT EXISTS teams (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, token TEXT NOT NULL,
      claimed INTEGER NOT NULL, confirmed INTEGER NOT NULL, hidden INTEGER NOT NULL, joined_at INTEGER NOT NULL)`);
    sql.exec("CREATE TABLE IF NOT EXISTS cards (team_id TEXT PRIMARY KEY, cells TEXT NOT NULL)");
    // スタンプ方式で、各チームが押したスタンプ（後から追加したテーブル。既存のゲームでも作られる）
    sql.exec(`CREATE TABLE IF NOT EXISTS stamps (
      team_id TEXT NOT NULL, number INTEGER NOT NULL, at INTEGER NOT NULL, round INTEGER NOT NULL,
      PRIMARY KEY (team_id, number))`);
    // おてつきの時刻（後から追加したテーブル）
    sql.exec("CREATE TABLE IF NOT EXISTS fouls (team_id TEXT NOT NULL, at INTEGER NOT NULL)");
    sql.exec(`CREATE TABLE IF NOT EXISTS draws (
      seq INTEGER PRIMARY KEY, type TEXT NOT NULL, opened TEXT NOT NULL, at INTEGER NOT NULL,
      cancelled INTEGER NOT NULL, data TEXT NOT NULL)`);
  }

  /* ------------------------------ 読み込み・保存 ------------------------------ */

  private meta<T>(key: string, fallback: T): T {
    const row = this.ctx.storage.sql.exec("SELECT value FROM meta WHERE key = ?", key).toArray()[0];
    return row ? (JSON.parse(row.value as string) as T) : fallback;
  }

  private setMeta(key: string, value: unknown) {
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", key, JSON.stringify(value));
  }

  /** D1 の事前登録データと、SQLite の進行状態を合わせて1つのゲーム状態に組み立てる */
  private ensure(code?: string): Promise<void> {
    if (this.game) return Promise.resolve();
    this.loading ??= (async () => {
      const known = this.meta<string | null>("code", null) ?? code;
      if (!known) return;
      const config = await loadConfig(this.env.DB, known);
      if (!config) return;
      const sql = this.ctx.storage.sql;
      this.setMeta("code", known);

      const stamps = new Map<string, Stamp[]>();
      for (const row of sql.exec("SELECT team_id, number, at, round FROM stamps ORDER BY at").toArray()) {
        const list = stamps.get(row.team_id as string) ?? [];
        list.push({ n: row.number as number, at: row.at as number, round: row.round as number });
        stamps.set(row.team_id as string, list);
      }
      const fouls = new Map<string, number[]>();
      for (const row of sql.exec("SELECT team_id, at FROM fouls ORDER BY at").toArray()) {
        fouls.set(row.team_id as string, [...(fouls.get(row.team_id as string) ?? []), row.at as number]);
      }
      const teams = sql
        .exec("SELECT t.*, c.cells FROM teams t JOIN cards c ON c.team_id = t.id ORDER BY t.rowid")
        .toArray()
        .map((row): Team => {
          const r = row as unknown as TeamRow;
          return {
            id: r.id, name: r.name, token: r.token, claimed: !!r.claimed, confirmed: !!r.confirmed,
            hidden: r.hidden ? true : undefined, joinedAt: r.joined_at, cells: JSON.parse(r.cells) as Cell[],
            stamps: stamps.get(r.id) ?? [],
            fouls: fouls.get(r.id) ?? [],
          };
        });
      const draws = sql
        .exec("SELECT data, cancelled FROM draws ORDER BY seq")
        .toArray()
        .map((row): DrawEvent => {
          const r = row as unknown as DrawRow;
          return { ...(JSON.parse(r.data) as DrawEvent), cancelled: r.cancelled ? true : undefined };
        });

      this.game = {
        ...config,
        status: this.meta<Status>("status", "lobby"),
        stage: this.meta<Stage | null>("stage", null),
        closedRound: this.meta<number>("closedRound", 0),
        lastConfirmed: this.meta<number | null>("lastConfirmed", null),
        teams,
        draws,
      };
    })().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  /** 進行状態の差分だけを SQLite に書く（1回の同期トランザクションで確定） */
  private persistLive(prev: Game, next: Game) {
    const sql = this.ctx.storage.sql;
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    this.ctx.storage.transactionSync(() => {
      if (prev.status !== next.status) this.setMeta("status", next.status);
      if (!same(prev.stage, next.stage)) this.setMeta("stage", next.stage);
      if (prev.closedRound !== next.closedRound) this.setMeta("closedRound", next.closedRound);
      if (prev.lastConfirmed !== next.lastConfirmed) this.setMeta("lastConfirmed", next.lastConfirmed);

      const before = new Map(prev.teams.map((t) => [t.id, t]));
      for (const t of next.teams) {
        const old = before.get(t.id);
        before.delete(t.id);
        if (old && same(old, t)) continue;
        sql.exec(
          `INSERT INTO teams (id, name, token, claimed, confirmed, hidden, joined_at) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, claimed = excluded.claimed,
             confirmed = excluded.confirmed, hidden = excluded.hidden`,
          t.id, t.name, t.token, +t.claimed, +t.confirmed, +!!t.hidden, t.joinedAt,
        );
        sql.exec("INSERT OR REPLACE INTO cards (team_id, cells) VALUES (?, ?)", t.id, JSON.stringify(t.cells));
        sql.exec("DELETE FROM fouls WHERE team_id = ?", t.id);
        for (const at of t.fouls ?? []) sql.exec("INSERT INTO fouls (team_id, at) VALUES (?, ?)", t.id, at);
        sql.exec("DELETE FROM stamps WHERE team_id = ?", t.id);
        for (const st of t.stamps ?? []) {
          sql.exec("INSERT INTO stamps (team_id, number, at, round) VALUES (?, ?, ?, ?)", t.id, st.n, st.at, st.round);
        }
      }
      for (const id of before.keys()) {
        sql.exec("DELETE FROM teams WHERE id = ?", id);
        sql.exec("DELETE FROM cards WHERE team_id = ?", id);
        sql.exec("DELETE FROM stamps WHERE team_id = ?", id);
        sql.exec("DELETE FROM fouls WHERE team_id = ?", id);
      }

      if (next.draws.length < prev.draws.length) sql.exec("DELETE FROM draws WHERE seq > ?", next.draws.length);
      next.draws.forEach((d, i) => {
        if (same(prev.draws[i], d)) return;
        sql.exec(
          "INSERT OR REPLACE INTO draws (seq, type, opened, at, cancelled, data) VALUES (?, ?, ?, ?, ?, ?)",
          d.seq, d.type, JSON.stringify(d.opened), d.at, +!!d.cancelled, JSON.stringify(d),
        );
      });
    });
  }

  /** 新しい状態を確定する。D1 への書き込みが失敗したら何も変更しない */
  private async commit(next: Game) {
    const prev = this.game as Game;
    const statements = configStatements(this.env.DB, prev, next);
    if (statements.length > 0) await this.env.DB.batch(statements);
    this.persistLive(prev, next);
    this.game = next;
  }

  /** 操作を到着順に1件ずつ実行する（D1 への await 中に別の操作が割り込まないようにする） */
  private serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /* ------------------------------ 接続 ------------------------------ */

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected websocket", { status: 426 });
    const url = new URL(request.url);
    await this.serial(() => this.ensure(url.searchParams.get("code") ?? undefined));

    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    const game = this.game;
    if (!game) {
      this.goodbye(server);
      return new Response(null, { status: 101, webSocket: client });
    }

    // role=host は Worker 側でパスコード検証済みのものだけが届く
    let attachment: Attachment = { role: "guest" };
    if (url.searchParams.get("role") === "host") {
      attachment = { role: "host" };
    } else {
      const token = url.searchParams.get("token");
      const team = token ? game.teams.find((t) => t.token === token) : undefined;
      if (team) attachment = { role: "team", teamId: team.id };
    }
    server.serializeAttachment(attachment);
    // 復帰用リンクで入ってきた事前登録チームは、この時点で「参加済み」にする
    const joining = attachment.role === "team" && !game.teams.find((t) => t.id === attachment.teamId)?.claimed;
    if (joining) {
      await this.serial(async () => {
        if (this.game) await this.commit(applyAction(this.game, attachment, { type: "rejoin" }).game);
      });
      this.broadcast();
    } else {
      // 接続（再接続）のたびに最新状態を送る
      this.sendView(server, attachment);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== "string") return;
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw) as ClientMessage;
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== "string") return;
    const { rid, ...action } = msg;

    await this.serial(async () => {
      await this.ensure();
      if (!this.game) return this.goodbye(ws);
      const actor = ws.deserializeAttachment() as Actor;
      try {
        const { game, result } = applyAction(this.game, actor, action);
        // 前の抽選の演出が参加者の画面で流れている間は、次の抽選・演出を確定させない。
        // 権限や状態の誤りは上で先に弾かれるので、ここに来るのは「待てば通る」操作だけ
        if (LOCKED_ACTIONS.has(action.type) && drawLockRemaining(this.game.draws, Date.now()) > 0) {
          throw new GameError("前の抽選の演出が終わるまで、少しお待ちください。");
        }
        await this.commit(game);
        // 参加した接続は、以後そのチームとして扱う
        if (result?.teamId) ws.serializeAttachment({ role: "team", teamId: String(result.teamId) } satisfies Attachment);
        // カードの下書き保存は、本人と司会者にだけ知らせれば足りる
        const draft = action.type === "card:save" && actor.role === "team" ? actor.teamId : null;
        this.broadcast(draft ? (a) => a.role === "host" || (a.role === "team" && a.teamId === draft) : undefined);
        // 最新の画面状態を届けてから応答を返す（応答を受けた時点で画面は更新済みになる）
        this.send(ws, { t: "ack", rid, result });
      } catch (e) {
        if (!(e instanceof GameError)) console.error(e);
        this.send(ws, { t: "error", rid, message: e instanceof GameError ? e.message : "サーバーでエラーが発生しました。" });
      }
    });
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try {
      ws.close(code, "closing");
    } catch {
      // 既に閉じている
    }
  }

  /** ゲームを完全に削除する（D1 側は Worker が削除する） */
  async destroy(): Promise<void> {
    await this.serial(async () => {
      for (const ws of this.ctx.getWebSockets()) this.goodbye(ws);
      this.game = null;
      await this.ctx.storage.deleteAll();
    });
  }

  /* ------------------------------ 送信 ------------------------------ */

  private send(ws: WebSocket, msg: ServerMessage) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // 切断済み
    }
  }

  /**
   * ゲームが無い（削除された）ことを伝えて切断する。
   * クローズコードだけに頼らず、先にメッセージでも知らせて確実に再接続を止める。
   */
  private goodbye(ws: WebSocket) {
    this.send(ws, { t: "gone" });
    try {
      ws.close(CLOSE_NOT_FOUND, "game not found");
    } catch {
      // 既に閉じている
    }
  }

  private sendView(ws: WebSocket, att: Attachment) {
    if (this.game) this.send(ws, { t: "view", view: buildView(this.game, att) });
  }

  private broadcast(only?: (att: Attachment) => boolean) {
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null;
      if (!att || (only && !only(att))) continue;
      this.sendView(ws, att);
    }
  }
}
