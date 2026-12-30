import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { MIGRATION_001_SQL, seedInitialData } from './schema/001_initial'
import { MIGRATION_002_SQL } from './schema/002_todo_links'
import { MIGRATION_003_SQL } from './schema/003_record_trash'
import { MIGRATION_004_SQL } from './schema/004_work_labels'
import { MIGRATION_005_SQL } from './schema/005_label_kind'
import { MIGRATION_006_SQL } from './schema/006_project_pin'
import { MIGRATION_007_SQL } from './schema/007_report_templates'

const MIGRATIONS = [
  {
    version: 1,
    up(db: DatabaseSync) {
      db.exec(MIGRATION_001_SQL)
      seedInitialData(db)
    }
  },
  {
    version: 2,
    up(db: DatabaseSync) {
      db.exec(MIGRATION_002_SQL)
    }
  },
  {
    version: 3,
    up(db: DatabaseSync) {
      db.exec(MIGRATION_003_SQL)
    }
  },
  {
    version: 4,
    up(db: DatabaseSync) {
      db.exec(MIGRATION_004_SQL)
    }
  },
  {
    version: 5,
    up(db: DatabaseSync) {
      db.exec(MIGRATION_005_SQL)
    }
  },
  {
    version: 6,
    up(db: DatabaseSync) {
      db.exec(MIGRATION_006_SQL)
    }
  },
  {
    version: 7,
    up(db: DatabaseSync) {
      db.exec(MIGRATION_007_SQL)
    }
  },
  {
    version: 8,
    up(db: DatabaseSync) {
      db.exec('ALTER TABLE assets ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1))')
    }
  },
  {
    version: 9,
    up(db: DatabaseSync) {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_project_active_records ON work_records(project_id, work_date DESC, work_time DESC, id DESC) WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS idx_active_record_search ON work_records(work_date DESC, work_time DESC, id DESC) WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS idx_archive_order ON todos(archived_date DESC, updated_at DESC, id DESC) WHERE archived = 1;
        CREATE INDEX IF NOT EXISTS idx_todo_search ON todos(archived, updated_at DESC, id DESC);
        CREATE INDEX IF NOT EXISTS idx_file_search ON project_files(updated_at DESC, id DESC);
        CREATE INDEX IF NOT EXISTS idx_label_records ON record_labels(label_id, record_id);
      `)
    }
  }
]

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version

export class DbManager {
  private instance: DatabaseSync | null = null
  private currentPath = ''
  private txDepth = 0

  get db(): DatabaseSync {
    if (!this.instance) throw new Error('数据库尚未初始化')
    return this.instance
  }

  get dbPath(): string {
    return this.currentPath
  }

  isOpen(): boolean {
    return this.instance !== null
  }

  open(dbPath: string): void {
    this.close()
    mkdirSync(dirname(dbPath), { recursive: true })
    this.currentPath = dbPath
    const existed = existsSync(dbPath)
    const db = new DatabaseSync(dbPath)
    this.instance = db
    try {
      db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
      // 与界面的 Unicode 小写匹配一致，% 和 _ 按普通字符处理。
      db.function('wr_contains', { deterministic: true }, (value, needle) =>
        Number(typeof value === 'string' && value.toLowerCase().includes(String(needle))))
      this.applyMigrations(existed)
    } catch (err) {
      this.close()
      throw err
    }
  }

  reopen(): void {
    if (!this.currentPath) throw new Error('缺少数据库路径')
    this.open(this.currentPath)
  }

  close(): void {
    if (this.instance) {
      this.instance.close()
      this.instance = null
    }
    this.txDepth = 0
  }

  /** 同步事务；嵌套调用使用 SAVEPOINT，回调不可返回 Promise */
  transaction<T>(fn: (db: DatabaseSync) => T): T {
    const db = this.db
    const depth = this.txDepth
    const savepoint = `sp_${depth}`
    const nested = depth > 0
    db.exec(nested ? `SAVEPOINT ${savepoint}` : 'BEGIN IMMEDIATE')
    this.txDepth = depth + 1
    try {
      const result = fn(db)
      db.exec(nested ? `RELEASE SAVEPOINT ${savepoint}` : 'COMMIT')
      return result
    } catch (err) {
      try {
        db.exec(
          nested ? `ROLLBACK TO SAVEPOINT ${savepoint}; RELEASE SAVEPOINT ${savepoint}` : 'ROLLBACK'
        )
      } catch {
        // 忽略回滚的二次错误，保留原始异常
      }
      throw err
    } finally {
      this.txDepth = depth
    }
  }

  private applyMigrations(existed: boolean): void {
    const db = this.db
    db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);')
    const current = Number(db.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').get()?.v ?? 0)
    if (current > SCHEMA_VERSION) throw new Error('此工作库由更高版本创建，请升级后打开')
    const pending = MIGRATIONS.filter((m) => m.version > current)
    if (pending.length === 0) return
    if (existed && current > 0) {
      // 先将 WAL 中的数据写回主库，否则单独复制 .db 文件会丢数据
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
      copyFileSync(this.currentPath, `${this.currentPath}.v${current}.bak`)
    }
    for (const migration of pending) {
      this.transaction((tx) => {
        migration.up(tx)
        tx.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES(?, ?)').run(
          migration.version,
          new Date().toISOString()
        )
      })
    }
  }
}

export const dbManager = new DbManager()
