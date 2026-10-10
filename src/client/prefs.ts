import { useSyncExternalStore } from "react";

/** ブラウザに覚えておく小さな設定と鍵（localStorage が使えない環境でも動くようにする） */
const mem = new Map<string, string>();
const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return mem.get(key) ?? null;
  }
};
const write = (key: string, value: string | null) => {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    if (value == null) mem.delete(key);
    else mem.set(key, value);
  }
  listeners.forEach((fn) => fn());
};
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

export const adminKey = {
  get: () => read("tb:admin-key") ?? "",
  set: (key: string | null) => write("tb:admin-key", key),
};

export const teamToken = {
  get: (code: string) => read(`tb:team:${code}`),
  set: (code: string, token: string | null) => write(`tb:team:${code}`, token),
};

export type Scope = "play" | "screen" | "admin";

const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** 効果音の既定値は、会場スクリーンだけ ON（参加者全員のスマホが一斉に鳴らないように） */
export const getSound = (scope: Scope) => (read(`tb:sound:${scope}`) ?? (scope === "screen" ? "1" : "0")) === "1";
export const getAnim = () => (read("tb:anim") ?? (reducedMotion() ? "0" : "1")) === "1";

export function usePrefs(scope: Scope) {
  const sound = useSyncExternalStore(subscribe, () => getSound(scope));
  const anim = useSyncExternalStore(subscribe, getAnim);
  return {
    sound,
    anim,
    setSound: (on: boolean) => write(`tb:sound:${scope}`, on ? "1" : "0"),
    setAnim: (on: boolean) => write("tb:anim", on ? "1" : "0"),
  };
}
