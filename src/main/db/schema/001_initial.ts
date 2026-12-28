import type { DatabaseSync } from 'node:sqlite'
import { DEFAULT_ASSET_SUBTYPES, DEFAULT_WORK_LABELS } from '@shared/icons'

export const MIGRATION_001_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS security_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  kdf TEXT NOT NULL,                 -- 'pbkdf2-sha256'
  salt_b64 TEXT NOT NULL,            -- 16 bytes base64
  iterations INTEGER NOT NULL,       -- 600000
  verifier_iv_b64 TEXT NOT NULL,     -- 12 bytes base64
  verifier_tag_b64 TEXT NOT NULL,    -- 16 bytes base64
  verifier_data_b64 TEXT NOT NULL,   -- AES-256-GCM 加密校验载荷
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  status INTEGER NOT NULL DEFAULT 0 CHECK (status IN (0, 1, 2)), -- 0进行中 1暂停 2已归档
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_name_lower ON projects(lower(name));

CREATE TABLE IF NOT EXISTS work_labels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS work_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL, -- 可空：未通过 @/[[ 指定项目时为日常记录
  work_date TEXT NOT NULL,           -- YYYY-MM-DD
  work_time TEXT NOT NULL,           -- HH:mm
  kind TEXT NOT NULL DEFAULT '',     -- 可选分类（补录/编辑/快捷记录时可填，工作台不强制预选）
  progress INTEGER CHECK (progress IS NULL OR (progress BETWEEN 0 AND 100)),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_work_records_date ON work_records(work_date DESC, work_time DESC);
CREATE INDEX IF NOT EXISTS idx_work_records_project_date ON work_records(project_id, work_date DESC, work_time DESC);

CREATE TABLE IF NOT EXISTS record_labels (
  record_id INTEGER NOT NULL REFERENCES work_records(id) ON DELETE CASCADE,
  label_id INTEGER NOT NULL REFERENCES work_labels(id) ON DELETE CASCADE,
  PRIMARY KEY (record_id, label_id)
);

CREATE TABLE IF NOT EXISTS todos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL, -- NULL 表示「个人待办」
  quadrant INTEGER NOT NULL CHECK (quadrant BETWEEN 0 AND 3),    -- 0重要且紧急 1重要不紧急 2紧急不重要 3不重要不紧急
  content TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  archived_date TEXT,                -- YYYY-MM-DD
  due_date TEXT,                     -- YYYY-MM-DD，可选，供系统提醒
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_todos_active ON todos(archived, quadrant, sort_order);
CREATE INDEX IF NOT EXISTS idx_todos_project ON todos(project_id, archived, done);

CREATE TABLE IF NOT EXISTS project_folders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES project_folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_attachment_root INTEGER NOT NULL DEFAULT 0 CHECK (is_attachment_root IN (0, 1)),
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_folders_root_unique
  ON project_folders(project_id, lower(name)) WHERE parent_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_folders_child_unique
  ON project_folders(project_id, parent_id, lower(name)) WHERE parent_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS project_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  folder_id INTEGER NOT NULL REFERENCES project_folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  rel_path TEXT NOT NULL,            -- 相对 <fileRoot>/<projectName>/，如 设计资料/接口文档/协议.md
  size INTEGER NOT NULL DEFAULT 0,
  mtime_ms INTEGER NOT NULL DEFAULT 0,
  fs_identity TEXT,                  -- "<dev>:<ino>:<birthtimeNs>"
  favorite INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  missing INTEGER NOT NULL DEFAULT 0 CHECK (missing IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_files_folder_name
  ON project_files(project_id, folder_id, lower(name));
CREATE INDEX IF NOT EXISTS idx_files_identity ON project_files(fs_identity);
CREATE INDEX IF NOT EXISTS idx_files_project_rel ON project_files(project_id, rel_path);

CREATE TABLE IF NOT EXISTS file_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_file_tags (
  file_id INTEGER NOT NULL REFERENCES project_files(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES file_tags(id) ON DELETE CASCADE,
  PRIMARY KEY (file_id, tag_id)
);

CREATE TABLE IF NOT EXISTS record_files (
  record_id INTEGER NOT NULL REFERENCES work_records(id) ON DELETE CASCADE,
  file_id INTEGER NOT NULL REFERENCES project_files(id) ON DELETE CASCADE,
  PRIMARY KEY (record_id, file_id)
);
CREATE INDEX IF NOT EXISTS idx_record_files_file ON record_files(file_id);

CREATE TABLE IF NOT EXISTS asset_subtypes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  is_hardware INTEGER NOT NULL CHECK (is_hardware IN (0, 1)),
  icon_index INTEGER NOT NULL DEFAULT 0,
  color TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (name, is_hardware)
);

CREATE TABLE IF NOT EXISTS assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  subtype_id INTEGER NOT NULL REFERENCES asset_subtypes(id),
  is_hardware INTEGER NOT NULL CHECK (is_hardware IN (0, 1)),
  visible INTEGER NOT NULL DEFAULT 0 CHECK (visible IN (0, 1)),
  pos_x REAL NOT NULL DEFAULT 50,
  pos_y REAL NOT NULL DEFAULT 60,
  payload_iv_b64 TEXT NOT NULL,
  payload_tag_b64 TEXT NOT NULL,
  payload_data_b64 TEXT NOT NULL,    -- 加密 JSON: { title, ref, extra, secret, properties: [k,v][] }
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assets_project ON assets(project_id);

CREATE TABLE IF NOT EXISTS asset_relations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source_asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  target_asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  label_iv_b64 TEXT NOT NULL,
  label_tag_b64 TEXT NOT NULL,
  label_data_b64 TEXT NOT NULL,      -- 加密 JSON: { label }
  created_at TEXT NOT NULL,
  UNIQUE (source_asset_id, target_asset_id)
);
CREATE INDEX IF NOT EXISTS idx_asset_relations_project ON asset_relations(project_id);

CREATE TABLE IF NOT EXISTS work_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('weekly', 'monthly')),
  period_start TEXT NOT NULL,        -- YYYY-MM-DD（周报为周一，月报为每月1日）
  period_end TEXT NOT NULL,          -- YYYY-MM-DD
  auto_text TEXT NOT NULL,
  extra_text TEXT NOT NULL DEFAULT '',
  source_hash TEXT NOT NULL,         -- 汇总源文本 SHA-256，用于检测记录是否有更新
  generated INTEGER NOT NULL DEFAULT 0 CHECK (generated IN (0, 1)),
  updated_at TEXT NOT NULL,
  UNIQUE (kind, period_start)
);
`

/** 写入预置资产子类型与工作标签，可重复执行 */
export function seedInitialData(db: DatabaseSync): void {
  const now = new Date().toISOString()

  const insertSubtype = db.prepare(
    'INSERT OR IGNORE INTO asset_subtypes(name, is_hardware, icon_index, color, created_at) VALUES(?, ?, ?, ?, ?)'
  )
  for (const subtype of DEFAULT_ASSET_SUBTYPES) {
    insertSubtype.run(subtype.name, subtype.isHardware ? 1 : 0, subtype.iconIndex, subtype.color, now)
  }

  const insertLabel = db.prepare('INSERT OR IGNORE INTO work_labels(name, created_at) VALUES(?, ?)')
  for (const label of DEFAULT_WORK_LABELS) {
    insertLabel.run(label, now)
  }
}
