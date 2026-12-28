import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ProjectFileItem } from '@shared/api'
import { DbManager } from '../db/connection'
import { FilesRepo } from '../db/repos/filesRepo'
import { ProjectsRepo } from '../db/repos/projectsRepo'
import { RecordsRepo } from '../db/repos/recordsRepo'
import { SettingsRepo } from '../db/repos/settingsRepo'
import { assertSafeSegment, FileStorageService } from './fileStorage'
import { computeFsIdentity, FileSyncService } from './fileSync'

const DEFAULTS = ['设计资料', '测试与联调', '交付归档', '工作附件']

let dir = ''
let root = ''
let manager: DbManager
let settings: SettingsRepo
let projects: ProjectsRepo
let records: RecordsRepo
let files: FilesRepo
let storage: FileStorageService
let sync: FileSyncService
let trashed: string[]

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wr-files-'))
  root = join(dir, 'root')
  await mkdir(root)
  manager = new DbManager()
  manager.open(join(dir, 'data', 'workrecord.db'))
  settings = new SettingsRepo(manager)
  projects = new ProjectsRepo(manager)
  records = new RecordsRepo(manager)
  files = new FilesRepo(manager)
  trashed = []
  storage = new FileStorageService(manager, {
    trashItem: async (path) => {
      trashed.push(path)
      await rm(path, { recursive: true, force: true })
    }
  })
  sync = new FileSyncService(manager)
  settings.set('fileRoot', root)
})

afterEach(async () => {
  sync.stop()
  manager.close()
  await rm(dir, { recursive: true, force: true })
})

async function newProject(name = '示例项目'): Promise<number> {
  const { id } = projects.create({ name })
  await storage.createProjectDirs(id, name)
  return id
}

async function source(name: string, content = name): Promise<string> {
  const folder = await mkdtemp(join(dir, 'src-'))
  const path = join(folder, name)
  await writeFile(path, content)
  return path
}

function folderId(projectId: number, relPath: string): number {
  const walk = (nodes: ReturnType<FilesRepo['listTree']>['folders']): number | undefined => {
    for (const node of nodes) {
      if (node.relPath === relPath) return node.id
      const child = walk(node.children)
      if (child !== undefined) return child
    }
    return undefined
  }
  const found = walk(files.listTree(projectId).folders)
  if (found === undefined) throw new Error(`no folder ${relPath}`)
  return found
}

async function importOne(projectId: number, folder: string, name: string): Promise<ProjectFileItem> {
  const [item] = await storage.importFiles(
    projectId,
    folderId(projectId, folder),
    [await source(name)],
    'strict'
  )
  return item
}

function addRecord(projectId: number, fileIds: number[]): number {
  return records.create({ projectId, date: '2026-12-28', content: '记录', fileIds }).id
}

const file = (id: number): ProjectFileItem => {
  const item = files.getFileById(id)
  if (!item) throw new Error('file row missing')
  return item
}

const onDisk = (...segments: string[]): boolean => existsSync(join(root, ...segments))

async function allEntries(path: string): Promise<string[]> {
  return (await readdir(path, { recursive: true })).map(String)
}

describe('项目目录', () => {
  it('创建 4 个默认目录且不写任何元数据文件', async () => {
    const id = await newProject()
    const tree = files.listTree(id)
    expect(tree.projectName).toBe('示例项目')
    expect(tree.folders.map((f) => f.name)).toEqual(DEFAULTS)
    expect(tree.folders.filter((f) => f.isAttachmentRoot).map((f) => f.name)).toEqual(['工作附件'])
    expect(files.getAttachmentFolder(id)?.name).toBe('工作附件')
    expect((await readdir(join(root, '示例项目'))).sort()).toEqual([...DEFAULTS].sort())
    expect(await readdir(root)).toEqual(['示例项目'])
    expect((await allEntries(root)).some((e) => /(^|[\\/])\.|_project\.md/.test(e))).toBe(false)
  })

  it('重命名项目目录；冲突或磁盘失败时不改数据库', async () => {
    const id = await newProject()
    const item = await importOne(id, '设计资料', 'a.md')
    await newProject('另一个')
    await expect(storage.renameProjectDir(id, '另一个')).rejects.toThrow()
    await mkdir(join(root, '占用'))
    await expect(storage.renameProjectDir(id, '占用')).rejects.toThrow()
    expect(projects.getById(id)?.name).toBe('示例项目')

    await storage.renameProjectDir(id, '新名称')
    expect(projects.getById(id)?.name).toBe('新名称')
    expect(onDisk('新名称', '设计资料', 'a.md')).toBe(true)
    expect(onDisk('示例项目')).toBe(false)
    expect(storage.resolveAbsolutePath(item.id)).toBe(join(root, '新名称', '设计资料', 'a.md'))
  })
})

