import type { FolderNode, ProjectFileItem, ProjectFileTree, WorkRecordItem } from '@shared/api'
import type { DbManager } from '../connection'
import { CatalogRepo } from './catalogRepo'
import { ProjectsRepo } from './projectsRepo'
import { RecordsRepo } from './recordsRepo'

export const ATTACHMENT_FOLDER_NAME = '工作附件'
export const DEFAULT_FOLDERS: readonly string[] = [
  '设计资料',
  '测试与联调',
  '交付归档',
  ATTACHMENT_FOLDER_NAME
]

/** 目录行附带按父链推导出的相对路径 */
export type FolderEntry = Omit<FolderNode, 'children'>

const FILE_SQL = `
SELECT f.id, f.project_id, f.folder_id, f.name, f.rel_path, f.size, f.mtime_ms, f.favorite, f.missing,
  f.created_at, f.updated_at,
  (SELECT json_group_array(t.name) FROM project_file_tags ft JOIN file_tags t ON t.id = ft.tag_id
    WHERE ft.file_id = f.id) AS tags,
  (SELECT COUNT(*) FROM record_files rf JOIN active_work_records wr ON wr.id = rf.record_id WHERE rf.file_id = f.id) AS record_count
FROM project_files f`

function toFile(row: Record<string, unknown>): ProjectFileItem {
  return {
    id: Number(row.id),
    projectId: Number(row.project_id),
    folderId: Number(row.folder_id),
    name: String(row.name),
    relPath: String(row.rel_path),
    size: Number(row.size),
    mtimeMs: Number(row.mtime_ms),
    favorite: row.favorite === 1,
    missing: row.missing === 1,
    tags: (JSON.parse(String(row.tags)) as string[]).sort((a, b) => a.localeCompare(b, 'zh-CN')),
    recordCount: Number(row.record_count),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  }
}

export class FilesRepo {
  constructor(private readonly dbManager: DbManager) {}

  /** 只补齐数据库行，物理目录由 FileStorageService 创建 */
  ensureDefaultFolders(projectId: number): void {
    this.dbManager.transaction((db) => {
      for (const name of DEFAULT_FOLDERS) {
        const roots = this.listFolders(projectId).filter((folder) => folder.parentId === null)
        const found = roots.find((folder) => folder.name === name)
        const isAttachment =
          name === ATTACHMENT_FOLDER_NAME && this.getAttachmentFolder(projectId) === null
        if (!found) this.insertFolder(projectId, null, name, isAttachment)
        else if (isAttachment) {
          db.prepare('UPDATE project_folders SET is_attachment_root = 1 WHERE id = ?').run(found.id)
        }
      }
    })
  }

  insertFolder(
    projectId: number,
    parentId: number | null,
    name: string,
    isAttachmentRoot = false
  ): number {
    const { lastInsertRowid } = this.dbManager.db
      .prepare(
        `INSERT INTO project_folders(project_id, parent_id, name, is_attachment_root, created_at)
         VALUES(?, ?, ?, ?, ?)`
      )
      .run(projectId, parentId, name, isAttachmentRoot ? 1 : 0, new Date().toISOString())
    return Number(lastInsertRowid)
  }

  /** 父目录总是排在子目录之前 */
  listFolders(projectId: number): FolderEntry[] {
    const rows = this.dbManager.db
      .prepare(
        'SELECT id, parent_id, name, is_attachment_root FROM project_folders WHERE project_id = ? ORDER BY id'
      )
      .all(projectId)
    const children = new Map<number | null, typeof rows>()
    for (const row of rows) {
      const parentId = row.parent_id === null ? null : Number(row.parent_id)
      children.set(parentId, [...(children.get(parentId) ?? []), row])
    }
    const result: FolderEntry[] = []
    const visit = (parentId: number | null, prefix: string): void => {
      for (const row of children.get(parentId) ?? []) {
        const entry: FolderEntry = {
          id: Number(row.id),
          projectId,
          parentId,
          name: String(row.name),
          relPath: prefix + String(row.name),
          isAttachmentRoot: row.is_attachment_root === 1
        }
        result.push(entry)
        visit(entry.id, `${entry.relPath}/`)
      }
    }
    visit(null, '')
    return result
  }

  getFolderById(folderId: number): FolderEntry | null {
    const row = this.dbManager.db
      .prepare('SELECT project_id FROM project_folders WHERE id = ?')
      .get(folderId)
    if (!row) return null
    return this.listFolders(Number(row.project_id)).find((folder) => folder.id === folderId) ?? null
  }

