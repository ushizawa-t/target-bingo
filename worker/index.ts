import { createGame, normalizeCode } from "../src/shared/engine";
import { CLOSE_NOT_FOUND, CLOSE_UNAUTHORIZED } from "../src/shared/types";
import { deleteGame, gameExists, insertGame, listGames } from "./db";
import type { GameRoom } from "./game";

export { GameRoom } from "./game";

export interface Env {
  DB: D1Database;
  GAME: DurableObjectNamespace<GameRoom>;
  ADMIN_KEY?: string;
}

const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

/** 司会者パスコードの照合（ADMIN_KEY 未設定ならパスコードなし） */
const isAdmin = (env: Env, key: string | null) => !env.ADMIN_KEY || key === env.ADMIN_KEY;

const room = (env: Env, code: string) => env.GAME.get(env.GAME.idFromName(code));

/** WebSocket を受けてすぐ閉じる。理由をクローズコードでブラウザに伝えるために使う */
function refuse(code: number, reason: string): Response {
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.close(code, reason);
  return new Response(null, { status: 101, webSocket: client });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/ws") {
      if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected websocket", { status: 426 });
      const code = normalizeCode(url.searchParams.get("code") ?? "");
      const host = url.searchParams.get("role") === "host";
      if (host && !isAdmin(env, url.searchParams.get("key"))) return refuse(CLOSE_UNAUTHORIZED, "unauthorized");
      // 存在しないコードのために Durable Object を作らない
      if (!code || !(await gameExists(env.DB, code))) return refuse(CLOSE_NOT_FOUND, "game not found");

      // パスコードは Durable Object に渡さず、検証済みの役割だけを伝える
      const forward = new URL(url.origin + "/ws");
      forward.searchParams.set("code", code);
      if (host) forward.searchParams.set("role", "host");
      const token = url.searchParams.get("token");
      if (!host && token) forward.searchParams.set("token", token.slice(0, 64));
      return room(env, code).fetch(new Request(forward, request));
    }

    if (url.pathname.startsWith("/api/")) {
      if (!isAdmin(env, request.headers.get("x-admin-key"))) return json({ error: "パスコードが違います。" }, 401);
      return handleApi(request, env, url);
    }

    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;

/** 管理API（すべて司会者パスコードが必要）。ゲーム中の操作は WebSocket 経由で行う */
async function handleApi(request: Request, env: Env, url: URL): Promise<Response> {
  const { method } = request;
  const path = url.pathname;

  if (path === "/api/auth" && method === "GET") return json({ ok: true, passcode: !!env.ADMIN_KEY });

  if (path === "/api/games" && method === "GET") return json({ games: await listGames(env.DB) });

  if (path === "/api/games" && method === "POST") {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    for (let i = 0; i < 5; i++) {
      const game = createGame(body ?? {});
      if (await insertGame(env.DB, game)) return json({ code: game.code });
    }
    return json({ error: "ゲームを作成できませんでした。もう一度お試しください。" }, 500);
  }

  const m = path.match(/^\/api\/games\/([A-Za-z0-9]+)$/);
  if (m && method === "DELETE") {
    const code = normalizeCode(m[1]);
    // 先に D1 から消し、再接続してきた端末が「見つからない」になるようにしてから進行状態を破棄する
    await deleteGame(env.DB, code);
    await room(env, code).destroy();
    return json({ ok: true });
  }

  return json({ error: "not found" }, 404);
}