describe('路径安全', () => {
  it('拒绝非法段', () => {
    for (const bad of ['', '  ', '.', '..', '.hidden', '../x', 'a/b', 'a\\b', 'a:b', 'a*b', 'a?', 'a"', '<a', 'a|', 'a.', 'a ', 'CON', '_project.md']) {
      expect(() => assertSafeSegment(bad, '名称'), bad).toThrow()
    }
    expect(() => assertSafeSegment('接口 v1.2（终）.md', '名称')).not.toThrow()
  })

  it('目录、文件与项目操作均校验名称', async () => {
    const id = await newProject()
    const item = await importOne(id, '设计资料', 'a.md')
    for (const bad of ['../x', 'a:b', 'a*b', '..']) {
      await expect(storage.createFolder(id, null, bad)).rejects.toThrow()
      await expect(storage.renameFile(item.id, bad)).rejects.toThrow()
      await expect(storage.renameFolder(folderId(id, '设计资料'), bad)).rejects.toThrow()
      await expect(storage.renameProjectDir(id, bad)).rejects.toThrow()
      await expect(storage.batchRename([item.id], bad)).rejects.toThrow()
    }
    const evil = projects.create({ name: '..' }).id
    await expect(storage.createProjectDirs(evil, '..')).rejects.toThrow()
    expect(await readdir(root)).toEqual(['示例项目'])
  })
})

