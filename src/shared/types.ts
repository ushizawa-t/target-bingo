export type RuleType = "normal" | "love" | "destiny" | "anniversary" | "neighbors" | "quiz" | "lastSpurt";
export type SpecialRule = Exclude<RuleType, "normal">;
export type Status = "lobby" | "playing" | "paused" | "won" | "finished";
export type Cell = number | null;

/** 二人にまつわる数字（日付なら月・日の2つ、数字なら1つを候補にする） */
export interface Memory {
  id: string;
  kind: "date" | "number";
  category: string;
  title: string;
  month?: number;
  day?: number;
  number?: number;
  episode: string;
  /** true のとき、エピソード本文を参加者・スクリーンに出さない */
  hideEpisode?: boolean;
}

export interface Quiz {
  id: string;
  question: string;
  answer: number;
  episode: string;
  /**
   * カード作成中のヒントとして、問題文を参加者へ事前に公開するか。
   * false のときだけ非公開（未設定は公開）。正解とエピソードは、どちらの場合も発表まで渡さない。
   */
  hint?: boolean;
}

export interface Team {
  id: string;
  name: string;
  token: string;
  /** 代表者が参加済みか（事前登録チームは参加されるまで false） */
  claimed: boolean;
  /** 25マス。中央(12)は FREE で常に null */
  cells: Cell[];
  confirmed: boolean;
  /** true のとき、参加者・スクリーンにはチーム名を伏せて表示する */
  hidden?: boolean;
  joinedAt: number;
  /** 自分で押したスタンプ（「自分でスタンプ」方式のときに使う） */
  stamps: Stamp[];
  /** おてつき（出ていない数字を押した）時刻の一覧。同じ回にビンゴしたチームの順位を決めるのに使う */
  fouls: number[];
}

/** チームが押したスタンプ */
export interface Stamp {
  /** 押した数字 */
  n: number;
  /** 押した時刻(ms) */
  at: number;
  /** 押した時点で最後に有効だった抽選の連番。同じ回のうちにビンゴを押したチームは同着になる */
  round: number;
}

export interface Note {
  title: string;
  detail?: string;
  episode: string;
  /** true のとき episode は司会者にだけ見せる */
  hideEpisode?: boolean;
}

export interface DrawItem {
  number: number;
  /** new: 今回新たに開放 / already: 抽選済み / out: 範囲外 */
  status: "new" | "already" | "out";
  label?: string;
  notes: Note[];
}

export interface DrawEvent {
  seq: number;
  type: RuleType;
  title: string;
  subtitle?: string;
  question?: string;
  message?: string;
  hideMessage?: boolean;
  items: DrawItem[];
  /** このイベントで新規に開放した数字 */
  opened: number[];
  refId?: string;
  at: number;
  cancelled?: boolean;
}

/** 特殊ルールの演出中の状態。「一斉オープン」で DrawEvent として確定する */
export interface Stage {
  rule: SpecialRule;
  title: string;
  subtitle?: string;
  question?: string;
  message?: string;
  hideMessage?: boolean;
  items: DrawItem[];
  /** 会場に公開済みの数字の個数（0 = タイトルのみ） */
  step: number;
  refId?: string;
}

export interface Settings {
  min: number;
  max: number;
  winLines: number;
  rules: Record<SpecialRule, boolean>;
  /** LOVEナンバーチャンスで一度に選べる最大個数 */
  loveMax: number;
  /** ラストスパートの発動可能回数 */
  spurtUses: number;
  /** ラストスパートで一度に公開できる最大個数 */
  spurtMax: number;
  /** エピソードを参加者・スクリーンにも表示するか */
  showEpisodes: boolean;
  /** open: 参加者がチーム名を入力 / preset: 主催者が登録したチームから選ぶ */
  teamMode: "open" | "preset";
  /**
   * マスの開け方。
   * stamp: 出た数字を参加者が自分で探して押す。押したマスだけでラインを数え、押し忘れは自動で埋めない
   * auto: 抽選と同時に全カードの該当マスを自動で開く
   */
  markMode: "stamp" | "auto";
}

export interface Game {
  code: string;
  title: string;
  groomName: string;
  brideName: string;
  status: Status;
  settings: Settings;
  memories: Memory[];
  quizzes: Quiz[];
  destiny: { groom: number[]; bride: number[] };
  teams: Team[];
  draws: DrawEvent[];
  stage: Stage | null;
  createdAt: number;
  /**
   * スタンプ方式で、司会者が順位を確定した最後の「回」。これ以前の回の順位は動かない。
   * 確定後に同じ抽選のうちにビンゴしたチームは、少しだけ後ろの回（+0.001）として扱う
   */
  closedRound: number;
  /** 直前に司会者が確定して発表した回（発表の表示に使う。次へ進んだら null） */
  lastConfirmed: number | null;
}

