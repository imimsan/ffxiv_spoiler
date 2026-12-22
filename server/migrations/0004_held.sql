-- 自動では配らない語。ありふれた言葉（「ました」など）と、運営が「FF14 の話題の語」にしている語。
-- 登録がそろっても止めておき、配るときは、運営が /v1/admin/entries で入れる（dev = 1）
ALTER TABLE entries ADD COLUMN held INTEGER NOT NULL DEFAULT 0;
