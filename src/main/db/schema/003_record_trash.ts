export const MIGRATION_003_SQL = `
ALTER TABLE work_records ADD COLUMN deleted_at INTEGER;
CREATE INDEX idx_work_records_trash ON work_records(deleted_at) WHERE deleted_at IS NOT NULL;
CREATE VIEW active_work_records AS SELECT * FROM work_records WHERE deleted_at IS NULL;
`
