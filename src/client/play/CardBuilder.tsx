import { useEffect, useRef, useState } from "react";
import { cellErrors, FREE_INDEX, filledCount } from "../../shared/engine";
import type { Cell, GameView } from "../../shared/types";
import { BingoCard } from "../game";
import { attempt, Button, confirmDialog, cx } from "../ui";
import type { Act } from "../useGame";
import { HintButton } from "./Hints";

const SAVE_DELAY_MS = 700;

const nextEmpty = (cells: Cell[], from: number): number | null => {
  for (let k = 1; k <= cells.length; k++) {
    const i = (from + k) % cells.length;
    if (i !== FREE_INDEX && cells[i] == null) return i;
  }
  return null;
};

/**
 * カード作成。数字パレットから選ぶ方式なので、重複・範囲外はそもそも入力できない。
 * （検証はサーバー側でも必ず行う）
 */
export function CardBuilder({ view, act }: { view: GameView; act: Act }) {
  const { min, max } = view.settings;
  const [cells, setCells] = useState<Cell[]>(() => view.me!.cells);
  const [selected, setSelected] = useState<number | null>(() => nextEmpty(view.me!.cells, -1));
  const [busy, setBusy] = useState(false);
  const dirty = useRef(false);

  // 司会者が数字の範囲を変えたときは、サーバー側で整理されたカードに合わせ直す
  useEffect(() => {
    setCells(view.me!.cells);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [max]);

  // 入力のたびに下書きを保存する（再読み込みしても続きから作れる）
  useEffect(() => {
    if (!dirty.current) return;
    const timer = setTimeout(() => {
      dirty.current = false;
      void act("card:save", { cells }).catch(() => undefined);
    }, SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [cells, act]);

  const update = (next: Cell[]) => {
    dirty.current = true;
    setCells(next);
  };

  const used = new Map<number, number>();
  cells.forEach((c, i) => c != null && used.set(c, i));
  const filled = filledCount(cells);
  const errors = cellErrors(cells, min, max);
  const complete = filled === 24 && errors.every((e) => e == null);

  const put = (n: number) => {
    const target = selected ?? nextEmpty(cells, -1);
    if (target == null) return;
    const next = [...cells];
    const from = used.get(n);
    // 別のマスで使っている数字を選んだら、2つのマスを入れ替える
    if (from != null && from !== target) next[from] = cells[target];
    next[target] = n;
    update(next);
    setSelected(nextEmpty(next, target) ?? target);
  };

  const clearSelected = () => {
    if (selected == null || cells[selected] == null) return;
    update(cells.map((c, i) => (i === selected ? null : c)));
  };

  const fillRandom = () => {
    const pool: number[] = [];
    for (let n = min; n <= max; n++) if (!used.has(n)) pool.push(n);
    const next = cells.map((c, i) => {
      if (i === FREE_INDEX || c != null) return c;
      return pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
    });
    update(next);
    setSelected(null);
  };

  const clearAll = async () => {
    if (filled === 0) return;
    if (!(await confirmDialog({ title: "カードを空にしますか？", body: "入力した数字がすべて消えます。", ok: "空にする", danger: true }))) return;
    update(cells.map(() => null));
    setSelected(0);
  };

  const confirm = async () => {
    const ok = await confirmDialog({
      title: "このカードで確定しますか？",
      body: "ゲームが始まるまでは、あとから編集に戻れます。",
      ok: "確定する",
    });
    if (!ok) return;
    setBusy(true);
    await attempt(act("card:confirm", { cells }));
    setBusy(false);
  };

  const numbers = Array.from({ length: max - min + 1 }, (_, i) => min + i);
  return (
    <div className="pb-28">
      <div className="sticky top-12 z-10 -mx-4 bg-paper/90 px-4 pt-3 pb-3 backdrop-blur-md">
        {view.hints.length > 0 ? (
          // ヒントがあるときは、案内とヒントのボタンを1行に並べる（カードを押し下げない）
          <div className="mx-auto mb-2 flex max-w-sm items-center justify-between gap-2">
            <p className="min-w-0 text-sm text-mute"><span className="font-bold text-navy">二人にゆかりの数字</span>を狙おう！</p>
            <HintButton hints={view.hints} compact />
          </div>
        ) : (
          <p className="mb-2 text-center text-sm text-mute">
            <span className="font-bold text-navy">二人にゆかりのありそうな数字</span>を狙って並べよう！
          </p>
        )}
        <BingoCard cells={cells} selected={selected} errors={errors} onCell={setSelected} className="mx-auto w-full max-w-[min(17.5rem,42dvh)]" />
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 text-sm">
        <p className="text-mute">
          {selected != null
            ? <>選択中のマスに入れる数字をタップ{cells[selected] != null && <span className="text-navy">（いま {cells[selected]}）</span>}</>
            : "変更したいマスをタップ"}
        </p>
        <Button size="sm" variant="ghost" className="shrink-0 whitespace-nowrap" onClick={clearSelected} disabled={selected == null || cells[selected] == null}>このマスを消す</Button>
      </div>

      <div className="mt-2 grid grid-cols-8 gap-1.5" role="group" aria-label={`数字を選ぶ（${min}〜${max}）`}>
        {numbers.map((n) => {
          const at = used.get(n);
          const here = at != null && at === selected;
          return (
            <button
              key={n}
              type="button"
              onClick={() => put(n)}
              aria-label={`${n}${at != null ? "（使用中）" : ""}`}
              className={cx(
                "h-11 rounded-xl text-base font-black tabular-nums transition active:scale-90",
                here ? "bg-sun text-navy ring-2 ring-sun-deep"
                  : at != null ? "bg-coral/20 text-coral-ink/80 line-through decoration-coral-ink/50"
                  : "bg-navy/8 text-navy hover:bg-navy/15",
              )}
            >
              {n}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-center text-xs text-mute">取り消し線の数字は使用中です。タップすると、選択中のマスと入れ替わります。</p>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-navy/15 bg-paper/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-md">
        <div className="mx-auto flex max-w-md items-center gap-2">
          <Button variant="soft" className="shrink-0 whitespace-nowrap max-[360px]:px-3" onClick={fillRandom} disabled={filled === 24}>🎲 おまかせ</Button>
          <Button variant="ghost" onClick={clearAll} disabled={filled === 0} aria-label="カードを空にする">🗑</Button>
          <Button variant="rose" className="flex-1 whitespace-nowrap max-[360px]:px-2" onClick={confirm} disabled={!complete || busy}>
            {complete ? <><span className="max-[360px]:hidden">カードを</span>確定する</> : `あと ${24 - filled} マス`}
          </Button>
        </div>
      </div>
    </div>
  );
}
