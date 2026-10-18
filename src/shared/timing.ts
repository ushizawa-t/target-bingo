/**
 * 発表演出の長さと、次の抽選までの待ち時間。
 * 参加者・スクリーンの演出（ブラウザ）と、連続抽選を止める判定（サーバー・司会者画面）で同じ値を使う。
 */
import type { DrawEvent, RuleType } from "./types";

/** 通常抽選: ドラムロール → 数字の発表 → カードへ反映 */
export const ROLL_MS = 2500;
export const SHOW_MS = 2300;
/** 特殊ルールの一斉オープン */
export const OPEN_MS = 1900;
/** 通信の遅れのぶん、演出の長さに上乗せする余裕 */
export const LOCK_MARGIN_MS = 400;

/** この種類の抽選で、参加者の画面に演出が出ている時間 */
export const revealDuration = (type: RuleType) => (type === "normal" ? ROLL_MS + SHOW_MS : OPEN_MS);

/** 次の抽選・演出を始められるようになるまでの待ち時間 */
export const lockDuration = (type: RuleType) => revealDuration(type) + LOCK_MARGIN_MS;

/** おてつき（出ていない数字を押した）あと、スタンプを押せない時間 */
export const FOUL_LOCK_MS = 3000;

/** 前の演出が終わるまで受け付けない操作（「取り消す」と「次の数字を発表」は含めない） */
export const LOCKED_ACTIONS = new Set(["draw", "stage:start", "stage:commit"]);

/**
 * 直前の抽選の演出が終わるまでの残り時間(ms)。0 なら次の抽選を始めてよい。
 * 演出中に次の抽選を確定すると、参加者の画面では2つ目の演出が飛ばされてしまう。
 * 取り消した抽選でも画面では演出が流れているので、取消済みかどうかは見ない。
 */
export function drawLockRemaining(draws: Pick<DrawEvent, "type" | "at">[], now: number): number {
  const last = draws.at(-1);
  return last ? Math.max(0, last.at + lockDuration(last.type) - now) : 0;
}
