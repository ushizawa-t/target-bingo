import { useRef, useState } from "react";
import { RANGE_OPTIONS, RULE_ICONS, RULE_LABELS, SPECIAL_RULES } from "../../shared/engine";
import type { GameView, Memory, SpecialRule } from "../../shared/types";
import { Ball } from "../game";
import { attempt, Badge, Button, confirmDialog, cx, Field, Modal, Panel, Segmented, Stepper, toast, Toggle } from "../ui";
import type { Act } from "../useGame";
import { api } from "./AdminApp";

const RULE_HINTS: Record<SpecialRule, string> = {
  love: "二人にゆかりの数字を、まとめて発表",
  destiny: "新郎新婦が選んだ数字を一斉オープン",
  anniversary: "記念日の「月」と「日」を発表",
  neighbors: "基準の数字と、その前後を同時オープン",
  quiz: "クイズの正解が、そのまま当選数字に",
  lastSpurt: "終盤に、記念日数字と前後賞を大放出",
};
export { RULE_HINTS };

/* ================================ 設定 ================================ */

export function SettingsTab({ view, act }: { view: GameView; act: Act }) {
  const s = view.settings;
  const lobby = view.status === "lobby";
  const save = (patch: Record<string, unknown>) => attempt(act("settings", patch));
  const [text, setText] = useState({ title: view.title, groomName: view.groomName, brideName: view.brideName });
  const bind = (key: keyof typeof text) => ({
    className: "field",
    value: text[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setText({ ...text, [key]: e.target.value }),
    onBlur: () => {
      const value = text[key].trim();
      // 空欄では保存しない。入力欄を現在の値に戻して、表示と実際のずれをなくす
      if (!value) setText({ ...text, [key]: view[key] });
      else if (value !== view[key]) void save({ [key]: value });
    },
  });

  const changeRange = async (max: number) => {
    if (max < s.max && view.teams.some((t) => t.filled > 0)) {
      const ok = await confirmDialog({
        title: `数字の範囲を 1〜${max} に狭めますか？`,
        body: "範囲外になった数字はカードから消え、そのチームは確定をやり直すことになります。",
        ok: "変更する",
      });
      if (!ok) return;
    }
    void save({ max });
  };

  const reset = async () => {
    const ok = await confirmDialog({
      title: "抽選をすべてリセットしますか？",
      body: "抽選履歴が消え、参加受付の状態に戻ります。チームとカードはそのまま残ります（リハーサル後のやり直し用）。",
      ok: "リセットする",
      danger: true,
    });
    if (ok && (await attempt(act("reset")))) toast("参加受付の状態に戻しました");
  };

  const remove = async () => {
    const ok = await confirmDialog({
      title: "このゲームを完全に削除しますか？",
      body: "チーム・カード・抽選履歴・登録した数字とエピソードがすべて消え、元に戻せません。イベント終了後の後片付けに使います。",
      ok: "完全に削除する",
      danger: true,
    });
    if (ok && (await attempt(api(`/api/games/${view.code}`, { method: "DELETE" })))) location.href = "/admin";
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <Panel title="基本情報">
        <div className="space-y-3">
          <Field label="タイトル"><input {...bind("title")} maxLength={40} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="新郎のお名前"><input {...bind("groomName")} maxLength={16} /></Field>
            <Field label="新婦のお名前"><input {...bind("brideName")} maxLength={16} /></Field>
          </div>
        </div>
      </Panel>

      <Panel title="ゲームのルール" action={!lobby && <Badge>開始後は変更できません</Badge>}>
        <div className="space-y-4">
          <Row label="数字の範囲" hint="狭いほど早く決着します">
            <Segmented value={s.max} onChange={changeRange} disabled={!lobby} options={RANGE_OPTIONS.map((m) => ({ value: m as number, label: `1〜${m}` }))} />
          </Row>
          <Row label="勝利に必要なライン数" hint="目安: 3ラインで15〜20分">
            <Stepper value={s.winLines} min={1} max={12} unit="ライン" disabled={!lobby} onChange={(winLines) => save({ winLines })} />
          </Row>
          <Row
            label="マスの開け方"
            hint={s.markMode === "stamp"
              ? "出た数字を参加者が自分で探してスタンプ。押したマスだけでビンゴを判定します（押し忘れは自動で埋まりません）"
              : "抽選と同時に、全カードの当たりのマスが自動で開きます"}
          >
            <Segmented value={s.markMode} onChange={(markMode) => save({ markMode })} disabled={!lobby} options={[{ value: "stamp", label: "自分でスタンプ" }, { value: "auto", label: "自動で開く" }]} />
          </Row>
          <Row label="チームの登録方法" hint={s.teamMode === "open" ? "参加者が自分でチーム名を入力" : "主催者が登録したチームから選んで参加"}>
            <Segmented value={s.teamMode} onChange={(teamMode) => save({ teamMode })} options={[{ value: "open", label: "自由参加" }, { value: "preset", label: "事前登録" }]} />
          </Row>
          <p className="text-xs text-mute">カードは 5×5・中央FREE、同じ数字は1枚の中で1回だけ使えます。</p>
        </div>
      </Panel>

      <Panel title="特殊ルール">
        <div className="divide-y divide-navy/10">
          {SPECIAL_RULES.map((r) => (
            <Toggle
              key={r}
              checked={s.rules[r]}
              onChange={(on) => save({ rules: { [r]: on } })}
              label={<><span className="mr-2" aria-hidden>{RULE_ICONS[r]}</span>{RULE_LABELS[r]}</>}
              hint={RULE_HINTS[r]}
            />
          ))}
        </div>
      </Panel>

      <div className="space-y-5">
        <Panel title="特殊ルールの細かい設定">
          <div className="space-y-4">
            <Row label="LOVEナンバー: 一度に発表する最大個数" hint="おすすめは 3〜5 個">
              <Stepper value={s.loveMax} min={1} max={10} unit="個" onChange={(loveMax) => save({ loveMax })} />
            </Row>
            <Row label="ラストスパート: 発動できる回数">
              <Stepper value={s.spurtUses} min={0} max={5} unit="回" onChange={(spurtUses) => save({ spurtUses })} />
            </Row>
            <Row label="ラストスパート: 一度に発表する最大個数">
              <Stepper value={s.spurtMax} min={1} max={10} unit="個" onChange={(spurtMax) => save({ spurtMax })} />
            </Row>
          </div>
        </Panel>

        <Panel title="公開範囲">
          <Toggle
            checked={s.showEpisodes}
            onChange={(showEpisodes) => save({ showEpisodes })}
            label="エピソードを参加者・スクリーンにも表示する"
            hint="オフにすると、エピソード本文は司会者の画面にだけ表示されます（読み上げ用）"
          />
        </Panel>

        <Panel title="リセット・削除">
          <div className="flex flex-wrap gap-2">
            <Button variant="soft" onClick={reset}>抽選をリセット（リハーサル用）</Button>
            <Button variant="danger" onClick={remove}>ゲームを完全に削除</Button>
          </div>
        </Panel>
      </div>
    </div>
  );
}

const Row = ({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) => (
  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
    <div className="min-w-0">
      <p className="font-bold">{label}</p>
      {hint && <p className="text-xs text-mute">{hint}</p>}
    </div>
    {children}
  </div>
);

/* ================================ 二人の数字 ================================ */

const CATEGORIES: { label: string; kind: Memory["kind"]; title: (g: GameView) => string }[] = [
  { label: "新郎の誕生日", kind: "date", title: (g) => `${g.groomName}の誕生日` },
  { label: "新婦の誕生日", kind: "date", title: (g) => `${g.brideName}の誕生日` },
  { label: "交際開始日", kind: "date", title: () => "交際記念日" },
  { label: "入籍日", kind: "date", title: () => "入籍記念日" },
  { label: "結婚式の日", kind: "date", title: () => "結婚式の日" },
  { label: "思い出の日", kind: "date", title: () => "" },
  { label: "交際年数", kind: "number", title: () => "交際年数" },
  { label: "出会った年齢", kind: "number", title: () => "出会った年齢" },
  { label: "ラッキーナンバー", kind: "number", title: () => "ラッキーナンバー" },
  { label: "その他の数字", kind: "number", title: () => "" },
];

type MemoryDraft = Omit<Memory, "id" | "month" | "day" | "number"> & { id?: string; month: string; day: string; number: string };
type QuizDraft = { id?: string; question: string; answer: string; episode: string; hint: boolean };

export function NumbersTab({ view, act }: { view: GameView; act: Act }) {
  const host = view.host!;
  const [memory, setMemory] = useState<MemoryDraft | null>(null);
  const [quiz, setQuiz] = useState<QuizDraft | null>(null);
  const empty = host.memories.length === 0 && host.quizzes.length === 0;

  const newMemory = (): MemoryDraft => ({
    kind: "date", category: CATEGORIES[0].label, title: CATEGORIES[0].title(view), month: "", day: "", number: "", episode: "",
  });
  const editMemory = (m: Memory): MemoryDraft => ({
    ...m, month: String(m.month ?? ""), day: String(m.day ?? ""), number: String(m.number ?? ""),
  });

  const saveMemory = async () => {
    if (!memory) return;
    if (await attempt(act("memory:save", { memory }))) setMemory(null);
  };
  const saveQuiz = async () => {
    if (!quiz) return;
    if (await attempt(act("quiz:save", { quiz }))) setQuiz(null);
  };
  const removeItem = async (type: "memory:delete" | "quiz:delete", id: string, name: string) => {
    if (await confirmDialog({ title: `「${name}」を削除しますか？`, ok: "削除する", danger: true })) void attempt(act(type, { id }));
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      {empty && (
        <div className="lg:col-span-2">
          <Panel>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm leading-relaxed text-mute">
                まずは <span className="font-bold text-navy">二人にまつわる日付・数字とエピソード</span> を登録しましょう。
                特殊ルールの数字はすべてここから選ばれます。
              </p>
              <Button variant="soft" onClick={() => attempt(act("sample"))}>サンプルを入れて試す</Button>
            </div>
          </Panel>
        </div>
      )}

      <Panel title={`二人にまつわる日付・数字（${host.memories.length}件）`} action={<Button size="sm" onClick={() => setMemory(newMemory())}>＋ 追加</Button>}>
        {host.memories.length === 0 && <p className="py-6 text-center text-sm text-mute">誕生日・記念日・ラッキーナンバーなどを登録します</p>}
        <ul className="space-y-2">
          {host.memories.map((m) => (
            <li key={m.id} className="rounded-2xl bg-navy/5 p-3">
              <div className="flex items-start gap-3">
                <div className="flex shrink-0 gap-1 text-lg">
                  {(m.kind === "date" ? [...new Set([m.month, m.day])] : [m.number]).map((n) => <Ball key={n} n={n} tone={inRange(view, n) ? "gold" : "dim"} />)}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-bold">
                    {m.title}
                    {m.kind === "date" && <span className="ml-2 text-sm font-medium text-mute">{m.month}月{m.day}日</span>}
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-mute">
                    <Badge>{m.category}</Badge>
                    {m.hideEpisode && <Badge tone="rose">エピソード非表示</Badge>}
                  </p>
                  {m.episode && <p className={cx("mt-1.5 text-sm leading-relaxed", m.hideEpisode ? "text-mute" : "text-navy/90")}>{m.episode}</p>}
                </div>
                <div className="flex shrink-0 flex-col gap-1">
                  <Button size="sm" variant="soft" onClick={() => setMemory(editMemory(m))}>編集</Button>
                  <Button size="sm" variant="ghost" onClick={() => removeItem("memory:delete", m.id, m.title)}>削除</Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      </Panel>

      <div className="space-y-5">
        <Panel title="抽選候補になる数字（自動で抽出）">
          <p className="mb-3 text-xs leading-relaxed text-mute">
            日付は「月」と「日」に分けて候補にします（5月12日 → 5 と 12）。同じ数字は1つにまとまり、
            設定範囲（1〜{view.settings.max}）の外は候補から除かれます。
          </p>
          {host.candidates.length === 0 ? (
            <p className="py-3 text-center text-sm text-mute">まだ候補がありません</p>
          ) : (
            <div className="flex flex-wrap gap-2.5">
              {host.candidates.map((c) => (
                <div key={c.number} className="flex w-12 flex-col items-center gap-0.5 text-xl" title={c.notes.map((n) => n.title).join("、")}>
                  <Ball n={c.number} tone={c.inRange ? "gold" : "dim"} />
                  <span className="text-[10px] font-bold text-mute">{c.inRange ? (c.notes.length > 1 ? `${c.notes.length}件` : "") : "範囲外"}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <DestinyPanel view={view} act={act} />

        <Panel title={`新郎新婦クイズ（${host.quizzes.length}問）`} action={<Button size="sm" onClick={() => setQuiz({ question: "", answer: "", episode: "", hint: true })}>＋ 追加</Button>}>
          {host.quizzes.length === 0 && <p className="py-4 text-center text-sm text-mute">正解が数字になるクイズを登録します</p>}
          {host.quizzes.length > 0 && (
            <p className="mb-3 text-xs leading-relaxed text-mute">
              「ヒントとして公開」のクイズは、参加者がカードを作る画面に問題文が表示されます。正解とエピソードは、発表するまで参加者には見えません。
            </p>
          )}
          <ul className="space-y-2">
            {host.quizzes.map((q) => (
              <li key={q.id} className="flex items-start gap-3 rounded-2xl bg-navy/5 p-3">
                <Ball n={q.answer} className="text-lg" tone={inRange(view, q.answer) ? "gold" : "dim"} />
                <div className="min-w-0 flex-1">
                  <p className="font-bold">Q. {q.question}</p>
                  {q.episode && <p className="mt-1 text-sm text-navy/85">{q.episode}</p>}
                  <p className="mt-1.5 flex flex-wrap gap-1.5">
                    {q.hint !== false ? <Badge tone="gold">💡 ヒントとして公開</Badge> : <Badge>当日まで非公開</Badge>}
                    {!inRange(view, q.answer) && <Badge tone="rose">正解が範囲外</Badge>}
                    {host.usedQuizIds.includes(q.id) && <Badge>出題済み</Badge>}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col gap-1">
                  <Button size="sm" variant="soft" onClick={() => setQuiz({ ...q, answer: String(q.answer), hint: q.hint !== false })}>編集</Button>
                  <Button size="sm" variant="ghost" onClick={() => removeItem("quiz:delete", q.id, q.question)}>削除</Button>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <Modal
        open={!!memory}
        onClose={() => setMemory(null)}
        title={memory?.id ? "日付・数字を編集" : "日付・数字を追加"}
        footer={<><Button variant="soft" onClick={() => setMemory(null)}>やめる</Button><Button onClick={saveMemory}>保存する</Button></>}
      >
        {memory && (
          <div className="space-y-3">
            <Field label="種類">
              <select
                className="field"
                value={memory.category}
                onChange={(e) => {
                  const c = CATEGORIES.find((x) => x.label === e.target.value)!;
                  setMemory({ ...memory, category: c.label, kind: c.kind, title: c.title(view) });
                }}
              >
                {CATEGORIES.map((c) => <option key={c.label}>{c.label}</option>)}
              </select>
            </Field>
            <Field label="タイトル（発表時に表示）">
              <input className="field" value={memory.title} maxLength={30} onChange={(e) => setMemory({ ...memory, title: e.target.value })} placeholder="例: 初めて旅行した日" />
            </Field>
            {memory.kind === "date" ? (
              <div className="grid grid-cols-2 gap-3">
                <Field label="月"><input className="field" inputMode="numeric" value={memory.month} onChange={(e) => setMemory({ ...memory, month: e.target.value })} placeholder="5" /></Field>
                <Field label="日"><input className="field" inputMode="numeric" value={memory.day} onChange={(e) => setMemory({ ...memory, day: e.target.value })} placeholder="12" /></Field>
              </div>
            ) : (
              <Field label="数字"><input className="field" inputMode="numeric" value={memory.number} onChange={(e) => setMemory({ ...memory, number: e.target.value })} placeholder="7" /></Field>
            )}
            <Field label="エピソード（司会者が読み上げます）">
              <textarea className="field min-h-24" value={memory.episode} maxLength={300} onChange={(e) => setMemory({ ...memory, episode: e.target.value })} placeholder="例: 七夕の夜、花火大会の帰り道に告白しました。" />
            </Field>
            <Toggle
              checked={!!memory.hideEpisode}
              onChange={(hideEpisode) => setMemory({ ...memory, hideEpisode })}
              label="このエピソードを参加者に表示しない"
              hint="司会者の画面にだけ表示します"
            />
          </div>
        )}
      </Modal>

      <Modal
        open={!!quiz}
        onClose={() => setQuiz(null)}
        title={quiz?.id ? "クイズを編集" : "クイズを追加"}
        footer={<><Button variant="soft" onClick={() => setQuiz(null)}>やめる</Button><Button onClick={saveQuiz}>保存する</Button></>}
      >
        {quiz && (
          <div className="space-y-3">
            <Field label="問題文">
              <textarea className="field min-h-20" value={quiz.question} maxLength={120} onChange={(e) => setQuiz({ ...quiz, question: e.target.value })} placeholder="例: 二人の初デート。待ち合わせに遅刻したのは何分？" />
            </Field>
            <Field label={`正解の数字（1〜${view.settings.max}）`} hint="この数字がカードで開きます">
              <input className="field" inputMode="numeric" value={quiz.answer} onChange={(e) => setQuiz({ ...quiz, answer: e.target.value })} placeholder="15" />
            </Field>
            <Field label="エピソード（正解発表のあとに表示）">
              <textarea className="field min-h-20" value={quiz.episode} maxLength={300} onChange={(e) => setQuiz({ ...quiz, episode: e.target.value })} />
            </Field>
            <Toggle
              checked={quiz.hint}
              onChange={(hint) => setQuiz({ ...quiz, hint })}
              label="カード作成中のヒントとして公開する"
              hint="オンにすると、参加者がカードを作る画面に問題文が表示されます。正解は発表まで伏せられます"
            />
          </div>
        )}
      </Modal>
    </div>
  );
}

const inRange = (view: GameView, n?: number) => n != null && n >= view.settings.min && n <= view.settings.max;

/** 運命の数字の入力欄の中身（新郎・新婦それぞれ3つ）。空欄は「未入力」 */
export type DestinyDraft = { groom: string[]; bride: string[] };
const padDestiny = (list: number[]) => [0, 1, 2].map((i) => (list[i] != null ? String(list[i]) : ""));
export const destinyDraft = (saved: { groom: number[]; bride: number[] }): DestinyDraft => ({
  groom: padDestiny(saved.groom), bride: padDestiny(saved.bride),
});
export const destinyNumbers = (list: string[]) => [...new Set(list.filter((v) => v.trim() !== "").map(Number))];

/**
 * 運命の数字の欄に打った内容を、2桁までの数字にする。
 * 数字が入っている欄に打ち足して3桁以上になったときは、いま打った数字に置き換える
 * （タップで全選択されないスマホでも、上書きのつもりで打てば新しい数字になるように）。
 */
export function destinyInput(raw: string, typed: string | null): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length <= 2) return digits;
  const fresh = typed?.replace(/\D/g, "") ?? "";
  return (fresh || digits).slice(-2);
}

/** 運命の数字の入力欄（新郎・新婦がそれぞれ最大3個） */
export function DestinyInputs({ view, value, onChange }: { view: GameView; value: DestinyDraft; onChange: (next: DestinyDraft) => void }) {
  // 欄に入って最初に打った数字は、中身を置き換える（タップで全選択されない端末でも、前の数字が残らないように）
  const armed = useRef<string | null>(null);
  const row = (side: "groom" | "bride", name: string) => (
    <div className="flex items-center gap-2">
      <span className="w-20 shrink-0 truncate text-sm font-bold">{name}</span>
      {value[side].map((v, i) => (
        <input
          key={i}
          className="field !px-1 text-center font-black"
          inputMode="numeric"
          value={v}
          aria-label={`${name}の運命の数字 ${i + 1}`}
          // 数字が入っている欄でも、クリックしてそのまま打てば置き換わるよう、中身を全選択する
          onFocus={(e) => {
            armed.current = `${side}${i}`;
            e.currentTarget.select();
          }}
          onClick={(e) => e.currentTarget.select()}
          onBlur={() => (armed.current = null)}
          onChange={(e) => {
            const typed = (e.nativeEvent as InputEvent).data;
            const first = armed.current === `${side}${i}`;
            armed.current = null;
            const fresh = typed?.replace(/\D/g, "") ?? "";
            const next = first && fresh ? fresh.slice(-2) : destinyInput(e.target.value, typed);
            onChange({ ...value, [side]: value[side].map((x, k) => (k === i ? next : x)) });
          }}
          placeholder="–"
        />
      ))}
    </div>
  );
  return (
    <div className="space-y-2">
      {row("groom", view.groomName)}
      {row("bride", view.brideName)}
    </div>
  );
}

/** 運命の数字の事前登録（「二人の数字」タブ） */
export function DestinyPanel({ view, act }: { view: GameView; act: Act }) {
  const saved = view.host!.destiny;
  const [draft, setDraft] = useState(() => destinyDraft(saved));
  const groom = destinyNumbers(draft.groom);
  const bride = destinyNumbers(draft.bride);
  // 入力欄の位置ではなく、数字の中身が保存済みと違うときだけ「未保存」とみなす
  const dirty = groom.join() !== saved.groom.join() || bride.join() !== saved.bride.join();

  const save = async () => {
    if (await attempt(act("destiny:set", { groom, bride }))) toast("運命の数字を保存しました");
  };
  return (
    <Panel title="運命の数字（新郎・新婦がそれぞれ最大3個）" action={<Button size="sm" onClick={save} disabled={!dirty}>保存</Button>}>
      <DestinyInputs view={view} value={draft} onChange={setDraft} />
      <p className="mt-2 text-xs text-mute">当日その場で選んでもらう場合は、空のままで構いません。発動するときの画面で入力できます。</p>
    </Panel>
  );
}
