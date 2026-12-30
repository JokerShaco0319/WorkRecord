import { readPreview } from './filePreview'
import { randomUUID } from 'node:crypto'
import { constants, type BigIntStats } from 'node:fs'
import { copyFile, cp, lstat, mkdir, readdir, rename, rm, rmdir, stat } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { FolderNode, ProjectFileItem } from '@shared/api'
import type { DbManager } from '../db/connection'
import {
  ATTACHMENT_FOLDER_NAME,
  DEFAULT_FOLDERS,
  FilesRepo,
  type FolderEntry
} from '../db/repos/filesRepo'
import { ProjectsRepo } from '../db/repos/projectsRepo'
import { SettingsRepo } from '../db/repos/settingsRepo'
import {
  assertSafeSegment,
  isNotFound,
  resolveInside,
  scanProjectUnlocked,
  withFileLock
} from './fileSync'

export { assertSafeSegment }

export interface FileStorageOptions {
  /** 生产环境传入 Electron shell.trashItem；缺省为直接删除 */
  trashItem?: (absPath: string) => Promise<void>
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (err) {
    if (isNotFound(err)) return false
    throw err
  }
}

const samePath = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** child 等于 parent 或位于其内部 */
function isWithin(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

interface Move {
  from: string
  to: string
}

/** 依次改名；任一失败则撤销已完成的部分 */
async function renameAll(moves: Move[]): Promise<() => Promise<void>> {
  const done: Move[] = []
  const undo = async (): Promise<void> => {
    for (const move of done.splice(0).reverse()) {
      await rename(move.to, move.from).catch(() => undefined)
    }
  }
  try {
    for (const move of moves) {
      await rename(move.from, move.to)
      done.push(move)
    }
  } catch (err) {
    await undo()
    throw new Error(`文件操作失败，文件可能正被占用：${(err as Error).message}`)
  }
  return undo
}

/** 磁盘改名成功后写库，写库失败则把磁盘改回去 */
async function renameThenCommit(moves: Move[], commit: () => void): Promise<void> {
  const undo = await renameAll(moves)
  try {
    commit()
  } catch (err) {
    await undo()
    throw err
  }
}

async function listContents(dir: string, prefix = ''): Promise<string[]> {
  const result: string[] = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    const name = prefix + entry.name
    if (entry.isDirectory()) result.push(`${name}/`, ...(await listContents(path, `${name}/`)))
    else result.push(`${name}:${(await lstat(path)).size}`)
  }
  return result.sort()
}

export class FileStorageService {
  private readonly files: FilesRepo
  private readonly projects: ProjectsRepo
  private readonly settings: SettingsRepo
  private readonly trashItem: (absPath: string) => Promise<void>

  constructor(
    private readonly dbManager: DbManager,
    options: FileStorageOptions = {}
  ) {
    this.files = new FilesRepo(dbManager)
    this.projects = new ProjectsRepo(dbManager)
    this.settings = new SettingsRepo(dbManager)
    this.trashItem = options.trashItem ?? ((path) => rm(path, { recursive: true, force: true }))
  }

  assertSafeSegment(value: string, label: string): string {
    return assertSafeSegment(value, label)
  }

  preview(fileId: number) {
    return readPreview(this.root(), this.resolveAbsolutePath(fileId))
  }

  resolveAbsolutePath(fileId: number): string {
    const file = this.files.requireFile(fileId)
    return this.pathIn(file.projectId, file.relPath)
  }

  createProjectDirs(projectId: number, projectName: string): Promise<void> {
    return this.locked(async () => {
      const projectDir = resolveInside(this.root(), assertSafeSegment(projectName, '项目名称'))
      const created: string[] = []
      try {
        for (const path of [projectDir, ...DEFAULT_FOLDERS.map((name) => join(projectDir, name))]) {
          if (await exists(path)) continue
          await mkdir(path, { recursive: true })
          created.push(path)
        }
        this.files.ensureDefaultFolders(projectId)
      } catch (err) {
        // rmdir 只能删除空目录，不会误删已有内容
        for (const path of created.reverse()) await rmdir(path).catch(() => undefined)
        throw err
      }
    })
  }