export type Actor = { role: "host" } | { role: "team"; teamId: string } | { role: "guest" };

/* ------------------------------ 画面へ渡すビュー ------------------------------ */

export interface TeamView {
  id: string;
  name: string;
  claimed: boolean;
  confirmed: boolean;
  hidden: boolean;
  filled: number;
  lines: number;
  reach: number;
  /** 開放済みマスの配置（数字は含まない）。ゲーム開始前は null */
  mask: boolean[] | null;
  achievedSeq: number | null;
  rank: number | null;
  /** 押したスタンプの数（スタンプ方式のみ。FREE は含めない） */
  stamped: number;
  /** おてつきの回数（スタンプ方式のみ） */
  fouls: number;
  /** 当たっているのに押していないマスの数。司会者には常に、それ以外にはゲーム終了後だけ渡す */
  missed: number | null;
  /** 司会者のみ */
  token?: string;
  cells?: Cell[];
}

export interface StageView {
  rule: SpecialRule;
  title: string;
  subtitle?: string;
  question?: string;
  message?: string;
  items: DrawItem[];
  total: number;
  step: number;
}

export interface Candidate {
  number: number;
  notes: Note[];
  inRange: boolean;
  drawn: boolean;
}

export interface GameView {
  role: "host" | "team" | "guest";
  code: string;
  title: string;
  groomName: string;
  brideName: string;
  status: Status;
  settings: Settings;
  teams: TeamView[];
  draws: DrawEvent[];
  /** 有効な抽選で開放された数字（抽選順） */
  drawn: number[];
  stage: StageView | null;
  /** 直近の抽選で規定ライン数に到達したチーム（スタンプ方式で確定後は、確定して発表したチーム） */
  newWinners: string[];
  /** スタンプ方式で、ビンゴしたチームがいて司会者の確定を待っている（この間は順位を「暫定」として扱う） */
  winPending: boolean;
  /** カード作成のヒントとして公開するクイズの問題文（参加受付中のみ。正解は含まない） */
  hints: string[];
  me?: {
    id: string;
    name: string;
    cells: Cell[];
    confirmed: boolean;
    /** 押したスタンプの数字（スタンプ方式のみ） */
    stamps: number[];
    /** 押し忘れていた当たりの数字（ゲーム終了後の答え合わせでだけ渡す） */
    missed: number[] | null;
  };
  /** 最新の抽選について、スタンプを押したチームの数と最速のチーム（スタンプ方式のみ） */
  stampInfo: { stamped: number; fastest: { name: string; ms: number } | null } | null;
  host?: {
    memories: Memory[];
    quizzes: Quiz[];
    destiny: { groom: number[]; bride: number[] };
    candidates: Candidate[];
    /** 演出中の全台本（未公開分を含む） */
    stageFull: Stage | null;
    usedQuizIds: string[];
    spurtUsed: number;
  };
}

/* ------------------------------ 通信（WebSocket / REST） ------------------------------ */

/**
 * クライアント → サーバー。rid は応答(ack / error)との対応付けに使う通信用の番号。
 * 操作の中身には id（削除対象など）が入りうるので、衝突しない専用の名前にしている。
 */
export interface ClientMessage {
  rid: string;
  type: string;
  [key: string]: unknown;
}

export type ServerMessage =
  | { t: "view"; view: GameView }
  | { t: "ack"; rid: string; result?: Record<string, unknown> }
  | { t: "error"; rid?: string; message: string }
  /** ゲームが削除された（以後は再接続しない） */
  | { t: "gone" };

/** サーバーが接続を閉じるときのコード（再接続しても無駄なもの） */
export const CLOSE_NOT_FOUND = 4404;
export const CLOSE_UNAUTHORIZED = 4401;

/** 管理画面のゲーム一覧 */
export interface GameSummary {
  code: string;
  title: string;
  groomName: string;
  brideName: string;
  status: Status;
  createdAt: number;
  finishedAt: number | null;
}

/** 終了時に D1 へ保存する結果 */
export interface GameResult {
  winners: string[];
  tie: boolean;
  standings: { name: string; rank: number | null; lines: number; fouls: number }[];
  drawn: number[];
  finishedAt: number;
}
