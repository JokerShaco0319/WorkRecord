import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { BackupEntry, BackupTrigger } from '@shared/api'
import { withFileLock } from '../../files/fileSync'
import { SCHEMA_VERSION, type DbManager } from '../connection'

const MANIFEST_NAME = 'manifest.json'
const DEFAULT_KEEP_COUNT = 30
/** 只清理本仓储生成的快照，用户放入目录的其他 .db 不删除 */
const GENERATED_NAME = /^workrecord-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(?:-\d+)?\.db$/

export interface BackupsRepoOptions {
  keepCount?: number
  /** 关闭数据库前调用，用于停止目录监听、锁定资产会话 */
  onBeforeClose?: () => void
  /** 数据库重新打开后调用；即使恢复失败回退也会调用 */
  onAfterRestore?: () => Promise<void> | void
}

interface Counts {
  projectCount: number
  recordCount: number
}

function countsOf(db: DatabaseSync): Counts {
  const count = (table: string): number =>
    Number(db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get()?.c)
  const active = db.prepare("SELECT 1 FROM sqlite_master WHERE type='view' AND name='active_work_records'").get()
  return { projectCount: count('projects'), recordCount: count(active ? 'active_work_records' : 'work_records') }
}

/** 只读打开快照并校验完整性；不是可用的 WorkRecord 数据库时返回 null */
function inspect(path: string): Counts | null {
  let db: DatabaseSync | null = null
  try {
    db = new DatabaseSync(path, { readOnly: true })
    if (db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') return null
    if (Number(db.prepare('SELECT max(version) AS v FROM schema_migrations').get()?.v) > SCHEMA_VERSION) return null
    if (db.prepare('PRAGMA foreign_key_check').get()) return null
    return countsOf(db)
  } catch {
    return null
  } finally {
    db?.close()
  }
}

/** 列表按时间倒序；同一毫秒内按文件名序号区分先后 */
function newestFirst(a: BackupEntry, b: BackupEntry): number {
  const stem = (entry: BackupEntry): string => entry.fileName.replace(/\.db$/, '')
  return b.createdAt.localeCompare(a.createdAt) || stem(b).localeCompare(stem(a))
}

function isEntry(value: unknown): value is BackupEntry {
  const entry = value as Partial<BackupEntry> | null
  return (
    !!entry && typeof entry.fileName === 'string' && typeof entry.createdAt === 'string'
  )
}

/** 清单存放在主库之外，恢复旧快照不会丢失更新的备份记录 */
export class BackupsRepo {
  private readonly keepCount: number

  constructor(
    private readonly dbManager: DbManager,
    private readonly backupsDir: string,
    private readonly options: BackupsRepoOptions = {}
  ) {
    this.keepCount = Math.max(1, options.keepCount ?? DEFAULT_KEEP_COUNT)
  }

  create(triggerKind: BackupTrigger = 'manual'): BackupEntry {
    return this.snapshot(triggerKind)
  }

  list(): BackupEntry[] {
    if (!existsSync(this.backupsDir)) return []
    const known = new Map(this.readManifest().map((entry) => [entry.fileName, entry]))
    const entries: BackupEntry[] = []
    for (const item of readdirSync(this.backupsDir, { withFileTypes: true })) {
      if (!item.isFile() || !item.name.toLowerCase().endsWith('.db')) continue
      entries.push(known.get(item.name) ?? this.describe(item.name))
    }
    return entries.sort(newestFirst)
  }

  async restore(fileName: string): Promise<{ restoredRecords: number }> {
    if (
      basename(fileName) !== fileName ||
      /[\\/:]/.test(fileName) ||
      fileName.includes('..') ||
      !fileName.toLowerCase().endsWith('.db')
    ) {
      throw new Error('备份文件名无效')
    }
    const source = join(this.backupsDir, fileName)
    if (!existsSync(source)) throw new Error('备份文件不存在')
    if (!inspect(source)) throw new Error('备份文件已损坏或版本不兼容，无法恢复')

    let restoredRecords = 0
    let closing = false
    try {
      await withFileLock(this.dbManager, async () => {
        // 安全快照与替换须同处锁内，避免两者之间插入写入或解锁
        // 清理超额备份时不能删掉正要恢复的目标
        const safety = this.snapshot('pre-restore', fileName)
        closing = true
        this.options.onBeforeClose?.()
        this.dbManager.close()
        try {
          this.replaceDatabase(source)
          this.dbManager.reopen()
        } catch (err) {
          this.dbManager.close()
          this.replaceDatabase(join(this.backupsDir, safety.fileName))
          this.dbManager.reopen()
          throw new Error(`恢复备份失败，已保留当前数据：${(err as Error).message}`)
        }
        restoredRecords = countsOf(this.dbManager.db).recordCount
      })
    } finally {
      if (!this.dbManager.isOpen()) this.dbManager.reopen()
      // 须在文件锁之外调用，回调中的目录扫描同样需要该锁
      if (closing) await this.options.onAfterRestore?.()
    }
    return { restoredRecords }
  }

  /** 先复制到临时文件再改名，复制中断不会损坏主库 */
  private replaceDatabase(source: string): void {
    const target = this.dbManager.dbPath
    const temp = `${target}.restore-tmp`
    try {
      copyFileSync(source, temp)
      rmSync(`${target}-wal`, { force: true })
      rmSync(`${target}-shm`, { force: true })
      renameSync(temp, target)
    } finally {
      rmSync(temp, { force: true })
    }
  }

  private snapshot(trigger: BackupTrigger, protect?: string): BackupEntry {
    mkdirSync(this.backupsDir, { recursive: true })
    const previous = this.list()
    const now = new Date()
    const fileName = this.nextFileName(now)
    const path = resolve(this.backupsDir, fileName)
    try {
      this.dbManager.db.exec(`VACUUM INTO '${path.replaceAll("'", "''")}'`)
    } catch (err) {
      rmSync(path, { force: true })
      throw new Error(`备份失败：${(err as Error).message}`)
    }

    const entry: BackupEntry = {
      fileName,
      createdAt: now.toISOString(),
      trigger,
      ...countsOf(this.dbManager.db),
      size: statSync(path).size
    }
    this.writeManifest(this.prune([entry, ...previous], [fileName, protect]))
    return entry
  }

  /** 超出保留数量时删除最旧的快照，返回保留项 */
  private prune(entries: BackupEntry[], protect: (string | undefined)[]): BackupEntry[] {
    const sorted = [...entries].sort(newestFirst)
    let excess = sorted.length - this.keepCount
    const removed = new Set<string>()
    for (let i = sorted.length - 1; i >= 0 && excess > 0; i--) {
      const { fileName } = sorted[i]
      if (protect.includes(fileName) || !GENERATED_NAME.test(fileName)) continue
      try {
        rmSync(join(this.backupsDir, fileName), { force: true })
      } catch {
        continue // 被占用的文件留到下次清理
      }
      removed.add(fileName)
      excess--
    }
    return sorted.filter((entry) => !removed.has(entry.fileName))
  }

  private nextFileName(now: Date): string {
    const pad = (value: number): string => String(value).padStart(2, '0')
    const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
    const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
    const stem = `workrecord-${date}-${time}`
    // 同一秒内序号只增不减，避免复用刚被清理掉的名称而打乱顺序
    const used = existsSync(this.backupsDir) ? readdirSync(this.backupsDir) : []
    let next = used.includes(`${stem}.db`) ? 1 : 0
    for (const name of used) {
      const match = name.startsWith(`${stem}-`) ? /-(\d+)\.db$/.exec(name) : null
      if (match) next = Math.max(next, Number(match[1]) + 1)
    }
    return next === 0 ? `${stem}.db` : `${stem}-${pad(next)}.db`
  }

  /** 为清单中缺失的快照推导信息 */
  private describe(fileName: string): BackupEntry {
    const path = join(this.backupsDir, fileName)
    const info = statSync(path)
    const match = GENERATED_NAME.exec(fileName)
    let created = info.mtime
    if (match) {
      const [year, month, day, hour, minute, second] = match.slice(1).map(Number)
      created = new Date(year, month - 1, day, hour, minute, second)
    }
    return {
      fileName,
      createdAt: created.toISOString(),
      trigger: 'manual',
      ...(inspect(path) ?? { projectCount: 0, recordCount: 0 }),
      size: info.size
    }
  }

  private readManifest(): BackupEntry[] {
    try {
      const parsed = JSON.parse(readFileSync(join(this.backupsDir, MANIFEST_NAME), 'utf8'))
      return Array.isArray(parsed?.backups) ? parsed.backups.filter(isEntry) : []
    } catch {
      return []
    }
  }

  private writeManifest(backups: BackupEntry[]): void {
    const target = join(this.backupsDir, MANIFEST_NAME)
    const temp = `${target}.tmp`
    writeFileSync(temp, `${JSON.stringify({ version: 1, backups }, null, 2)}\n`, 'utf8')
    renameSync(temp, target)
  }
}