  getFolderNode(folderId: number): FolderNode | null {
    const folder = this.getFolderById(folderId)
    if (!folder) return null
    return this.buildTree(this.listFolders(folder.projectId)).get(folderId) ?? null
  }

  getAttachmentFolder(projectId: number): FolderEntry | null {
    return this.listFolders(projectId).find((folder) => folder.isAttachmentRoot) ?? null
  }

  listFiles(projectId: number): ProjectFileItem[] {
    return this.dbManager.db
      .prepare(`${FILE_SQL} WHERE f.project_id = ? ORDER BY f.id`)
      .all(projectId)
      .map(toFile)
  }

  getFileById(fileId: number): ProjectFileItem | null {
    const row = this.dbManager.db.prepare(`${FILE_SQL} WHERE f.id = ?`).get(fileId)
    return row ? toFile(row) : null
  }

  requireFile(fileId: number): ProjectFileItem {
    const file = this.getFileById(fileId)
    if (!file) throw new Error('文件不存在')
    return file
  }

  listTree(projectId: number): ProjectFileTree {
    const project = new ProjectsRepo(this.dbManager).getById(projectId)
    if (!project) throw new Error('项目不存在')
    const folders = this.listFolders(projectId)
    const nodes = this.buildTree(folders)
    return {
      projectId,
      projectName: project.name,
      folders: folders.filter((f) => f.parentId === null).map((f) => nodes.get(f.id)!),
      files: this.listFiles(projectId)
    }
  }

  setFavorite(fileId: number, favorite: boolean): ProjectFileItem {
    this.requireFile(fileId)
    this.dbManager.db
      .prepare('UPDATE project_files SET favorite = ?, updated_at = ? WHERE id = ?')
      .run(favorite ? 1 : 0, new Date().toISOString(), fileId)
    return this.requireFile(fileId)
  }

  setFileTags(fileIds: number[], tagNames: string[], mode: 'replace' | 'append'): void {
    this.dbManager.transaction((db) => {
      const catalog = new CatalogRepo(this.dbManager)
      const tagIds = [...new Set(tagNames.map((name) => name.trim()).filter(Boolean))].map((name) => {
        const found = db.prepare('SELECT id FROM file_tags WHERE name = ?').get(name)
        return found ? Number(found.id) : catalog.saveFileTag(null, name).id
      })
      const insert = db.prepare(
        'INSERT OR IGNORE INTO project_file_tags(file_id, tag_id) VALUES(?, ?)'
      )
      const touch = db.prepare('UPDATE project_files SET updated_at = ? WHERE id = ?')
      for (const fileId of fileIds) {
        this.requireFile(fileId)
        if (mode === 'replace') {
          db.prepare('DELETE FROM project_file_tags WHERE file_id = ?').run(fileId)
        }
        for (const tagId of tagIds) insert.run(fileId, tagId)
        touch.run(new Date().toISOString(), fileId)
      }
    })
  }

  markOpened(fileId: number): void {
    this.dbManager.db.prepare('UPDATE project_files SET updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), fileId)
  }

  listFileRecords(fileId: number): WorkRecordItem[] {
    return new RecordsRepo(this.dbManager).linkedToFile(fileId)
  }

  /** 整体替换文件关联的工作记录 */
  setFileRecords(fileId: number, recordIds: number[]): void {
    this.dbManager.transaction(() => {
      this.requireFile(fileId)
      const records = new RecordsRepo(this.dbManager)
      const current = new Set(this.dbManager.db.prepare(`
        SELECT rf.record_id FROM record_files rf JOIN active_work_records r ON r.id = rf.record_id
        WHERE rf.file_id = ?`).all(fileId).map(row => Number(row.record_id)))
      const next = new Set(recordIds)
      for (const id of next) if (!current.has(id)) records.attachFiles(id, [fileId])
      for (const id of current) if (!next.has(id)) records.detachFile(id, fileId)
    })
  }

  private buildTree(folders: FolderEntry[]): Map<number, FolderNode> {
    const nodes = new Map<number, FolderNode>()
    for (const folder of folders) {
      const node: FolderNode = { ...folder, children: [] }
      nodes.set(node.id, node)
      if (node.parentId !== null) nodes.get(node.parentId)?.children.push(node)
    }
    return nodes
  }
}
