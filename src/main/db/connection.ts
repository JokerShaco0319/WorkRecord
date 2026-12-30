import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { MIGRATION_001_SQL, seedInitialData } from './schema/001_initial'
import { MIGRATION_002_SQL } from './schema/002_todo_links'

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
  }
]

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
