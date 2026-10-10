import { useState } from "react";
import { normalizeCode } from "../shared/engine";
import { Button, Logo } from "./ui";

export function TopPage() {
  const [code, setCode] = useState(() => normalizeCode(new URLSearchParams(location.search).get("code") ?? ""));
  const ready = code.length >= 4;
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-8 p-6 text-center">
      <div className="animate-rise">
        <div className="animate-float text-6xl" aria-hidden>🎯</div>
        <h1 className="mt-3"><Logo size="lg" /></h1>
        <p className="mt-4 leading-relaxed text-mute">
          二人にゆかりの数字を狙い撃ち。
          <br />
          チームで挑むウェディング・ビンゴ
        </p>
      </div>

      <form
        className="glass animate-rise w-full rounded-3xl p-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) location.href = `/play/${code}`;
        }}
      >
        <label htmlFor="code" className="block text-sm font-bold text-gold">参加コードを入力</label>
        <input
          id="code"
          className="field mt-3 text-center font-display !text-4xl font-black tracking-[0.35em] uppercase"
          value={code}
          onChange={(e) => setCode(normalizeCode(e.target.value))}
          placeholder="ABCDE"
          maxLength={8}
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
        />
        <Button type="submit" size="lg" variant="rose" className="mt-4 w-full" disabled={!ready}>参加する</Button>
        <p className="mt-3 text-xs text-mute">QRコードから開けば、コードの入力は不要です</p>
      </form>

      <a href="/admin" className="text-sm text-mute underline decoration-white/20 underline-offset-4 hover:text-cream">司会者・主催者の方はこちら</a>
    </main>
  );
}
