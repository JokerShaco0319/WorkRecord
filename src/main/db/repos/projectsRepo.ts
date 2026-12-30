import type {
  ProjectInput,
  ProjectListFilter,
  ProjectOverview,
  ProjectStatus,
  ProjectSummary
} from '@shared/api'
import type { DbManager } from '../connection'
import { RecordsRepo } from './recordsRepo'
import { TodosRepo } from './todosRepo'

/** 忽略大小写的子串匹配；在 JS 中完成以支持非 ASCII 字母且无需转义 LIKE 通配符 */
export function includesText(value: string | null | undefined, keyword: string): boolean {
  return !!value && value.toLowerCase().includes(keyword.toLowerCase())
}

/** 单行摘要；给出关键词时截取其附近内容 */
export function excerpt(text: string, keyword = '', maxLength = 80): string {
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length <= maxLength) return line
  const hit = keyword ? line.toLowerCase().indexOf(keyword.toLowerCase()) : -1
  const start = Math.max(0, Math.min(hit - 20, line.length - maxLength))
  const prefix = start > 0 ? '…' : ''
  const suffix = start + maxLength < line.length ? '…' : ''
  return `${prefix}${line.slice(start, start + maxLength)}${suffix}`
}

const SUMMARY_SQL = `
SELECT p.id, p.name, p.description, p.status, p.pinned, p.sort_order, p.created_at, p.updated_at,
  (SELECT COUNT(*) FROM active_work_records r WHERE r.project_id = p.id) AS record_count,
  (SELECT COUNT(*) FROM todos t WHERE t.project_id = p.id AND t.done = 0 AND t.archived = 0) AS open_todo_count,
  (SELECT COUNT(*) FROM assets a WHERE a.project_id = p.id) AS asset_count,
  (SELECT COUNT(*) FROM project_files f WHERE f.project_id = p.id) AS file_count,
  l.work_date AS last_work_date, l.content AS last_work_content
FROM projects p
LEFT JOIN active_work_records l ON l.id = (
  SELECT r.id FROM active_work_records r WHERE r.project_id = p.id
  ORDER BY r.work_date DESC, r.work_time DESC, r.id DESC LIMIT 1
)`

interface SummaryRow {
  id: number
  name: string
  description: string
  status: ProjectStatus
  pinned: number
  sort_order: number
  created_at: string
  updated_at: string
  record_count: number
  open_todo_count: number
  asset_count: number
  file_count: number
  last_work_date: string | null
  last_work_content: string | null
}

function toSummary(row: SummaryRow): ProjectSummary {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status,
    pinned: row.pinned === 1,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    recordCount: row.record_count,
    openTodoCount: row.open_todo_count,
    assetCount: row.asset_count,
    fileCount: row.file_count,
    lastWorkDate: row.last_work_date,
    lastWorkSummary: row.last_work_content === null ? null : excerpt(row.last_work_content)
  }
}

function checkStatus(status: ProjectStatus): ProjectStatus {
  if (![0, 1, 2].includes(status)) throw new Error('项目状态无效')
  return status
}

/** 只维护数据库记录；项目目录的创建与改名由文件层负责 */
export class ProjectsRepo {
  constructor(private readonly dbManager: DbManager) {}

  list(filter: ProjectListFilter = {}): ProjectSummary[] {
    // 仅项目管理按活跃度排列，保留其他选择器的原始顺序。
    const order = filter.recentFirst
      ? 'p.status, p.pinned DESC, l.work_date DESC, l.work_time DESC, l.id DESC, p.sort_order, p.id'
      : 'p.sort_order, p.id'
    const rows = this.dbManager.db
      .prepare(`${SUMMARY_SQL} ORDER BY ${order}`)
      .all() as unknown as SummaryRow[]
    const keyword = filter.keyword?.trim()
    return rows
      .filter((row) => filter.status === undefined || row.status === filter.status)
      .filter(
        (row) => !keyword || includesText(row.name, keyword) || includesText(row.description, keyword)
      )
      .map(toSummary)
  }

  getById(id: number): ProjectSummary | null {
    const row = this.dbManager.db.prepare(`${SUMMARY_SQL} WHERE p.id = ?`).get(id) as unknown as
      | SummaryRow
      | undefined
    return row ? toSummary(row) : null
  }

  getByName(name: string): ProjectSummary | null {
    const id = this.findIdByName(name.trim())
    return id === null ? null : this.getById(id)
  }

  create(input: ProjectInput): ProjectSummary {
    return this.dbManager.transaction((db) => {
      const name = this.checkName(input.name)
      const now = new Date().toISOString()
      const { lastInsertRowid } = db
        .prepare(
          `INSERT INTO projects(name, description, status, sort_order, created_at, updated_at)
           VALUES(?, ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM projects), ?, ?)`
        )
        .run(name, input.description?.trim() ?? '', checkStatus(input.status ?? 0), now, now)
      return this.require(Number(lastInsertRowid))
    })
  }

  update(id: number, patch: Partial<ProjectInput>): ProjectSummary {
    return this.dbManager.transaction((db) => {
      const current = this.require(id)
      const name = patch.name === undefined ? current.name : this.checkName(patch.name, id)
      db.prepare(
        'UPDATE projects SET name = ?, description = ?, status = ?, updated_at = ? WHERE id = ?'
      ).run(
        name,
        patch.description?.trim() ?? current.description,
        checkStatus(patch.status ?? current.status),
        new Date().toISOString(),
        id
      )
      return this.require(id)
    })
  }

  setPinned(id: number, pinned: boolean): ProjectSummary {
    this.dbManager.db.prepare('UPDATE projects SET pinned = ? WHERE id = ?').run(pinned ? 1 : 0, id)
    return this.require(id)
  }

  setStatus(id: number, status: ProjectStatus): ProjectSummary {
    return this.update(id, { status })
  }

  getOverview(id: number): ProjectOverview {
    const project = this.require(id)
    return {
      project,
      recentRecords: new RecordsRepo(this.dbManager).list({ projectId: id, limit: 5 }),
      openTodos: new TodosRepo(this.dbManager)
        .openForProject(id)
    }
  }

  private require(id: number): ProjectSummary {
    const project = this.getById(id)
    if (!project) throw new Error('项目不存在')
    return project
  }

  /** SQLite 的 lower() 只处理 ASCII，因此在 JS 中比较 */
  private findIdByName(name: string): number | null {
    const target = name.toLowerCase()
    const row = this.dbManager.db
      .prepare('SELECT id, name FROM projects')
      .all()
      .find((item) => String(item.name).toLowerCase() === target)
    return row ? Number(row.id) : null
  }

  private checkName(raw: string, selfId?: number): string {
    const name = raw.trim()
    if (!name) throw new Error('项目名称不能为空')
    const existing = this.findIdByName(name)
    if (existing !== null && existing !== selfId) throw new Error(`项目「${name}」已存在`)
    return name
  }
}
