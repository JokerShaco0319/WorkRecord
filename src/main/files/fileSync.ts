import { watch, type FSWatcher } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { DbManager } from '../db/connection'
import { FilesRepo, type FolderEntry } from '../db/repos/filesRepo'
import { SettingsRepo } from '../db/repos/settingsRepo'

const DEBOUNCE_MS = 80
const IGNORED_NAME = '_project.md'
const RESERVED_NAME = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i

/** 校验单个目录名或文件名，通过时原样返回 */
export function assertSafeSegment(value: string, label: string): string {
  if (!value || !value.trim()) throw new Error(`${label}不能为空`)
  if (value.startsWith('.')) throw new Error(`${label}不能以点号开头`)
  // eslint-disable-next-line no-control-regex
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(value)) {
    throw new Error(`${label}不能包含 \\ / : * ? " < > | 等字符`)
  }
  // Windows 会静默去掉末尾的点号和空格，导致磁盘与索引不一致
  if (/[. ]$/.test(value)) throw new Error(`${label}不能以点号或空格结尾`)
  if (RESERVED_NAME.test(value) || value.toLowerCase() === IGNORED_NAME) {
    throw new Error(`${label}「${value}」是保留名称`)
  }
  return value
}

/** 解析出严格位于 root 内部的绝对路径；win32 下 relative 本身忽略大小写 */
export function resolveInside(root: string, ...segments: string[]): string {
  const target = resolve(root, ...segments)
  const rel = relative(resolve(root), target)
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error('路径超出了实体文件目录范围')
  }
  return target
}

export async function computeFsIdentity(absPath: string): Promise<string> {
  const info = await lstat(absPath, { bigint: true })
  return `${info.dev}:${info.ino}:${info.birthtimeNs}`
}

export function isNotFound(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException).code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

const queues = new WeakMap<DbManager, Promise<unknown>>()

/** 串行化磁盘操作与扫描，避免扫描看到「磁盘已改、索引未改」的中间状态 */
export function withFileLock<T>(dbManager: DbManager, task: () => Promise<T>): Promise<T> {
  const result = (queues.get(dbManager) ?? Promise.resolve()).then(task)
  queues.set(
    dbManager,
    result.catch(() => undefined)
  )
  return result
}

interface DiskFile {
  relPath: string
  name: string
  size: number
  mtimeMs: number
  identity: string
}

interface DiskSnapshot {
  exists: boolean
  /** 父目录总是排在子目录之前 */
  folders: string[]
  files: DiskFile[]
  /** 读取失败的子目录（小写相对路径），其中的内容不能视为已删除 */
  unreadable: string[]
}

async function readDisk(projectDir: string): Promise<DiskSnapshot> {
  const snapshot: DiskSnapshot = { exists: false, folders: [], files: [], unreadable: [] }
  const walk = async (dir: string, prefix: string): Promise<void> => {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch (err) {
      if (!isNotFound(err)) snapshot.unreadable.push(prefix.toLowerCase())
      return
    }
    if (!prefix) snapshot.exists = true
    for (const entry of entries) {
      const name = entry.name
      if (name.startsWith('.') || name.toLowerCase() === IGNORED_NAME) continue
      const absPath = join(dir, name)
      const relPath = prefix + name
      // 符号链接 / 联接点两者都不是，避免索引到根目录之外
      if (entry.isDirectory()) {
        snapshot.folders.push(relPath)
        await walk(absPath, `${relPath}/`)
      } else if (entry.isFile()) {
        try {
          const info = await lstat(absPath, { bigint: true })
          snapshot.files.push({
            relPath,
            name,
            size: Number(info.size),
            mtimeMs: Number(info.mtimeMs),
            identity: `${info.dev}:${info.ino}:${info.birthtimeNs}`
          })
        } catch (err) {
          if (!isNotFound(err)) snapshot.unreadable.push(relPath.toLowerCase())
        }
      }
    }
  }
  await walk(projectDir, '')
  return snapshot
}

