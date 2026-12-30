// 旧库没有可信的完成日期，保留 NULL，避免把编辑时间误当成完成时间。
export const MIGRATION_002_SQL = `
ALTER TABLE todos ADD COLUMN source_record_id INTEGER REFERENCES work_records(id) ON DELETE SET NULL;
ALTER TABLE todos ADD COLUMN completed_date TEXT;
ALTER TABLE todos ADD COLUMN keep_visible INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX idx_todos_source ON todos(source_record_id) WHERE source_record_id IS NOT NULL;
CREATE INDEX idx_todos_completed ON todos(completed_date)
  WHERE archived = 0 AND done = 1 AND keep_visible = 0;
`
