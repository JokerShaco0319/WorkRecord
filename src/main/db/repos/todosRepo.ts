import type { PagedResult, QuadrantIndex, TodoArchiveFilter, TodoInput, TodoItem } from '@shared/api'
import { formatDateKey, isDateKey } from '@shared/date'
import type { DbManager } from '../connection'
import type { SQLInputValue } from 'node:sqlite'

const DEFAULT_PAGE_SIZE = 8

const SELECT_SQL = `
SELECT t.*, p.name AS project_name
FROM todos t
LEFT JOIN projects p ON p.id = t.project_id`

interface TodoRow {
  source_record_id: number | null
  completed_date: string | null
  id: number
  project_id: number | null
  project_name: string | null
  quadrant: QuadrantIndex
  content: string
  done: number
  archived: number
  archived_date: string | null
  due_date: string | null
  sort_order: number
  created_at: string
  updated_at: string
}

function toItem(row: TodoRow): TodoItem {
  return {
    id: row.id,
    sourceRecordId: row.source_record_id,
    completedDate: row.completed_date,
    projectId: row.project_id,
    projectName: row.project_name,
    quadrant: row.quadrant,
    content: row.content,
    done: row.done === 1,
    archived: row.archived === 1,
    archivedDate: row.archived_date,
    dueDate: row.due_date,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function checkQuadrant(quadrant: number): void {
  if (![0, 1, 2, 3].includes(quadrant)) throw new Error('象限无效')
}

export class TodosRepo {
  constructor(private readonly dbManager: DbManager) {}

  openForProject(projectId: number): TodoItem[] {
    const rows = this.dbManager.db.prepare(`${SELECT_SQL}
      WHERE t.project_id = ? AND t.archived = 0 AND t.done = 0
      ORDER BY t.quadrant, t.sort_order, t.id`).all(projectId)
    return (rows as unknown as TodoRow[]).map(toItem)
  }

  listActive(): TodoItem[] {
    return this.query('WHERE t.archived = 0 ORDER BY t.quadrant, t.sort_order, t.id')
  }

  /** 页码从 1 开始 */
  listArchived(filter: TodoArchiveFilter = {}): PagedResult<TodoItem> {
    const keyword = filter.keyword?.trim()
    const db = this.dbManager.db
    const where = ['t.archived = 1']
    const args: SQLInputValue[] = []
    if (filter.projectId !== undefined) {
      where.push('t.project_id IS ?')
      args.push(filter.projectId)
    }
    if (filter.quadrant !== undefined) {
      where.push('t.quadrant = ?')
      args.push(filter.quadrant)
    }
    if (filter.month) {
      where.push('substr(t.archived_date, 1, 7) = ?')
      args.push(filter.month)
    }
    if (keyword) {
      where.push('(wr_contains(t.content, ?) OR t.project_id IN (SELECT id FROM projects WHERE wr_contains(name, ?)))')
      args.push(keyword.toLowerCase(), keyword.toLowerCase())
    }
    const sql = where.join(' AND ')
    const order = 't.archived_date DESC, t.updated_at DESC, t.id DESC'
    const total = Number(db.prepare('SELECT count(*) AS n FROM todos t WHERE ' + sql).get(...args)?.n)
    const pageSize = Math.max(1, Math.trunc(filter.pageSize ?? DEFAULT_PAGE_SIZE))
    let page = Math.max(1, Math.trunc(filter.page ?? 1))
    if (filter.focusId !== undefined) {
      const row = db.prepare(`SELECT pos FROM (
        SELECT t.id, row_number() OVER (ORDER BY ${order}) AS pos FROM todos t WHERE ${sql}
      ) WHERE id = ?`).get(...args, filter.focusId)
      if (row) page = Math.ceil(Number(row.pos) / pageSize)
    }
    const rows = db.prepare(`${SELECT_SQL} WHERE ${sql} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(...args, pageSize, (page - 1) * pageSize) as unknown as TodoRow[]
    return { items: rows.map(toItem), total, page, pageSize }
  }

  listArchiveMonths(): string[] {
    return this.dbManager.db
      .prepare(
        `SELECT DISTINCT substr(archived_date, 1, 7) AS month FROM todos
         WHERE archived = 1 AND archived_date IS NOT NULL ORDER BY month DESC`
      )
      .all()
      .map((row) => String(row.month))
  }

  bySource(id: number): TodoItem | null {
    const row = this.dbManager.db.prepare(`${SELECT_SQL} WHERE t.source_record_id = ?`).get(id)
    return row ? toItem(row as unknown as TodoRow) : null
  }

  create(input: TodoInput): TodoItem {
    return this.dbManager.transaction((db) => {
      const content = this.checkInput(input)
      if (input.sourceRecordId != null) {
        if (!db.prepare('SELECT 1 FROM active_work_records WHERE id = ?').get(input.sourceRecordId)) {
          throw new Error('来源记录已不存在')
        }
        if (this.bySource(input.sourceRecordId)) throw new Error('该记录已转为待办，请打开已有待办')
      }
      const now = new Date().toISOString()
      const { lastInsertRowid } = db
        .prepare(
          `INSERT INTO todos(source_record_id, project_id, quadrant, content, due_date, sort_order, created_at, updated_at)
           VALUES(?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.sourceRecordId ?? null,
          input.projectId,
          input.quadrant,
          content,
          input.dueDate ?? null,
          this.nextSortOrder(input.quadrant),
          now,
          now
        )
      return this.get(Number(lastInsertRowid))
    })
  }

  update(id: number, input: TodoInput): TodoItem {
    return this.dbManager.transaction((db) => {
      const current = this.get(id)
      const content = this.checkInput(input)
      db.prepare(
        `UPDATE todos SET project_id = ?, quadrant = ?, content = ?, due_date = ?, sort_order = ?,
           updated_at = ? WHERE id = ?`
      ).run(
        input.projectId,
        input.quadrant,
        content,
        input.dueDate === undefined ? current.dueDate : input.dueDate,
        input.quadrant === current.quadrant ? current.sortOrder : this.nextSortOrder(input.quadrant),
        new Date().toISOString(),
        id
      )
      return this.get(id)
    })
  }

  toggle(id: number, done: boolean, today = formatDateKey(new Date())): TodoItem {
    if (!isDateKey(today)) throw new Error('日期格式无效')
    const current = this.get(id)
    if (current.done === done) return current
    return this.set(id, 'done = ?, completed_date = ?, keep_visible = 0', done ? 1 : 0, done ? today : null)
  }

  autoArchive(today: string): number {
    if (!isDateKey(today)) throw new Error('日期格式无效')
    const result = this.dbManager.db.prepare(
      `UPDATE todos SET archived = 1, archived_date = ?, updated_at = ?
       WHERE archived = 0 AND done = 1 AND keep_visible = 0 AND completed_date < ?`
    ).run(today, new Date().toISOString(), today)
    return Number(result.changes)
  }

  setArchived(ids: number[], archived: boolean, today: string): void {
    this.dbManager.transaction(() => {
      for (const id of new Set(ids)) {
        const item = this.get(id)
        if (item.archived === archived) continue
        if (archived) {
          if (!item.done) throw new Error('批量归档仅适用于已完成的待办')
          this.archive(id, today)
        } else this.restore(id)
      }
    })
  }

  moveQuadrant(id: number, quadrant: QuadrantIndex): TodoItem {
    checkQuadrant(quadrant)
    return this.dbManager.transaction(() => {
      if (this.get(id).quadrant === quadrant) return this.get(id)
      return this.set(id, 'quadrant = ?, sort_order = ?', quadrant, this.nextSortOrder(quadrant))
    })
  }

  archive(id: number, today: string): TodoItem {
    if (!isDateKey(today)) throw new Error('日期格式无效')
    return this.set(id, 'archived = 1, archived_date = ?', today)
  }

  restore(id: number): TodoItem {
    return this.dbManager.transaction(() => {
      const { quadrant } = this.get(id)
      return this.set(
        id,
        'archived = 0, archived_date = NULL, keep_visible = 1, sort_order = ?',
        this.nextSortOrder(quadrant)
      )
    })
  }

  remove(id: number): void {
    const { changes } = this.dbManager.db.prepare('DELETE FROM todos WHERE id = ?').run(id)
    if (!changes) throw new Error('待办不存在')
  }

  private query(tail: string): TodoItem[] {
    const rows = this.dbManager.db.prepare(`${SELECT_SQL} ${tail}`).all() as unknown as TodoRow[]
    return rows.map(toItem)
  }

  get(id: number): TodoItem {
    const row = this.dbManager.db.prepare(`${SELECT_SQL} WHERE t.id = ?`).get(id) as unknown as
      | TodoRow
      | undefined
    if (!row) throw new Error('待办不存在')
    return toItem(row)
  }

  private set(id: number, assignments: string, ...values: (string | number | null)[]): TodoItem {
    this.dbManager.db
      .prepare(`UPDATE todos SET ${assignments}, updated_at = ? WHERE id = ?`)
      .run(...values, new Date().toISOString(), id)
    return this.get(id)
  }

  private nextSortOrder(quadrant: QuadrantIndex): number {
    const row = this.dbManager.db
      .prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM todos WHERE quadrant = ?')
      .get(quadrant)
    return Number(row?.next)
  }

  private checkInput(input: TodoInput): string {
    const content = input.content.trim()
    if (!content) throw new Error('待办内容不能为空')
    checkQuadrant(input.quadrant)
    if (input.dueDate && !isDateKey(input.dueDate)) throw new Error('截止日期格式无效')
    if (
      input.projectId !== null &&
      !this.dbManager.db.prepare('SELECT 1 AS found FROM projects WHERE id = ?').get(input.projectId)
    ) {
      throw new Error('项目不存在')
    }
    return content
  }
}
