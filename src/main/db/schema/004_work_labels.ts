export const MIGRATION_004_SQL = `
ALTER TABLE work_labels ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0;
ALTER TABLE work_labels ADD COLUMN color TEXT NOT NULL DEFAULT '';
CREATE INDEX idx_record_labels_label ON record_labels(label_id, record_id);
`
