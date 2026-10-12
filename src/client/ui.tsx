import { useEffect, useState, useSyncExternalStore, type ButtonHTMLAttributes, type ReactNode } from "react";
import { createPortal } from "react-dom";
import QRCode from "qrcode";
import type { Status } from "../shared/types";
import { unlockAudio } from "./sound";
import { usePrefs, type Scope } from "./prefs";

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

/* ------------------------------ ボタン・パネル ------------------------------ */

type Variant = "primary" | "rose" | "ghost" | "danger" | "soft";
const VARIANTS: Record<Variant, string> = {
  // 見本どおり: イエローとブルーの塗りにはネイビーの文字、コーラルの塗りには白い文字
  primary: "bg-sun text-navy shadow-[0_3px_0_var(--color-sun-deep)] hover:brightness-105",
  rose: "bg-coral text-white shadow-[0_3px_0_var(--color-coral-deep)] hover:brightness-105",
  soft: "bg-sky/45 text-navy shadow-[0_2px_0_rgb(94_159_182/0.55)] hover:bg-sky/60",
  ghost: "text-mute hover:text-navy hover:bg-navy/8",
  danger: "bg-danger/10 text-danger border border-danger/40 hover:bg-danger/20",
};
const SIZES = {
  sm: "px-3 py-1.5 text-sm rounded-xl gap-1.5",
  md: "px-4 py-2.5 text-base rounded-2xl gap-2",
  lg: "px-6 py-4 text-lg rounded-2xl gap-2.5",
};

export function Button({
  variant = "primary", size = "md", className, ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: keyof typeof SIZES }) {
  return (
    <button
      type="button"
      {...props}
      className={cx(
        "inline-flex items-center justify-center font-bold transition active:scale-[0.97] disabled:opacity-40 disabled:active:scale-100 disabled:hover:brightness-100",
        VARIANTS[variant], SIZES[size], className,
      )}
    />
  );
}

export function Panel({ title, action, className, children }: { title?: ReactNode; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cx("card rounded-3xl p-4 sm:p-5", className)}>
      {(title || action) && (
        <header className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-sm font-bold tracking-wider text-navy">{title}</h2>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

type Tone = "gold" | "rose" | "mint" | "mute";
const TONES: Record<Tone, string> = {
  gold: "bg-sun/55 text-navy border-sun-deep/70",
  rose: "bg-coral/18 text-coral-ink border-coral/55",
  mint: "bg-sky/40 text-navy border-sky-deep/60",
  mute: "bg-navy/6 text-mute border-navy/15",
};
export function Badge({ tone = "mute", className, children }: { tone?: Tone; className?: string; children: ReactNode }) {
  return (
    <span className={cx("inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-bold", TONES[tone], className)}>
      {children}
    </span>
  );
}

const STATUS: Record<Status, { label: string; tone: Tone }> = {
  lobby: { label: "参加受付中", tone: "mint" },
  playing: { label: "ゲーム進行中", tone: "rose" },
  paused: { label: "一時停止中", tone: "mute" },
  won: { label: "ビンゴ達成！", tone: "gold" },
  finished: { label: "終了", tone: "mute" },
};
export const StatusBadge = ({ status }: { status: Status }) => <Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge>;

/* ------------------------------ 入力部品 ------------------------------ */

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: ReactNode }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-4 rounded-2xl px-1 py-2 text-left"
    >
      <span>
        <span className="block font-bold">{label}</span>
        {hint && <span className="block text-xs text-mute">{hint}</span>}
      </span>
      <span className={cx("relative h-7 w-12 shrink-0 rounded-full transition", checked ? "bg-coral" : "bg-navy/20")}>
        <span className={cx("absolute top-1 size-5 rounded-full bg-white shadow transition-all", checked ? "left-6" : "left-1")} />
        <span className="sr-only">{checked ? "オン" : "オフ"}</span>
      </span>
    </button>
  );
}

