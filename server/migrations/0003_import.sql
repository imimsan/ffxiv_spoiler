-- 外部の語リスト（Google Drive）の取り込み記録。entries の既存の行は変えない
-- 取り込んで足した語の出どころ。取り消すときの目印にする
CREATE TABLE IF NOT EXISTS imports (
  kind         TEXT    NOT NULL,            -- spoiler | related
  value        TEXT    NOT NULL,            -- 正規化済みの語
  count        INTEGER NOT NULL,            -- ファイルにあった件数
  source       TEXT    NOT NULL,            -- 取り込み元（drive）
  file_updated TEXT,                        -- ファイル 1 行目の更新時刻
  imported_at  INTEGER NOT NULL,
  PRIMARY KEY (kind, value)
);

-- 最後に読んだファイルと実行結果（1 行だけ）
CREATE TABLE IF NOT EXISTS import_state (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  file_hash    TEXT,                        -- 前回取り込んだ中身の SHA-256。同じなら何もしない
  file_updated TEXT,
  last_run_at  INTEGER NOT NULL,
  last_status  TEXT    NOT NULL,            -- ok | unchanged | not_public | fetch_failed | bad_header | ...
  last_added   INTEGER NOT NULL DEFAULT 0,
  last_detail  TEXT
);