describe('目录与文件操作', () => {
  it('嵌套目录新建、重命名并更新子文件 rel_path', async () => {
    const id = await newProject()
    const api = await storage.createFolder(id, folderId(id, '设计资料'), '接口')
    const deep = await storage.createFolder(id, api.id, 'v1')
    expect(deep.relPath).toBe('设计资料/接口/v1')
    await expect(storage.createFolder(id, api.id, 'V1')).rejects.toThrow()
    const [item] = await storage.importFiles(id, deep.id, [await source('p.md')], 'strict')

    const renamed = await storage.renameFolder(folderId(id, '设计资料'), '方案')
    expect(renamed.relPath).toBe('方案')
    expect(file(item.id).relPath).toBe('方案/接口/v1/p.md')
    expect(onDisk('示例项目', '方案', '接口', 'v1', 'p.md')).toBe(true)
    await expect(storage.renameFolder(renamed.id, '交付归档')).rejects.toThrow()
  })

  it('严格模式同名冲突，附件模式自动编号', async () => {
    const id = await newProject()
    const design = folderId(id, '设计资料')
    await importOne(id, '设计资料', 'a.md')
    await expect(storage.importFiles(id, design, [await source('A.md')], 'strict')).rejects.toThrow(/同名/)
    await expect(
      storage.importFiles(id, design, [await source('b.md'), await source('b.md')], 'strict')
    ).rejects.toThrow(/同名/)
    expect(onDisk('示例项目', '设计资料', 'b.md')).toBe(false)

    const added = await storage.importFiles(
      id,
      0,
      [await source('r.pdf', '1'), await source('r.pdf', '22'), await source('r.pdf', '333')],
      'attachment'
    )
    expect(added.map((f) => f.name)).toEqual(['r.pdf', 'r (1).pdf', 'r (2).pdf'])
    expect(added.map((f) => f.size)).toEqual([1, 2, 3])
    expect(added[1].relPath).toBe('工作附件/r (1).pdf')
    expect(added[1].mtimeMs).toBeGreaterThan(0)
    expect(await readFile(storage.resolveAbsolutePath(added[2].id), 'utf8')).toBe('333')
    const row = manager.db.prepare('SELECT fs_identity FROM project_files WHERE id=?').get(added[0].id)
    expect(row?.fs_identity).toBe(await computeFsIdentity(storage.resolveAbsolutePath(added[0].id)))
  })

  it('移动与重命名保持 id、标签、收藏与记录关联', async () => {
    const id = await newProject()
    const item = await importOne(id, '设计资料', 'a.md')
    files.setFavorite(item.id, true)
    files.setFileTags([item.id], ['协议', '重要'], 'replace')
    files.setFileTags([item.id], ['终版'], 'append')
    const recordId = addRecord(id, [item.id])

    await storage.moveFiles([item.id], folderId(id, '交付归档'))
    await storage.renameFile(item.id, 'b.md')
    const moved = file(item.id)
    expect(moved).toMatchObject({ name: 'b.md', relPath: '交付归档/b.md', favorite: true, recordCount: 1 })
    expect(moved.tags.sort()).toEqual(['协议', '终版', '重要'].sort())
    expect(records.getById(recordId)?.files.map((f) => f.id)).toEqual([item.id])
    expect(files.listFileRecords(item.id).map((r) => r.id)).toEqual([recordId])
    expect(onDisk('示例项目', '交付归档', 'b.md')).toBe(true)

    files.setFileTags([item.id], ['协议'], 'replace')
    expect(file(item.id).tags).toEqual(['协议'])
    files.setFileRecords(item.id, [])
    expect(files.listFileRecords(item.id)).toEqual([])
    files.setFileRecords(item.id, [recordId])
    expect(file(item.id).recordCount).toBe(1)
  })

  it('移动时拦截同名与跨项目', async () => {
    const id = await newProject()
    const a = await importOne(id, '设计资料', 'a.md')
    await importOne(id, '交付归档', 'a.md')
    await expect(storage.moveFiles([a.id], folderId(id, '交付归档'))).rejects.toThrow(/同名/)
    const other = await newProject('另一个')
    await expect(storage.moveFiles([a.id], folderId(other, '设计资料'))).rejects.toThrow()
    expect(file(a.id).relPath).toBe('设计资料/a.md')
  })

  it('批量前缀重命名保留扩展名并整体拦截冲突', async () => {
    const id = await newProject()
    const a = await importOne(id, '设计资料', 'a.md')
    const b = await importOne(id, '设计资料', 'b.pdf')
    await writeFile(join(root, '示例项目', '设计资料', '图02.pdf'), 'x')
    await expect(storage.batchRename([a.id, b.id], '图')).rejects.toThrow(/同名|已存在/)
    expect(file(a.id).name).toBe('a.md')
    expect(onDisk('示例项目', '设计资料', 'a.md')).toBe(true)

    const result = await storage.batchRename([a.id, b.id], '稿')
    expect(result.map((f) => f.name)).toEqual(['稿01.md', '稿02.pdf'])
    expect(onDisk('示例项目', '设计资料', '稿02.pdf')).toBe(true)
  })

  it('批量重命名允许集合内部互换名称', async () => {
    const id = await newProject()
    const a = await importOne(id, '设计资料', 'p01.md')
    const b = await importOne(id, '设计资料', 'p02.md')
    await storage.batchRename([b.id, a.id], 'p')
    expect(file(b.id).name).toBe('p01.md')
    expect(file(a.id).name).toBe('p02.md')
    expect(await readFile(storage.resolveAbsolutePath(a.id), 'utf8')).toBe('p01.md')
  })

  it('删除文件走回收站并级联清除关联', async () => {
    const id = await newProject()
    const item = await importOne(id, '设计资料', 'a.md')
    const recordId = addRecord(id, [item.id])
    await storage.deleteFiles([item.id])
    expect(trashed).toEqual([join(root, '示例项目', '设计资料', 'a.md')])
    expect(files.getFileById(item.id)).toBeNull()
    expect(records.getById(recordId)?.files).toEqual([])
  })

  it('删除工作附件目录后自动重建且保留工作记录', async () => {
    const id = await newProject()
    const [item] = await storage.importFiles(id, 0, [await source('a.md')], 'attachment')
    const recordId = addRecord(id, [item.id])
    const old = folderId(id, '工作附件')
    await storage.deleteFolder(old)

    const fresh = files.getAttachmentFolder(id)
    expect(fresh?.name).toBe('工作附件')
    expect(fresh?.id).not.toBe(old)
    expect(onDisk('示例项目', '工作附件')).toBe(true)
    expect(files.getFileById(item.id)).toBeNull()
    expect(records.getById(recordId)?.files).toEqual([])
  })

  it('附件目录嵌套在被删目录树中且名称被占用时使用备用名', async () => {
    const id = await newProject()
    const design = folderId(id, '设计资料')
    const nested = await storage.createFolder(id, design, '内层')
    manager.db.prepare('UPDATE project_folders SET is_attachment_root=0 WHERE project_id=?').run(id)
    manager.db.prepare('UPDATE project_folders SET is_attachment_root=1 WHERE id=?').run(nested.id)
    await storage.deleteFolder(design)
    expect(files.getAttachmentFolder(id)?.name).toBe('工作附件（新）')
    expect(onDisk('示例项目', '工作附件（新）')).toBe(true)
  })
})

