-- 自動では配らない語。ありふれた言葉（「ました」など）と、運営が「FF14 の話題の語」にしている語。
-- 登録がそろっても止めておき、配るときは、運営が /v1/admin/entries で入れる（dev = 1）
ALTER TABLE entries ADD COLUMN held INTEGER NOT NULL DEFAULT 0;
-- もう登録されている語のうち、話題の語と同じもの（ありふれた言葉は、次に登録されたときに止まる）
UPDATE entries SET held = 1
  WHERE kind = 'spoiler' AND dev = 0 AND value IN (SELECT value FROM entries WHERE kind = 'related' AND dev = 1 AND dev_removed = 0);
