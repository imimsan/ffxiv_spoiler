-- 遠隔設定（仕様 2.15）。拡張機能に配るデータだけを置く（コードは置かない）
CREATE TABLE IF NOT EXISTS config (
  id      INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL,
  body    TEXT    NOT NULL
);