interface FileRow {
  id: number
  folder_id: number
  name: string
  rel_path: string
  size: number
  mtime_ms: number
  fs_identity: string | null
  missing: number
}

const parentOf = (relPath: string): string => relPath.slice(0, Math.max(0, relPath.lastIndexOf('/')))

function countBy<T>(items: T[], key: (item: T) => string | null): Map<string, number> {
  const counts = new Map<string, number>()
  for (const item of items) {
    const value = key(item)
    if (value !== null) counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  return counts
}

/** 将磁盘快照写入索引，返回是否有变更 */
function reconcile(dbManager: DbManager, projectId: number, disk: DiskSnapshot): boolean {
  return dbManager.transaction((db) => {
    const repo = new FilesRepo(dbManager)
    const now = new Date().toISOString()
    let changed = false

    const folders = new Map<string, FolderEntry>(
      repo.listFolders(projectId).map((folder) => [folder.relPath.toLowerCase(), folder])
    )
    const folderIds = new Map([...folders].map(([key, folder]) => [key, folder.id]))
    for (const relPath of disk.folders) {
      const key = relPath.toLowerCase()
      const name = relPath.slice(relPath.lastIndexOf('/') + 1)
      const known = folders.get(key)
      if (!known) {
        const parent = parentOf(key)
        const parentId = parent ? folderIds.get(parent)! : null
        folderIds.set(key, repo.insertFolder(projectId, parentId, name))
        changed = true
      } else if (known.name !== name) {
        db.prepare('UPDATE project_folders SET name = ? WHERE id = ?').run(name, known.id)
        changed = true
      }
    }

    const rows = db
      .prepare(
        `SELECT id, folder_id, name, rel_path, size, mtime_ms, fs_identity, missing
         FROM project_files WHERE project_id = ?`
      )
      .all(projectId) as unknown as FileRow[]
    const unmatched = new Map(disk.files.map((file) => [file.relPath.toLowerCase(), file]))
    const update = db.prepare(
      `UPDATE project_files SET folder_id = ?, name = ?, rel_path = ?, size = ?, mtime_ms = ?,
         fs_identity = ?, missing = 0, updated_at = ? WHERE id = ?`
    )
    const apply = (row: FileRow, file: DiskFile, folderId: number): void => {
      if (
        row.missing === 0 &&
        row.folder_id === folderId &&
        row.name === file.name &&
        row.rel_path === file.relPath &&
        row.size === file.size &&
        row.mtime_ms === file.mtimeMs &&
        row.fs_identity === file.identity
      ) {
        return
      }
      update.run(
        folderId,
        file.name,
        file.relPath,
        file.size,
        file.mtimeMs,
        file.identity,
        now,
        row.id
      )
      changed = true
    }

    const vanished: FileRow[] = []
    for (const row of rows) {
      const key = row.rel_path.toLowerCase()
      const file = unmatched.get(key)
      if (file) {
        unmatched.delete(key)
        apply(row, file, row.folder_id)
      } else if (!disk.unreadable.some((prefix) => key.startsWith(prefix))) {
        vanished.push(row)
      }
    }

    // 仅当「消失的行」与「新路径」在同一指纹上一一对应时才认定为移动
    const fresh = [...unmatched.values()]
    const vanishedCounts = countBy(vanished, (row) => row.fs_identity)
    const freshCounts = countBy(fresh, (file) => file.identity)
    for (const row of vanished) {
      const identity = row.fs_identity
      const unique =
        identity !== null &&
        vanishedCounts.get(identity) === 1 &&
        freshCounts.get(identity) === 1
      const file = unique ? fresh.find((item) => item.identity === identity)! : null
      // 项目根目录下的散落文件没有所属目录，无法索引
      const folderId = file ? folderIds.get(parentOf(file.relPath).toLowerCase()) : undefined
      if (file && folderId !== undefined) {
        unmatched.delete(file.relPath.toLowerCase())
        apply(row, file, folderId)
      } else if (row.missing === 0) {
        db.prepare('UPDATE project_files SET missing = 1, updated_at = ? WHERE id = ?').run(
          now,
          row.id
        )
        changed = true
      }
    }

    const insert = db.prepare(
      `INSERT OR IGNORE INTO project_files(project_id, folder_id, name, rel_path, size, mtime_ms,
         fs_identity, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    for (const file of unmatched.values()) {
      const folderId = folderIds.get(parentOf(file.relPath).toLowerCase())
      // Office 编辑时产生的临时锁文件不入库
      if (folderId === undefined || file.name.startsWith('~$')) continue
      const { changes } = insert.run(
        projectId,
        folderId,
        file.name,
        file.relPath,
        file.size,
        file.mtimeMs,
        file.identity,
        now,
        now
      )
      if (changes) changed = true
    }

    // 清理磁盘上已不存在且没有任何文件行的目录；整个项目目录缺失时不清理
    if (disk.exists) {
      const onDisk = new Set(disk.folders.map((relPath) => relPath.toLowerCase()))
      const removable = db.prepare(
        `DELETE FROM project_folders WHERE id = ? AND is_attachment_root = 0
           AND NOT EXISTS (SELECT 1 FROM project_files WHERE folder_id = project_folders.id)
           AND NOT EXISTS (SELECT 1 FROM project_folders c WHERE c.parent_id = project_folders.id)`
      )
      for (const folder of repo.listFolders(projectId).reverse()) {
        const key = folder.relPath.toLowerCase()
        if (onDisk.has(key) || disk.unreadable.some((prefix) => `${key}/`.startsWith(prefix))) {
          continue
        }
        if (removable.run(folder.id).changes) changed = true
      }
    }
    return changed
  })
}

/** 不加锁的扫描，仅供已持有 withFileLock 的调用方使用 */
export async function scanProjectUnlocked(
  dbManager: DbManager,
  projectId: number
): Promise<boolean> {
  const fileRoot = new SettingsRepo(dbManager).getAll().fileRoot
  const project = dbManager.db.prepare('SELECT name FROM projects WHERE id = ?').get(projectId)
  if (!fileRoot || !project) return false
  let projectDir: string
  try {
    projectDir = resolveInside(fileRoot, assertSafeSegment(String(project.name), '项目名称'))
  } catch {
    return false
  }
  return reconcile(dbManager, projectId, await readDisk(projectDir))
}

export class FileSyncService {
  onChanged?: () => void
  private watcher: FSWatcher | null = null
  private timer: NodeJS.Timeout | null = null
  private generation = 0

  constructor(private readonly dbManager: DbManager) {}

  /** 监听实体文件根目录；切换根目录后需以新路径重新调用 */
  start(fileRoot: string): void {
    this.stop()
    const generation = this.generation
    this.watcher = watch(fileRoot, { recursive: true }, () => this.schedule(generation))
    // 根目录被移除或拔盘时停止监听，避免未捕获异常
    this.watcher.on('error', () => this.stop())
  }

  stop(): void {
    this.generation++
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.watcher?.close()
    this.watcher = null
  }

  scanProject(projectId: number): Promise<boolean> {
    return withFileLock(this.dbManager, () => scanProjectUnlocked(this.dbManager, projectId))
  }

  async scanAll(): Promise<boolean> {
    let changed = false
    for (const project of this.dbManager.db.prepare('SELECT id FROM projects ORDER BY sort_order, id').all()) {
      if (await this.scanProject(Number(project.id))) changed = true
    }
    return changed
  }

  private schedule(generation: number): void {
    if (generation !== this.generation) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.scanAll().then(
        (changed) => {
          if (changed && generation === this.generation) this.onChanged?.()
        },
        (err) => {
          if (generation === this.generation) console.error('文件目录同步失败', err)
        }
      )
    }, DEBOUNCE_MS)
  }
}