describe('外部变更自愈', () => {
  it('外部改名/移动后按 fs_identity 修复，删除标记缺失', async () => {
    const id = await newProject()
    const item = await importOne(id, '设计资料', 'a.md')
    const gone = await importOne(id, '设计资料', 'gone.md')
    files.setFavorite(item.id, true)
    const recordId = addRecord(id, [item.id, gone.id])

    const base = join(root, '示例项目')
    await mkdir(join(base, '外部', '子'), { recursive: true })
    await rename(join(base, '设计资料', 'a.md'), join(base, '外部', '子', 'z.md'))
    await rm(join(base, '设计资料', 'gone.md'))
    await writeFile(join(base, '交付归档', 'new.txt'), 'hello')
    await writeFile(join(base, '交付归档', '.hidden'), 'x')
    await writeFile(join(base, '_project.md'), 'x')
    await sync.scanAll()

    expect(file(item.id)).toMatchObject({
      name: 'z.md',
      relPath: '外部/子/z.md',
      folderId: folderId(id, '外部/子'),
      favorite: true,
      missing: false
    })
    expect(file(gone.id).missing).toBe(true)
    expect(records.getById(recordId)?.files.map((f) => f.id)).toEqual([item.id, gone.id])
    expect(files.listTree(id).files.map((f) => f.name).sort()).toEqual(['gone.md', 'new.txt', 'z.md'])

    await writeFile(join(base, '设计资料', 'gone.md'), 'back')
    await sync.scanProject(id)
    expect(file(gone.id).missing).toBe(false)
  })

  it('外部重命名目录后文件跟随，空的旧目录行被清理', async () => {
    const id = await newProject()
    const item = await importOne(id, '设计资料', 'a.md')
    await rename(join(root, '示例项目', '设计资料'), join(root, '示例项目', '图纸'))
    await sync.scanAll()
    expect(file(item.id).relPath).toBe('图纸/a.md')
    expect(files.listTree(id).folders.map((f) => f.name)).not.toContain('设计资料')
  })

  it('项目目录整体缺失时只标记缺失，不删目录行', async () => {
    const id = await newProject()
    const item = await importOne(id, '设计资料', 'a.md')
    await rename(join(root, '示例项目'), join(dir, 'elsewhere'))
    await sync.scanAll()
    expect(file(item.id).missing).toBe(true)
    expect(files.listTree(id).folders).toHaveLength(4)
  })

  it('监听器在外部改动后回调，stop 后不再回调', async () => {
    const id = await newProject()
    const item = await importOne(id, '设计资料', 'a.md')
    let calls = 0
    let notify = (): void => {}
    const changed = new Promise<void>((resolve) => (notify = resolve))
    sync.onChanged = () => {
      calls++
      notify()
    }
    sync.start(root)
    const base = join(root, '示例项目', '设计资料')
    await rename(join(base, 'a.md'), join(base, 'w.md'))
    await changed
    expect(file(item.id).name).toBe('w.md')

    sync.stop()
    const seen = calls
    await writeFile(join(base, 'late.md'), 'x')
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(calls).toBe(seen)
  })
})

describe('切换文件根目录', () => {
  it('move-files 复制全部项目目录并刷新索引', async () => {
    const id = await newProject()
    const item = await importOne(id, '设计资料', 'a.md')
    await newProject('另一个')
    const next = join(dir, 'next')
    await storage.changeFileRoot(next, 'move-files')

    expect(settings.getAll().fileRoot).toBe(next)
    expect((await readdir(next)).sort()).toEqual(['另一个', '示例项目'].sort())
    expect(storage.resolveAbsolutePath(item.id)).toBe(join(next, '示例项目', '设计资料', 'a.md'))
    expect(file(item.id).missing).toBe(false)
    const row = manager.db.prepare('SELECT fs_identity FROM project_files WHERE id=?').get(item.id)
    expect(row?.fs_identity).toBe(await computeFsIdentity(storage.resolveAbsolutePath(item.id)))
  })

  it('move-files 遇目标冲突或嵌套目录时保持原状', async () => {
    await newProject()
    await newProject('另一个')
    const next = join(dir, 'next')
    await mkdir(join(next, '另一个'), { recursive: true })
    await writeFile(join(next, '另一个', 'keep.txt'), 'x')
    await expect(storage.changeFileRoot(next, 'move-files')).rejects.toThrow()
    await expect(storage.changeFileRoot(join(root, 'inner'), 'move-files')).rejects.toThrow()
    await expect(storage.changeFileRoot('relative/path', 'switch-only')).rejects.toThrow()
    expect(settings.getAll().fileRoot).toBe(root)
    expect(existsSync(join(next, '示例项目'))).toBe(false)
    expect(existsSync(join(next, '另一个', 'keep.txt'))).toBe(true)
  })

  it('switch-only 仅切换并重新扫描', async () => {
    const id = await newProject()
    const item = await importOne(id, '设计资料', 'a.md')
    const next = join(dir, 'empty')
    await storage.changeFileRoot(next, 'switch-only')
    expect(file(item.id).missing).toBe(true)
    await storage.changeFileRoot(root, 'switch-only')
    expect(file(item.id).missing).toBe(false)
  })
})
