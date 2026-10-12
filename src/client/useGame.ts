import { useCallback, useEffect, useRef, useState } from "react";
import { CLOSE_NOT_FOUND, CLOSE_UNAUTHORIZED, type DrawEvent, type GameView, type ServerMessage } from "../shared/types";
import { getAnim } from "./prefs";

const PING_INTERVAL_MS = 20_000;
const ACTION_TIMEOUT_MS = 8_000;
/** 通常抽選: ドラムロール → 数字の発表 → カードへ反映 */
export const ROLL_MS = 1900;
export const SHOW_MS = 2100;
/** 特殊ルールの一斉オープン */
export const OPEN_MS = 1900;

export type Credential = { role: "host"; key: string } | { role: "team"; token: string } | { role: "guest" };

/** 発表演出の進行状況。roll=抽選中 / show=数字を発表 / open=一斉オープン */
export interface Reveal {
  event: DrawEvent;
  phase: "roll" | "show" | "open";
}

type Pending = { resolve: (r: Record<string, unknown>) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

/**
 * ゲームの WebSocket に接続し、サーバーから届いた最新の画面状態を返す。
 * 切断されたら自動で再接続し、接続のたびにサーバーが現在の状態を送ってくる。
 *
 * 新しい抽選が届いたときは「数字発表 → アニメーション → カード反映」の順に見せるため、
 * 演出が終わるまで view（画面に反映する状態）を1つ前のまま保つ。
 * immediate を指定した画面（司会者）は演出を待たず、常に最新を表示する。
 */
export function useGame(code: string, cred: Credential, options: { immediate?: boolean } = {}) {
  const [view, setView] = useState<GameView | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [connected, setConnected] = useState(false);
  const [fatal, setFatal] = useState<"not_found" | "unauthorized" | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const pending = useRef(new Map<string, Pending>());
  const shown = useRef<GameView | null>(null);
  const latest = useRef<GameView | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const animating = useRef(false);
  const immediate = options.immediate ?? false;

  const query = new URLSearchParams({
    code,
    ...(cred.role === "host" ? { role: "host", key: cred.key } : cred.role === "team" ? { token: cred.token } : {}),
  }).toString();

  useEffect(() => {
    let disposed = false;
    let retry = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let pingTimer: ReturnType<typeof setInterval> | undefined;

    const apply = (v: GameView) => {
      shown.current = v;
      setView(v);
    };
    const finishReveal = () => {
      animating.current = false;
      setReveal(null);
      if (latest.current) apply(latest.current);
    };
    const after = (ms: number, fn: () => void) => timers.current.push(setTimeout(fn, ms));

    const receive = (v: GameView) => {
      latest.current = v;
      if (animating.current) return; // 演出が終わったら最新をまとめて反映する
      const prev = shown.current;
      const event = v.draws.at(-1);
      const isNewDraw = prev != null && event != null && !event.cancelled && v.draws.length === prev.draws.length + 1;
      if (!isNewDraw || immediate || !getAnim()) return apply(v);

      animating.current = true;
      if (event.type === "normal") {
        setReveal({ event, phase: "roll" });
        after(ROLL_MS, () => setReveal({ event, phase: "show" }));
        after(ROLL_MS + SHOW_MS, finishReveal);
      } else {
        setReveal({ event, phase: "open" });
        after(OPEN_MS, finishReveal);
      }
    };

    const connect = () => {
      if (disposed) return;
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const ws = new WebSocket(`${proto}://${location.host}/ws?${query}`);
      wsRef.current = ws;
      const stop = (reason: "not_found" | "unauthorized") => {
        disposed = true;
        setFatal(reason);
        ws.close();
      };

      ws.onopen = () => {
        retry = 0;
        setConnected(true);
        pingTimer = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send("ping"), PING_INTERVAL_MS);
      };
      ws.onmessage = (e) => {
        if (e.data === "pong") return;
        const msg = JSON.parse(e.data as string) as ServerMessage;
        if (msg.t === "view") return receive(msg.view);
        if (msg.t === "gone") return stop("not_found");
        const p = msg.rid ? pending.current.get(msg.rid) : undefined;
        if (!p || !msg.rid) return;
        pending.current.delete(msg.rid);
        clearTimeout(p.timer);
        if (msg.t === "ack") p.resolve(msg.result ?? {});
        else p.reject(new Error(msg.message));
      };
      ws.onclose = (e) => {
        clearInterval(pingTimer);
        if (wsRef.current === ws) wsRef.current = null;
        setConnected(false);
        if (e.code === CLOSE_NOT_FOUND) return stop("not_found");
        if (e.code === CLOSE_UNAUTHORIZED) return stop("unauthorized");
        if (disposed) return;
        retryTimer = setTimeout(connect, Math.min(500 * 2 ** retry++, 5000));
      };
    };

    // スマホがスリープから戻ったときなどはすぐ再接続する
    const reconnectNow = () => {
      if (disposed || document.visibilityState !== "visible" || wsRef.current) return;
      clearTimeout(retryTimer);
      retry = 0;
      connect();
    };

    connect();
    document.addEventListener("visibilitychange", reconnectNow);
    window.addEventListener("online", reconnectNow);
    const pendingMap = pending.current;
    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      clearInterval(pingTimer);
      timers.current.forEach(clearTimeout);
      timers.current = [];
      animating.current = false;
      pendingMap.forEach((p) => clearTimeout(p.timer));
      pendingMap.clear();
      document.removeEventListener("visibilitychange", reconnectNow);
      window.removeEventListener("online", reconnectNow);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [query, immediate]);

  /** 操作をサーバーへ送り、確定(ack)を待つ。拒否されたら理由つきで reject する */
  const act = useCallback((type: string, payload: Record<string, unknown> = {}) => {
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const ws = wsRef.current;
      if (ws?.readyState !== WebSocket.OPEN) return reject(new Error("接続中です。少し待ってからもう一度お試しください。"));
      const rid = Math.random().toString(36).slice(2);
      const timer = setTimeout(() => {
        pending.current.delete(rid);
        reject(new Error("サーバーから応答がありません。通信状況をご確認ください。"));
      }, ACTION_TIMEOUT_MS);
      pending.current.set(rid, { resolve, reject, timer });
      // rid と type は最後に置き、操作の中身に同名の項目があっても上書きされないようにする
      ws.send(JSON.stringify({ ...payload, rid, type }));
    });
  }, []);

  return { view, reveal, connected, fatal, act };
}

export type Act = ReturnType<typeof useGame>["act"];
