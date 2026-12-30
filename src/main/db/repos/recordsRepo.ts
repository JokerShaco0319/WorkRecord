import type { SQLInputValue } from 'node:sqlite'
import type { RecordFileRef, WorkRecordFilter, WorkRecordInput, WorkRecordItem } from '@shared/api'
import { formatTimeHm, isDateKey } from '@shared/date'
import type { DbManager } from '../connection'
import { includesText, ProjectsRepo } from './projectsRepo'

const LABEL_PATTERN = /#([^\s#，。；、,;]+)/g

export function extractLabels(content: string): string[] {
  return [...new Set(Array.from(content.matchAll(LABEL_PATTERN), (match) => match[1]))]
}

export type RecordListFilter = Omit<WorkRecordFilter, 'projectId'> & {
  /** 省略表示全部项目，null 或 'unassigned' 表示仅未归属项目 */
  projectId?: number | null | 'unassigned'
}

interface RecordRow {
  id: number
  project_id: number | null
  project_name: string | null
  work_date: string
  work_time: string
  kind: string
  progress: number | null
  content: string
  created_at: string
  updated_at: string
}

const SELECT_SQL = `
SELECT r.id, r.project_id, p.name AS project_name, r.work_date, r.work_time, r.kind, r.progress,
  r.content, r.created_at, r.updated_at
FROM work_records r
LEFT JOIN projects p ON p.id = r.project_id`

function checkProgress(progress: number | null): number | null {
  if (progress === null) return null
  if (!Number.isInteger(progress) || progress < 0 || progress > 100) {
    throw new Error('进度必须是 0 到 100 的整数')
  }
  return progress
}

function groupById<T>(pairs: [number, T][]): Map<number, T[]> {
  const groups = new Map<number, T[]>()
  for (const [id, value] of pairs) {
    const list = groups.get(id)
    if (list) list.push(value)
    else groups.set(id, [value])
  }
  return groups
}

/** 附件的磁盘导入（input.attachmentPaths）由文件层完成后通过 attachFiles 关联 */
export class RecordsRepo {
  constructor(private readonly dbManager: DbManager) {}

  list(filter: RecordListFilter = {}): WorkRecordItem[] {
    const where: string[] = []
    const params: SQLInputValue[] = []
    const add = (clause: string, ...values: SQLInputValue[]): void => {
      where.push(clause)
      params.push(...values)
    }

    if (filter.projectId === null || filter.projectId === 'unassigned') add('r.project_id IS NULL')
    else if (filter.projectId !== undefined) add('r.project_id = ?', filter.projectId)
    if (filter.dateFrom) add('r.work_date >= ?', filter.dateFrom)
    if (filter.dateTo) add('r.work_date <= ?', filter.dateTo)
    if (filter.kind !== undefined) add('r.kind = ?', filter.kind)
    if (filter.hasFiles !== undefined) {
      const exists = 'EXISTS (SELECT 1 FROM record_files rf WHERE rf.record_id = r.id)'
      add(filter.hasFiles ? exists : 'NOT ' + exists)
    }
    if (filter.label) {
      add(
        `EXISTS (SELECT 1 FROM record_labels rl JOIN work_labels wl ON wl.id = rl.label_id
          WHERE rl.record_id = r.id AND wl.name = ?)`,
        filter.label
      )
    }

    const keyword = filter.keyword?.trim()
    let sql = SELECT_SQL
    if (where.length > 0) sql += ` WHERE ${where.join(' AND ')}`
    sql += ' ORDER BY r.work_date DESC, r.work_time DESC, r.id DESC'
    // 有关键词时需先匹配再截断
    if (!keyword && filter.limit !== undefined) {
      sql += ' LIMIT ?'
      params.push(filter.limit)
    }

    let rows = this.dbManager.db.prepare(sql).all(...params) as unknown as RecordRow[]
    const labels = this.labelsOf(rows.map((row) => row.id))
    if (keyword) {
      rows = rows.filter(
        (row) =>
          includesText(row.content, keyword) ||
          includesText(row.project_name, keyword) ||
          (labels.get(row.id) ?? []).some((label) => includesText(label, keyword))
      )
      if (filter.limit !== undefined) rows = rows.slice(0, filter.limit)
    }
    return this.hydrate(rows, labels)
  }