export function Segmented<T extends string | number>({ options, value, onChange, disabled }: {
  options: { value: T; label: ReactNode }[]; value: T; onChange: (v: T) => void; disabled?: boolean;
}) {
  return (
    <div className={cx("inline-flex rounded-2xl bg-navy/8 p-1", disabled && "opacity-50")} role="radiogroup">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          disabled={disabled}
          onClick={() => onChange(o.value)}
          className={cx("rounded-xl px-3.5 py-1.5 text-sm font-bold transition", o.value === value ? "bg-navy text-paper shadow" : "text-mute hover:text-navy")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Stepper({ value, min, max, onChange, disabled, unit }: {
  value: number; min: number; max: number; onChange: (v: number) => void; disabled?: boolean; unit?: string;
}) {
  const btn = "size-9 rounded-xl bg-navy/8 text-lg font-black hover:bg-navy/15 disabled:opacity-30";
  return (
    <div className="inline-flex items-center gap-2">
      <button type="button" className={btn} disabled={disabled || value <= min} onClick={() => onChange(value - 1)} aria-label="減らす">−</button>
      <span className="min-w-14 text-center text-lg font-black tabular-nums">{value}<span className="ml-0.5 text-xs font-bold text-mute">{unit}</span></span>
      <button type="button" className={btn} disabled={disabled || value >= max} onClick={() => onChange(value + 1)} aria-label="増やす">＋</button>
    </div>
  );
}

export function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-bold tracking-wide text-mute">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-mute">{hint}</span>}
    </label>
  );
}

/* ------------------------------ モーダル・確認・トースト ------------------------------ */