  renameProjectDir(projectId: number, newName: string): Promise<void> {
    return this.locked(async () => {
      const project = this.requireProject(projectId)
      const name = assertSafeSegment(newName.trim(), '项目名称')
      if (name === project.name) return
      const other = this.projects.getByName(name)
      if (other && other.id !== projectId) throw new Error(`项目「${name}」已存在`)

      const from = this.projectDir(projectId)
      const to = resolveInside(this.root(), name)
      if (!samePath(from, to) && (await exists(to))) {
        throw new Error(`实体文件目录中已存在「${name}」`)
      }
      const commit = (): void => void this.projects.update(projectId, { name })
      if (await exists(from)) await renameThenCommit([{ from, to }], commit)
      else commit()
    })
  }

  createFolder(projectId: number, parentId: number | null, name: string): Promise<FolderNode> {
    return this.locked(async () => {
      this.requireProject(projectId)
      const folderName = assertSafeSegment(name.trim(), '目录名称')
      const parent = parentId === null ? null : this.requireFolder(parentId)
      if (parent && parent.projectId !== projectId) throw new Error('上级目录不属于该项目')

      const parentDir = parent ? this.pathIn(projectId, parent.relPath) : this.projectDir(projectId)
      const target = resolveInside(parentDir, folderName)
      if (this.findSibling(projectId, parentId, folderName) || (await exists(target))) {
        throw new Error(`已存在同名的「${folderName}」`)
      }
      await mkdir(parentDir, { recursive: true })
      await mkdir(target)
      try {
        const id = this.files.insertFolder(projectId, parentId, folderName)
        return this.files.getFolderNode(id)!
      } catch (err) {
        await rmdir(target).catch(() => undefined)
        throw err
      }
    })
  }

  renameFolder(folderId: number, newName: string): Promise<FolderNode> {
    return this.locked(async () => {
      const folder = this.requireFolder(folderId)
      const name = assertSafeSegment(newName.trim(), '目录名称')
      if (name === folder.name) return this.files.getFolderNode(folderId)!

      const from = this.pathIn(folder.projectId, folder.relPath)
      const parentRel = folder.relPath.slice(0, folder.relPath.length - folder.name.length)
      const to = this.pathIn(folder.projectId, parentRel + name)
      const sibling = this.findSibling(folder.projectId, folder.parentId, name)
      if (
        (sibling && sibling.id !== folderId) ||
        (!samePath(from, to) && (await exists(to)))
      ) {
        throw new Error(`已存在同名的「${name}」`)
      }
      if (!(await exists(from))) throw new Error('磁盘上找不到该目录，请先刷新')

      await renameThenCommit([{ from, to }], () => {
        this.dbManager.transaction((db) => {
          db.prepare('UPDATE project_folders SET name = ? WHERE id = ?').run(name, folderId)
          const relPaths = new Map(
            this.files.listFolders(folder.projectId).map((item) => [item.id, item.relPath])
          )
          const subtree = new Set(this.subtree(folder).map((item) => item.id))
          const update = db.prepare(
            'UPDATE project_files SET rel_path = ?, updated_at = ? WHERE id = ?'
          )
          for (const file of this.files.listFiles(folder.projectId)) {
            if (!subtree.has(file.folderId)) continue
            update.run(
              `${relPaths.get(file.folderId)}/${file.name}`,
              new Date().toISOString(),
              file.id
            )
          }
        })
      })
      return this.files.getFolderNode(folderId)!
    })
  }

  deleteFolder(folderId: number): Promise<void> {
    return this.locked(async () => {
      const folder = this.requireFolder(folderId)
      const hadAttachment = this.subtree(folder).some((item) => item.isAttachmentRoot)
      const path = this.pathIn(folder.projectId, folder.relPath)
      if (await exists(path)) await this.trashItem(path)
      this.dbManager.db.prepare('DELETE FROM project_folders WHERE id = ?').run(folderId)
      if (hadAttachment) await this.createAttachmentFolder(folder.projectId)
    })
  }

