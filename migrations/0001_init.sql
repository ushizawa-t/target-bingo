-- 事前登録データと結果の保存先（D1）。
-- 進行中の状態（チーム・カード・抽選履歴）は、ゲームごとの Durable Object(SQLite) が持つ。

-- ゲーム設定と結果
CREATE TABLE games (
  code TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  groom_name TEXT NOT NULL,
  bride_name TEXT NOT NULL,
  settings TEXT NOT NULL,          -- JSON: 数字範囲・勝利ライン数・特殊ルール設定など
  status TEXT NOT NULL DEFAULT 'lobby',
  result TEXT,                     -- JSON: 勝利チーム・同着区分・最終順位・抽選履歴（終了時に保存）
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);

-- 二人に関係する数字（日付なら month/day、数字なら number）
CREATE TABLE couple_numbers (
  id TEXT PRIMARY KEY,
  game_code TEXT NOT NULL REFERENCES games(code) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('date', 'number')),
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  month INTEGER,
  day INTEGER,
  number INTEGER,
  episode TEXT NOT NULL DEFAULT '',
  hide_episode INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL
);
CREATE INDEX idx_couple_numbers_game ON couple_numbers(game_code, sort_order);

-- 事前登録する特殊イベント（type: quiz = 新郎新婦クイズ / destiny = 運命の数字）
CREATE TABLE special_events (
  id TEXT PRIMARY KEY,
  game_code TEXT NOT NULL REFERENCES games(code) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('quiz', 'destiny')),
  numbers TEXT NOT NULL,           -- JSON: 対象数字
  message TEXT NOT NULL DEFAULT '',-- 表示メッセージ（エピソード）
  config TEXT NOT NULL DEFAULT '{}',-- JSON: quiz は {question}、destiny は {side}
  sort_order INTEGER NOT NULL
);
CREATE INDEX idx_special_events_game ON special_events(game_code, sort_order);