export function Modal({ open, onClose, title, children, footer, wide }: {
  open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  // ぼかし効果などを持つ親の中に置くと、画面全体ではなく親の範囲に閉じ込められてしまう。
  // どこから開いても画面全体を覆えるよう、body の直下に描く
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4" role="dialog" aria-modal="true">
      <div className="animate-fade absolute inset-0 bg-navy/45 backdrop-blur-sm" onClick={onClose} />
      <div className={cx(
        "animate-sheet relative flex max-h-[90dvh] w-full flex-col rounded-t-3xl border border-navy/15 bg-paper shadow-[0_20px_60px_rgb(38_52_76/0.35)] sm:rounded-3xl",
        wide ? "sm:max-w-2xl" : "sm:max-w-md",
      )}>
        <header className="flex items-center justify-between gap-3 px-5 pt-5 pb-3">
          <h2 className="text-lg font-black">{title}</h2>
          <button type="button" onClick={onClose} className="grid size-9 place-items-center rounded-full bg-navy/8 text-mute hover:text-navy" aria-label="閉じる">✕</button>
        </header>
        <div className="overflow-y-auto px-5 pb-4">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-navy/15 px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

type Confirm = { title: string; body?: ReactNode; ok?: string; danger?: boolean; resolve: (ok: boolean) => void };
type Toast = { id: number; text: string; tone: "error" | "info" };
const overlay = { confirm: null as Confirm | null, toasts: [] as Toast[] };
const overlayListeners = new Set<() => void>();
let overlaySnapshot = { ...overlay };
const emit = () => {
  overlaySnapshot = { ...overlay };
  overlayListeners.forEach((fn) => fn());
};

/** 確認ダイアログを出し、OK なら true を返す */
export function confirmDialog(options: Omit<Confirm, "resolve">): Promise<boolean> {
  return new Promise((resolve) => {
    overlay.confirm = { ...options, resolve };
    emit();
  });
}

export function toast(text: string, tone: Toast["tone"] = "info") {
  const id = Date.now() + Math.random();
  overlay.toasts = [...overlay.toasts.slice(-2), { id, text, tone }];
  emit();
  setTimeout(() => {
    overlay.toasts = overlay.toasts.filter((t) => t.id !== id);
    emit();
  }, 3600);
}

/** 操作を実行し、失敗したら理由をトーストで知らせる */
export async function attempt<T>(task: Promise<T>): Promise<T | undefined> {
  try {
    return await task;
  } catch (e) {
    toast(e instanceof Error ? e.message : "エラーが発生しました。", "error");
    return undefined;
  }
}

/** アプリ全体で1つだけ置く、確認ダイアログとトーストの表示先 */
export function Overlays() {
  const state = useSyncExternalStore(
    (fn) => {
      overlayListeners.add(fn);
      return () => void overlayListeners.delete(fn);
    },
    () => overlaySnapshot,
  );
  const answer = (ok: boolean) => {
    state.confirm?.resolve(ok);
    overlay.confirm = null;
    emit();
  };
  const c = state.confirm;
  return (
    <>
      <Modal
        open={!!c}
        onClose={() => answer(false)}
        title={c?.title}
        footer={
          <>
            <Button variant="soft" onClick={() => answer(false)}>やめる</Button>
            <Button variant={c?.danger ? "danger" : "primary"} onClick={() => answer(true)}>{c?.ok ?? "OK"}</Button>
          </>
        }
      >
        <div className="text-sm leading-relaxed text-mute">{c?.body}</div>
      </Modal>
      <div className="pointer-events-none fixed inset-x-0 top-3 z-[60] flex flex-col items-center gap-2 px-4" aria-live="polite">
        {state.toasts.map((t) => (
          <div key={t.id} className={cx(
            "animate-rise max-w-md rounded-2xl border px-4 py-2.5 text-sm font-bold shadow-xl",
            t.tone === "error" ? "border-danger bg-danger text-white" : "border-navy bg-navy text-paper",
          )}>
            {t.tone === "error" ? "⚠️ " : "✨ "}{t.text}
          </div>
        ))}
      </div>
    </>
  );
}

/* ------------------------------ その他の小物 ------------------------------ */

export function Logo({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const cls = { sm: "text-xl", md: "text-4xl", lg: "text-5xl min-[380px]:text-6xl sm:text-7xl" }[size];
  return (
    <span className={cx("shrink-0 font-display font-black whitespace-nowrap italic tracking-tight", cls)}>
      <span className="text-pop">Target</span> <span className="text-coral">Bingo</span>
    </span>
  );
}

export function ConnectionDot({ connected }: { connected: boolean }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap text-mute" role="status">
      <span className={cx("size-2 rounded-full", connected ? "bg-sky-deep" : "animate-pulse bg-danger")} />
      <span className={cx(connected && "max-[400px]:sr-only")}>{connected ? "接続中" : "再接続中…"}</span>
    </span>
  );
}

/** 効果音・アニメーションの ON/OFF */
export function PrefButtons({ scope }: { scope: Scope }) {
  const { sound, anim, setSound, setAnim } = usePrefs(scope);
  const btn = "grid h-9 min-w-9 place-items-center rounded-full bg-navy/8 px-2 text-sm hover:bg-navy/15";
  return (
    <span className="inline-flex gap-1.5">
      <button
        type="button"
        className={btn}
        aria-pressed={sound}
        title={sound ? "効果音: ON" : "効果音: OFF"}
        onClick={() => {
          unlockAudio();
          setSound(!sound);
        }}
      >
        <span aria-hidden>{sound ? "🔊" : "🔇"}</span>
        <span className="sr-only">効果音 {sound ? "オン" : "オフ"}</span>
      </button>
      <button type="button" className={cx(btn, !anim && "opacity-50")} aria-pressed={anim} title={anim ? "アニメーション: ON" : "アニメーション: OFF"} onClick={() => setAnim(!anim)}>
        <span aria-hidden>✨</span>
        <span className="ml-1 text-[10px] font-bold">{anim ? "ON" : "OFF"}</span>
        <span className="sr-only">アニメーション {anim ? "オン" : "オフ"}</span>
      </button>
    </span>
  );
}

export function QR({ text, className }: { text: string; className?: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(text, { width: 640, margin: 1, color: { dark: "#26344c", light: "#ffffff" } })
      .then((url) => alive && setSrc(url))
      .catch(() => alive && setSrc(""));
    return () => {
      alive = false;
    };
  }, [text]);
  return (
    <div className={cx("aspect-square overflow-hidden rounded-3xl border-2 border-navy/10 bg-white p-2 shadow-[0_4px_0_rgb(38_52_76/0.1)]", className)}>
      {src && <img src={src} alt="参加用QRコード" className="size-full" />}
    </div>
  );
}

/** 画面全体の案内（読み込み中・見つからない など） */
export function FullMessage({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center p-6 text-center">
      <div className="animate-rise max-w-sm">
        <div className="animate-float text-6xl">{icon}</div>
        <h1 className="mt-4 text-xl font-black">{title}</h1>
        <div className="mt-2 text-sm leading-relaxed text-mute">{children}</div>
      </div>
    </main>
  );
}

export const joinUrl = (code: string) => `${location.origin}/play/${code}`;
