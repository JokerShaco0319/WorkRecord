export const MIGRATION_007_SQL = `
ALTER TABLE work_reports RENAME TO previous_reports;
CREATE TABLE work_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('daily', 'weekly', 'monthly')),
  period_start TEXT NOT NULL,        -- YYYY-MM-DD（周报为周一，月报为每月1日）
  period_end TEXT NOT NULL,          -- YYYY-MM-DD
  auto_text TEXT NOT NULL,
  extra_text TEXT NOT NULL DEFAULT '',
  source_hash TEXT NOT NULL,         -- 汇总源文本 SHA-256，用于检测记录是否有更新
  generated INTEGER NOT NULL DEFAULT 0 CHECK (generated IN (0, 1)),
  updated_at TEXT NOT NULL,
  options_json TEXT,
  UNIQUE (kind, period_start)
);
INSERT INTO work_reports(id,kind,period_start,period_end,auto_text,extra_text,source_hash,generated,updated_at)
SELECT id,kind,period_start,period_end,auto_text,extra_text,source_hash,generated,updated_at FROM previous_reports;
DROP TABLE previous_reports;
CREATE TABLE report_defaults(kind TEXT PRIMARY KEY, options_json TEXT NOT NULL);
`