  /** attachment 模式下 folderId <= 0 表示导入到项目的工作附件目录 */
  importFiles(
    projectId: number,
    folderId: number,
    sourcePaths: string[],
    mode: 'strict' | 'attachment' = 'strict'
  ): Promise<ProjectFileItem[]> {
    return this.locked(async () => {
      this.requireProject(projectId)
      const sources: { path: string; name: string }[] = []
      for (const path of sourcePaths) {
        const info = await stat(path).catch(() => null)
        if (!info?.isFile()) throw new Error(`无法导入「${path}」：文件不存在或是文件夹`)
        const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
        sources.push({ path, name: assertSafeSegment(name, '文件名') })
      }
      if (sources.length === 0) return []

      let folder: FolderEntry
      if (mode === 'attachment' && folderId <= 0) {
        folder =
          this.files.getAttachmentFolder(projectId) ??
          (await this.createAttachmentFolder(projectId))
      } else {
        folder = this.requireFolder(folderId)
        if (folder.projectId !== projectId) throw new Error('目标目录不属于该项目')
      }
      const folderDir = this.pathIn(projectId, folder.relPath)
      await mkdir(folderDir, { recursive: true })
      const taken = await this.takenNames(folder)

      const targets = sources.map((source) => {
        let name = source.name
        if (taken.has(name.toLowerCase())) {
          if (mode === 'strict') throw new Error(`目标目录中已存在同名文件「${name}」`)
          const ext = extname(name)
          const stem = name.slice(0, name.length - ext.length)
          for (let i = 1; taken.has(name.toLowerCase()); i++) name = `${stem} (${i})${ext}`
        }
        taken.add(name.toLowerCase())
        return { source: source.path, name, path: resolveInside(folderDir, name) }
      })

      const copied: string[] = []
      try {
        const stats: BigIntStats[] = []
        for (const target of targets) {
          await copyFile(target.source, target.path, constants.COPYFILE_EXCL)
          copied.push(target.path)
          stats.push(await lstat(target.path, { bigint: true }))
        }
        const ids = this.dbManager.transaction((db) => {
          const insert = db.prepare(
            `INSERT INTO project_files(project_id, folder_id, name, rel_path, size, mtime_ms,
               fs_identity, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          const now = new Date().toISOString()
          return targets.map((target, i) => {
            const info = stats[i]
            return Number(
              insert.run(
                projectId,
                folder.id,
                target.name,
                `${folder.relPath}/${target.name}`,
                Number(info.size),
                Number(info.mtimeMs),
                `${info.dev}:${info.ino}:${info.birthtimeNs}`,
                now,
                now
              ).lastInsertRowid
            )
          })
        })
        return ids.map((id) => this.files.requireFile(id))
      } catch (err) {
        for (const path of copied) await rm(path, { force: true }).catch(() => undefined)
        throw err
      }
    })
  }

  renameFile(fileId: number, newName: string): Promise<ProjectFileItem> {
    return this.locked(async () => {
      const file = this.files.requireFile(fileId)
      const name = assertSafeSegment(newName.trim(), '文件名')
      if (name !== file.name) {
        await this.relocate([{ file, folder: this.requireFolder(file.folderId), name }])
      }
      return this.files.requireFile(fileId)
    })
  }

  batchRename(fileIds: number[], prefix: string): Promise<ProjectFileItem[]> {
    return this.locked(async () => {
      const ids = [...new Set(fileIds)]
      const head = prefix.trimStart()
      assertSafeSegment(`${head}01`, '文件名前缀')
      await this.relocate(
        ids.map((id, i) => {
          const file = this.files.requireFile(id)
          const name = `${head}${String(i + 1).padStart(2, '0')}${extname(file.name)}`
          return {
            file,
            folder: this.requireFolder(file.folderId),
            name: assertSafeSegment(name, '文件名')
          }
        })
      )
      return ids.map((id) => this.files.requireFile(id))
    })
  }

  moveFiles(fileIds: number[], targetFolderId: number): Promise<void> {
    return this.locked(async () => {
      const folder = this.requireFolder(targetFolderId)
      const items = [...new Set(fileIds)].map((id) => this.files.requireFile(id))
      if (items.some((file) => file.projectId !== folder.projectId)) {
        throw new Error('只能在同一项目内移动文件')
      }
      await this.relocate(
        items
          .filter((file) => file.folderId !== folder.id)
          .map((file) => ({ file, folder, name: file.name }))
      )
    })
  }

  deleteFiles(fileIds: number[]): Promise<void> {
    return this.locked(async () => {
      const items = [...new Set(fileIds)].map((id) => this.files.requireFile(id))
      // 逐个删除，中途失败时索引仍与磁盘一致
      for (const file of items) {
        const path = this.pathIn(file.projectId, file.relPath)
        if (await exists(path)) await this.trashItem(path)
        this.dbManager.db.prepare('DELETE FROM project_files WHERE id = ?').run(file.id)
      }
    })
  }

  /**
   * move-files 将托管的项目目录复制到新根目录并校验后切换，原目录保留不删。
   * 调用方若在监听旧目录，需随后以新目录重启 FileSyncService。
   */
  changeFileRoot(newRoot: string, mode: 'switch-only' | 'move-files'): Promise<void> {
    return this.locked(async () => {
      if (!isAbsolute(newRoot)) throw new Error('实体文件目录必须是绝对路径')
      const next = resolve(newRoot)
      const current = this.settings.getAll().fileRoot
      const info = await stat(next).catch((err) => {
        if (isNotFound(err)) return null
        throw err
      })
      if (info && !info.isDirectory()) throw new Error('所选路径不是文件夹')

      const projects = this.projects.list()
      const copied: string[] = []
      try {
        if (mode === 'move-files' && current && relative(current, next) !== '') {
          if (isWithin(current, next) || isWithin(next, current)) {
            throw new Error('新旧实体文件目录不能互相嵌套')
          }
          const copies: Move[] = []
          for (const project of projects) {
            await scanProjectUnlocked(this.dbManager, project.id)
            const name = assertSafeSegment(project.name, '项目名称')
            const from = resolveInside(current, name)
            if (!(await exists(from))) continue
            const to = resolveInside(next, name)
            if (await exists(to)) throw new Error(`新目录中已存在「${name}」`)
            copies.push({ from, to })
          }
          await mkdir(next, { recursive: true })
          for (const { from, to } of copies) {
            copied.push(to)
            await cp(from, to, {
              recursive: true,
              force: false,
              errorOnExist: true,
              preserveTimestamps: true
            })
            const [source, target] = [await listContents(from), await listContents(to)]
            if (source.join('\n') !== target.join('\n')) {
              throw new Error(`复制校验失败：${from}`)
            }
          }
        } else {
          await mkdir(next, { recursive: true })
        }
        this.settings.set('fileRoot', next)
      } catch (err) {
        for (const path of copied) {
          await rm(path, { recursive: true, force: true }).catch(() => undefined)
        }
        throw err
      }
      for (const project of projects) await scanProjectUnlocked(this.dbManager, project.id)
    })
  }

  private locked<T>(task: () => Promise<T>): Promise<T> {
    return withFileLock(this.dbManager, task)
  }

  private root(): string {
    const root = this.settings.getAll().fileRoot
    if (!root) throw new Error('尚未配置实体文件存储目录')
    return root
  }

  private requireProject(projectId: number) {
    const project = this.projects.getById(projectId)
    if (!project) throw new Error('项目不存在')
    return project
  }

  private requireFolder(folderId: number): FolderEntry {
    const folder = this.files.getFolderById(folderId)
    if (!folder) throw new Error('目录不存在')
    return folder
  }

  private projectDir(projectId: number): string {
    const { name } = this.requireProject(projectId)
    return resolveInside(this.root(), assertSafeSegment(name, '项目名称'))
  }

  private pathIn(projectId: number, relPath: string): string {
    const segments = relPath.split('/').map((part) => assertSafeSegment(part, '路径'))
    return resolveInside(this.projectDir(projectId), ...segments)
  }

  /** SQLite 的 lower() 只处理 ASCII，因此在 JS 中比较 */
  private findSibling(
    projectId: number,
    parentId: number | null,
    name: string
  ): FolderEntry | undefined {
    return this.files
      .listFolders(projectId)
      .find((item) => item.parentId === parentId && samePath(item.name, name))
  }

  private subtree(folder: FolderEntry): FolderEntry[] {
    const ids = new Set([folder.id])
    return this.files.listFolders(folder.projectId).filter((item) => {
      if (item.parentId !== null && ids.has(item.parentId)) ids.add(item.id)
      return ids.has(item.id)
    })
  }

  /** 目录内已占用的名称（小写）：磁盘条目与索引行（含缺失文件） */
  private async takenNames(folder: FolderEntry): Promise<Set<string>> {
    const names = await readdir(this.pathIn(folder.projectId, folder.relPath)).catch((err): string[] => {
      if (isNotFound(err)) return []
      throw err
    })
    for (const file of this.files.listFiles(folder.projectId)) {
      if (file.folderId === folder.id) names.push(file.name)
    }
    return new Set(names.map((name) => name.toLowerCase()))
  }

  private async createAttachmentFolder(projectId: number): Promise<FolderEntry> {
    const projectDir = this.projectDir(projectId)
    let name = ATTACHMENT_FOLDER_NAME
    for (
      let i = 1;
      this.findSibling(projectId, null, name) || (await exists(join(projectDir, name)));
      i++
    ) {
      name = `${ATTACHMENT_FOLDER_NAME}（新${i > 1 ? ` ${i}` : ''}）`
    }
    await mkdir(join(projectDir, name), { recursive: true })
    const id = this.files.insertFolder(projectId, null, name, true)
    return this.requireFolder(id)
  }

  /** 改名与移动的公共实现：全量预检后两阶段改名，保持文件 id 不变 */
  private async relocate(
    plan: { file: ProjectFileItem; folder: FolderEntry; name: string }[]
  ): Promise<void> {
    const moving = new Set(plan.map((item) => item.file.id))
    const targets = new Set<string>()
    const items = plan.map(({ file, folder, name }) => ({
      file,
      folder,
      name,
      relPath: `${folder.relPath}/${name}`,
      from: this.pathIn(file.projectId, file.relPath),
      to: this.pathIn(folder.projectId, `${folder.relPath}/${name}`),
      temp: this.pathIn(folder.projectId, `${folder.relPath}/wr-tmp-${randomUUID()}`)
    }))
    const sources = new Set(items.map((item) => item.from.toLowerCase()))
    const projectFiles = new Map(
      [...new Set(items.map((item) => item.folder.projectId))].map((id) => [
        id,
        this.files.listFiles(id)
      ])
    )

    for (const item of items) {
      const key = item.to.toLowerCase()
      const occupiedRow = projectFiles
        .get(item.folder.projectId)!
        .some(
          (other) =>
            !moving.has(other.id) &&
            other.folderId === item.folder.id &&
            samePath(other.name, item.name)
        )
      if (targets.has(key) || occupiedRow || (!sources.has(key) && (await exists(item.to)))) {
        throw new Error(`目标目录中已存在同名文件「${item.name}」`)
      }
      targets.add(key)
      if (!(await exists(item.from))) {
        throw new Error(`磁盘上找不到文件「${item.file.name}」，请先刷新`)
      }
    }
    for (const item of items) {
      await mkdir(this.pathIn(item.folder.projectId, item.folder.relPath), { recursive: true })
    }

    await renameThenCommit(
      [
        ...items.map((item) => ({ from: item.from, to: item.temp })),
        ...items.map((item) => ({ from: item.temp, to: item.to }))
      ],
      () => {
        this.dbManager.transaction((db) => {
          // 先改为占位名，避免集合内部互换名称时触发唯一索引
          const park = db.prepare('UPDATE project_files SET name = ? WHERE id = ?')
          for (const item of items) park.run(`/${item.file.id}`, item.file.id)
          const update = db.prepare(
            `UPDATE project_files SET folder_id = ?, name = ?, rel_path = ?, missing = 0,
               updated_at = ? WHERE id = ?`
          )
          const now = new Date().toISOString()
          for (const item of items) {
            update.run(item.folder.id, item.name, item.relPath, now, item.file.id)
          }
        })
      }
    )
  }
}