  getById(id: number): WorkRecordItem | null {
    const row = this.dbManager.db.prepare(`${SELECT_SQL} WHERE r.id = ?`).get(id) as unknown as
      | RecordRow
      | undefined
    return row ? this.hydrate([row], this.labelsOf([id]))[0] : null
  }

  create(input: WorkRecordInput): WorkRecordItem {
    return this.dbManager.transaction((db) => {
      const content = this.checkContent(input.content)
      const now = new Date()
      const { lastInsertRowid } = db
        .prepare(
          `INSERT INTO work_records(project_id, work_date, work_time, kind, progress, content, created_at, updated_at)
           VALUES(?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          this.resolveProjectId(input),
          this.checkDate(input.date),
          this.checkTime(input.time ?? formatTimeHm(now)),
          input.kind?.trim() ?? '',
          checkProgress(input.progress ?? null),
          content,
          now.toISOString(),
          now.toISOString()
        )
      const id = Number(lastInsertRowid)
      this.syncLabels(id, [...extractLabels(content), ...(input.labels ?? [])])
      if (input.fileIds) this.insertFiles(id, input.fileIds)
      return this.require(id)
    })
  }

  update(id: number, input: WorkRecordInput): WorkRecordItem {
    return this.dbManager.transaction((db) => {
      const current = this.require(id)
      const content = this.checkContent(input.content)
      db.prepare(
        `UPDATE work_records SET project_id = ?, work_date = ?, work_time = ?, kind = ?, progress = ?,
           content = ?, updated_at = ? WHERE id = ?`
      ).run(
        this.resolveProjectId(input),
        this.checkDate(input.date),
        this.checkTime(input.time ?? current.time),
        input.kind?.trim() ?? current.kind,
        checkProgress(input.progress === undefined ? current.progress : input.progress),
        content,
        new Date().toISOString(),
        id
      )
      // 省略 labels 时保留此前并非来自正文的额外标签
      const fromOldContent = new Set(extractLabels(current.content))
      const extra = input.labels ?? current.labels.filter((label) => !fromOldContent.has(label))
      this.syncLabels(id, [...extractLabels(content), ...extra])
      if (input.fileIds) {
        db.prepare('DELETE FROM record_files WHERE record_id = ?').run(id)
        this.insertFiles(id, input.fileIds)
      }
      return this.require(id)
    })
  }

  remove(id: number): void {
    const { changes } = this.dbManager.db.prepare('DELETE FROM work_records WHERE id = ?').run(id)
    if (!changes) throw new Error('工作记录不存在')
  }

  listLabels(): string[] {
    return this.dbManager.db
      .prepare('SELECT name FROM work_labels ORDER BY id')
      .all()
      .map((row) => String(row.name))
  }

  /** 返回标签 id，不存在则新建 */
  ensureLabel(name: string): number {
    const label = name.trim().replace(/^#/, '')
    if (!label) throw new Error('标签名称不能为空')
    const db = this.dbManager.db
    db.prepare('INSERT OR IGNORE INTO work_labels(name, created_at) VALUES(?, ?)').run(
      label,
      new Date().toISOString()
    )
    return Number(db.prepare('SELECT id FROM work_labels WHERE name = ?').get(label)?.id)
  }

  attachFiles(recordId: number, fileIds: number[]): WorkRecordItem {
    return this.dbManager.transaction(() => {
      this.require(recordId)
      this.insertFiles(recordId, fileIds)
      this.touch(recordId)
      return this.require(recordId)
    })
  }

  detachFile(recordId: number, fileId: number): WorkRecordItem {
    return this.dbManager.transaction((db) => {
      this.require(recordId)
      db.prepare('DELETE FROM record_files WHERE record_id = ? AND file_id = ?').run(recordId, fileId)
      this.touch(recordId)
      return this.require(recordId)
    })
  }

  private require(id: number): WorkRecordItem {
    const record = this.getById(id)
    if (!record) throw new Error('工作记录不存在')
    return record
  }

  private touch(id: number): void {
    this.dbManager.db
      .prepare('UPDATE work_records SET updated_at = ? WHERE id = ?')
      .run(new Date().toISOString(), id)
  }

  private checkContent(raw: string): string {
    const content = raw.trim()
    if (!content) throw new Error('记录内容不能为空')
    return content
  }

  private checkDate(date: string): string {
    if (!isDateKey(date)) throw new Error('日期格式无效')
    return date
  }

  private checkTime(time: string): string {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('时间格式无效')
    return time
  }

  private resolveProjectId(input: WorkRecordInput): number | null {
    const projects = new ProjectsRepo(this.dbManager)
    if (input.projectId !== null) {
      if (!projects.getById(input.projectId)) throw new Error('项目不存在')
      return input.projectId
    }
    const name = input.projectName?.trim()
    if (!name) return null
    return (projects.getByName(name) ?? projects.create({ name })).id
  }

  private syncLabels(recordId: number, names: string[]): void {
    const db = this.dbManager.db
    db.prepare('DELETE FROM record_labels WHERE record_id = ?').run(recordId)
    const insert = db.prepare('INSERT OR IGNORE INTO record_labels(record_id, label_id) VALUES(?, ?)')
    for (const name of names) {
      if (name.trim()) insert.run(recordId, this.ensureLabel(name))
    }
  }

  private insertFiles(recordId: number, fileIds: number[]): void {
    const db = this.dbManager.db
    const exists = db.prepare('SELECT 1 AS found FROM project_files WHERE id = ?')
    const insert = db.prepare('INSERT OR IGNORE INTO record_files(record_id, file_id) VALUES(?, ?)')
    for (const fileId of fileIds) {
      if (!exists.get(fileId)) throw new Error('关联的文件不存在')
      insert.run(recordId, fileId)
    }
  }

  private labelsOf(recordIds: number[]): Map<number, string[]> {
    const rows = this.dbManager.db
      .prepare(
        `SELECT rl.record_id, wl.name FROM record_labels rl JOIN work_labels wl ON wl.id = rl.label_id
         WHERE rl.record_id IN (SELECT value FROM json_each(?)) ORDER BY wl.id`
      )
      .all(JSON.stringify(recordIds))
    return groupById(rows.map((row) => [Number(row.record_id), String(row.name)]))
  }

  private filesOf(recordIds: number[]): Map<number, RecordFileRef[]> {
    const rows = this.dbManager.db
      .prepare(
        `SELECT rf.record_id, f.id, f.project_id, p.name AS project_name, f.name, f.rel_path, f.missing
         FROM record_files rf
         JOIN project_files f ON f.id = rf.file_id
         JOIN projects p ON p.id = f.project_id
         WHERE rf.record_id IN (SELECT value FROM json_each(?)) ORDER BY f.id`
      )
      .all(JSON.stringify(recordIds))
    return groupById(
      rows.map((row) => [
        Number(row.record_id),
        {
          id: Number(row.id),
          projectId: Number(row.project_id),
          projectName: String(row.project_name),
          name: String(row.name),
          relPath: String(row.rel_path),
          missing: row.missing === 1
        }
      ])
    )
  }

  private hydrate(rows: RecordRow[], labels: Map<number, string[]>): WorkRecordItem[] {
    const files = this.filesOf(rows.map((row) => row.id))
    return rows.map((row) => ({
      id: row.id,
      projectId: row.project_id,
      projectName: row.project_name,
      date: row.work_date,
      time: row.work_time,
      kind: row.kind,
      progress: row.progress,
      content: row.content,
      labels: labels.get(row.id) ?? [],
      files: files.get(row.id) ?? [],
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }))
  }
}
