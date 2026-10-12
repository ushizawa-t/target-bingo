import { useState } from "react";
import { Button, cx, Modal } from "../ui";

/**
 * 新郎新婦クイズの問題文を、カード作成のヒントとして見せるボタン。
 * 届くのは司会者が公開にしたクイズの問題文だけで、正解は発表まで端末に来ない。
 */
export function HintButton({ hints, compact }: { hints: string[]; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(false);
  if (hints.length === 0) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          setSeen(true);
        }}
        className={cx(
          "inline-flex shrink-0 items-center gap-1.5 rounded-full bg-sun font-bold whitespace-nowrap text-navy shadow-[0_2px_0_var(--color-sun-deep)] transition active:scale-95",
          compact ? "px-3 py-1.5 text-sm" : "px-5 py-2.5",
          // まだ開いていない間は、気づいてもらえるように光らせる
          !seen && "animate-glow",
        )}
      >
        <span aria-hidden>💡</span>
        {compact ? "ヒント" : "クイズのヒントを見る"}
        <span className="rounded-full bg-navy/12 px-2 text-xs">{hints.length}問</span>
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="💡 新郎新婦クイズのヒント"
        footer={<Button onClick={() => setOpen(false)}>カードに戻る</Button>}
      >
        <p className="text-sm leading-relaxed text-mute">
          ゲーム中に出題されるクイズです。<span className="font-bold text-navy">答えになりそうな数字</span>をカードに入れておくと、正解発表でそのマスが開きます。
        </p>
        <ol className="mt-3 space-y-2">
          {hints.map((question, i) => (
            <li key={i} className="flex gap-3 rounded-2xl bg-navy/5 p-3">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-coral text-sm font-black text-white">{i + 1}</span>
              <p className="min-w-0 leading-snug font-bold">{question}</p>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-xs text-mute">正解はゲーム中に発表されます。お楽しみに！</p>
      </Modal>
    </>
  );
}
