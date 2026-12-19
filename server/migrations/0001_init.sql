-- 共有サーバーのテーブル（仕様 2.9 / 2.10 / 5.2）
-- 投稿本文や投稿 ID は保存しない。保存するのは語（またはアカウント ID）・種類・匿名 ID のハッシュだけ。

-- 報告者ごとの票。同じ人の重複は 1 人と数える（主キー）。
CREATE TABLE IF NOT EXISTS reports (
  kind       TEXT    NOT NULL,            -- spoiler | related | author
  value      TEXT    NOT NULL,            -- 正規化済みの語、または小文字のアカウント ID
  reporter   TEXT    NOT NULL,            -- 匿名 ID のハッシュ
  vote       INTEGER NOT NULL,            -- 1 = 登録, -1 = 間違い
  created_at INTEGER NOT NULL,
  PRIMARY KEY (kind, value, reporter)
);

-- 語ごとの集計。報告のたびに更新し、配布リストはここから作る。
CREATE TABLE IF NOT EXISTS entries (
  kind        TEXT    NOT NULL,
  value       TEXT    NOT NULL,
  adds        INTEGER NOT NULL DEFAULT 0,  -- 登録した人数
  wrongs      INTEGER NOT NULL DEFAULT 0,  -- 「間違い」と報告した人数
  dev         INTEGER NOT NULL DEFAULT 0,  -- 1 = 開発者が登録（即時反映）
  dev_removed INTEGER NOT NULL DEFAULT 0,  -- 1 = 開発者が取り消し（配布しない）
  PRIMARY KEY (kind, value)
);

-- 匿名 ID ごとの 1 日の送信回数（不正対策）
CREATE TABLE IF NOT EXISTS daily_usage (
  reporter TEXT    NOT NULL,
  day      TEXT    NOT NULL,              -- YYYY-MM-DD (UTC)
  count    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (reporter, day)
);

-- 配布リストの完成品。取得のたびに集計せず、この 1 行を返す（無料枠の読み取り行数を節約）
CREATE TABLE IF NOT EXISTS snapshot (
  id         INTEGER PRIMARY KEY CHECK (id = 1),
  version    INTEGER NOT NULL,
  body       TEXT    NOT NULL,
  thresholds TEXT    NOT NULL              -- 作ったときのしきい値。設定が変わったら作り直す
);

-- 匿名の計測データ（ユーザーが送信を選んだ場合だけ。1 人 1 日 1 行）
CREATE TABLE IF NOT EXISTS metrics (
  reporter TEXT NOT NULL,
  day      TEXT NOT NULL,
  data     TEXT NOT NULL,
  PRIMARY KEY (reporter, day)
);
