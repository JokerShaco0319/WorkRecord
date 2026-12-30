import type { SQLInputValue } from 'node:sqlite'
import type { TrashKey, TrashedRecord, RecordFileRef, WorkRecordFilter, WorkRecordInput, WorkRecordItem } from '@shared/api'
import { formatTimeHm, isDateKey } from '@shared/date'
import type { DbManager } from '../connection'
import { extractLabels, mappedKind, recordLabels } from '@shared/labelKind'
import { LabelsRepo } from './labelsRepo'
import { includesText, ProjectsRepo } from './projectsRepo'

const RETENTION_MS = 30 * 86400000

export { extractLabels } from '@shared/labelKind'

export type RecordListFilter = Omit<WorkRecordFilter, 'projectId'> & {
  /** 省略表示全部项目，null 或 'unassigned' 表示仅未归属项目 */
  tagsOnly?: boolean
  projectId?: number | null | 'unassigned'
}

type LabelRef = { name: string; color: string }

interface RecordRow {
  id: number
  project_id: number | null
  project_name: string | null
  work_date: string
  work_time: string
  kind: string
  auto_kind: number
  progress: number | null
  content: string
  created_at: string
  updated_at: string
}

const SELECT_SQL = `
SELECT r.id, r.project_id, p.name AS project_name, r.work_date, r.work_time, r.kind, r.auto_kind, r.progress,
  r.content, r.created_at, r.updated_at
FROM active_work_records r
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

  history(filter: WorkRecordFilter & { projectId: number; month?: string }) {
    const db = this.dbManager.db
    const labels = db.prepare(`
      SELECT DISTINCT wl.name FROM active_work_records r
      JOIN record_labels rl ON rl.record_id = r.id JOIN work_labels wl ON wl.id = rl.label_id
      WHERE r.project_id = ? ORDER BY wl.name
    `).all(filter.projectId).map(row => String(row.name))
    const kinds = db.prepare(
      'SELECT DISTINCT kind FROM active_work_records WHERE project_id = ? ORDER BY kind'
    ).all(filter.projectId).map(row => String(row.kind))

    const { where, params } = this.conditions(filter)
    const keyword = filter.keyword?.trim()
    if (keyword) {
      where.push(`(instr(lower(r.content), lower(?)) OR EXISTS (
        SELECT 1 FROM record_labels rl JOIN work_labels wl ON wl.id = rl.label_id
        WHERE rl.record_id = r.id AND instr(lower(wl.name), lower(?))
      ))`)
      params.push(keyword, keyword)
    }
    const months = db.prepare(`
      SELECT substr(r.work_date,1,7) AS month, count(*) AS count, max(r.work_date) AS latest
      FROM active_work_records r WHERE ${where.join(' AND ')}
      GROUP BY month ORDER BY month DESC
    `).all(...params).map(row => ({
      month: String(row.month), count: Number(row.count), latest: String(row.latest)
    }))
    const month = filter.month || months[0]?.month
    if (!month || !months.some(item => item.month === month)) {
      return { months, labels, kinds, records: [] }
    }
    const rows = db.prepare(`${SELECT_SQL}
      WHERE ${where.join(' AND ')} AND r.work_date BETWEEN ? AND ?
      ORDER BY r.work_date DESC, r.work_time DESC, r.id DESC
    `).all(...params, month + '-01', month + '-31') as unknown as RecordRow[]
    return { months, labels, kinds, records: this.hydrate(rows, this.labelsOf(rows.map(r => r.id))) }
  }

  private conditions(filter: RecordListFilter) {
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

    return { where, params }
  }

  list(filter: RecordListFilter = {}): WorkRecordItem[] {
    const { where, params } = this.conditions(filter)
    if (filter.tagsOnly) {
      const ids = this.dbManager.db.prepare('SELECT id, name FROM work_labels').all()
        .filter(row => includesText(String(row.name), filter.keyword ?? '')).map(row => row.id)
      if (!ids.length) return []
      where.push(`EXISTS (SELECT 1 FROM record_labels t WHERE t.record_id = r.id
        AND t.label_id IN (SELECT value FROM json_each(?)))`)
      params.push(JSON.stringify(ids))
    }
    const keyword = filter.tagsOnly ? '' : filter.keyword?.trim()
    if (keyword) {
      // 先按编号匹配项目及标签，仅为最终命中页读取标签、附件和正文。
      const contentMatch = /[\p{Cased}]/u.test(keyword) ? 'wr_contains(r.content, ?)' : 'instr(r.content, ?)'
      where.push(`(${contentMatch}
        OR r.project_id IN (SELECT id FROM projects WHERE wr_contains(name, ?))
        OR r.id IN (SELECT record_id FROM record_labels WHERE label_id IN (SELECT id FROM work_labels WHERE wr_contains(name, ?))))`)
      const term = keyword.toLowerCase()
      params.push(term, term, term)
    }
    let sql = SELECT_SQL
    if (where.length > 0) sql += ` WHERE ${where.join(' AND ')}`
    sql += ' ORDER BY r.work_date DESC, r.work_time DESC, r.id DESC'
    if (filter.limit !== undefined) {
      sql += ' LIMIT ?'
      params.push(filter.limit)
    }
    const rows = this.dbManager.db.prepare(sql).all(...params) as unknown as RecordRow[]
    return this.hydrate(rows, this.labelsOf(rows.map(row => row.id)))
  }

  linkedToFile(fileId: number): WorkRecordItem[] {
    const rows = this.dbManager.db.prepare(`${SELECT_SQL}
      WHERE r.id IN (SELECT record_id FROM record_files WHERE file_id = ?)
      ORDER BY r.work_date DESC, r.work_time DESC, r.id DESC`).all(fileId) as unknown as RecordRow[]
    return this.hydrate(rows, this.labelsOf(rows.map(row => row.id)))
  }

  linkCandidates(fileId: number, dailyName: string, keyword: string, page: number) {
    const db = this.dbManager.db
    const file = db.prepare(`SELECT f.project_id, p.name FROM project_files f
      JOIN projects p ON p.id = f.project_id WHERE f.id = ?`).get(fileId)
    if (!file) throw new Error('文件不存在')
    const args: SQLInputValue[] = [Number(file.project_id), fileId]
    // 已有关联可能来自其他项目，也应允许解除；无归属记录通过日常资料选择。
    let where = `(r.project_id = ? ${file.name === dailyName ? 'OR r.project_id IS NULL' : ''}
      OR r.id IN (SELECT record_id FROM record_files WHERE file_id = ?))`
    if (keyword.trim()) {
      where += " AND wr_contains(r.work_date || ' ' || r.content, ?)"
      args.push(keyword.trim().toLowerCase())
    }
    const total = Number(db.prepare('SELECT COUNT(*) AS n FROM active_work_records r WHERE ' + where).get(...args)?.n)
    const pageSize = 50
    const current = Math.max(1, Math.min(page, Math.ceil(total / pageSize)))
    const rows = db.prepare(`${SELECT_SQL} WHERE ${where}
      ORDER BY r.work_date DESC, r.work_time DESC, r.id DESC LIMIT ? OFFSET ?`)
      .all(...args, pageSize, (current - 1) * pageSize) as unknown as RecordRow[]
    return { total, pageSize, page: current, items: this.hydrate(rows, this.labelsOf(rows.map(row => row.id))) }
  }

  getById(id: number): WorkRecordItem | null {
    const row = this.dbManager.db.prepare(`${SELECT_SQL} WHERE r.id = ?`).get(id) as unknown as
      | RecordRow
      | undefined
    return row ? this.hydrate([row], this.labelsOf([id]))[0] : null
  }

  private inferKind(names: string[]): string {
    if (!names.length) return ''
    const rows = this.dbManager.db.prepare(`
      SELECT name, work_kind FROM work_labels
      WHERE name IN (SELECT value FROM json_each(?)) AND work_kind <> ''
    `).all(JSON.stringify(names))
    return mappedKind(names, new Map(rows.map(row => [String(row.name), String(row.work_kind)])))
  }

  create(input: WorkRecordInput): WorkRecordItem {
    return this.dbManager.transaction((db) => {
      const content = this.checkContent(input.content)
      const names = recordLabels(content, input.labels)
      const auto = input.autoKind ?? (input.kind === undefined)
      const now = new Date()
      const { lastInsertRowid } = db
        .prepare(
          `INSERT INTO work_records(project_id, work_date, work_time, kind, auto_kind, progress, content, created_at, updated_at)
           VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          this.resolveProjectId(input),
          this.checkDate(input.date),
          this.checkTime(input.time ?? formatTimeHm(now)),
          auto ? this.inferKind(names) : (input.kind?.trim() ?? ''),
          auto ? 1 : 0,
          checkProgress(input.progress ?? null),
          content,
          now.toISOString(),
          now.toISOString()
        )
      const id = Number(lastInsertRowid)
      this.syncLabels(id, names)
      if (input.fileIds) this.insertFiles(id, input.fileIds)
      return this.require(id)
    })
  }

  update(id: number, input: WorkRecordInput): WorkRecordItem {
    return this.dbManager.transaction((db) => {
      const current = this.require(id)
      const content = this.checkContent(input.content)
      const original = extractLabels(current.content)
      const extra = current.labels.filter(label => !original.includes(label))
      const names = recordLabels(content, input.labels ?? extra)
      const auto = input.autoKind ?? (input.kind === undefined && current.autoKind)
      const changed = JSON.stringify(names) !== JSON.stringify([...original, ...extra])
      // 移动项目、编辑日期等不应按后来调整的映射重算历史分类。
      const kind = auto
        ? (changed || !current.autoKind ? this.inferKind(names) : current.kind)
        : (input.kind?.trim() ?? current.kind)
      db.prepare(
        `UPDATE work_records SET project_id = ?, work_date = ?, work_time = ?, kind = ?, auto_kind = ?, progress = ?,
           content = ?, updated_at = ? WHERE id = ?`
      ).run(
        this.resolveProjectId(input),
        this.checkDate(input.date),
        this.checkTime(input.time ?? current.time),
        kind,
        auto ? 1 : 0,
        checkProgress(input.progress === undefined ? current.progress : input.progress),
        content,
        new Date().toISOString(),
        id
      )
      this.syncLabels(id, names)
      if (input.fileIds) {
        db.prepare('DELETE FROM record_files WHERE record_id = ?').run(id)
        this.insertFiles(id, input.fileIds)
      }
      return this.require(id)
    })
  }

  remove(id: number): TrashKey {
    const deletedAt = Date.now()
    const { changes } = this.dbManager.db.prepare(
      'UPDATE work_records SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL'
    ).run(deletedAt, id)
    if (!changes) throw new Error('工作记录不存在')
    return { id, deletedAt }
  }

  purgeExpired(): void {
    this.dbManager.db.prepare('DELETE FROM work_records WHERE deleted_at <= ?')
      .run(Date.now() - RETENTION_MS)
  }

  trash(): TrashedRecord[] {
    this.purgeExpired()
    return this.dbManager.db.prepare(`
      SELECT r.id, r.work_date, r.content, p.name, r.deleted_at
      FROM work_records r LEFT JOIN projects p ON p.id = r.project_id
      WHERE r.deleted_at IS NOT NULL ORDER BY r.deleted_at DESC, r.id DESC
    `).all().map(row => ({
      id: Number(row.id), date: String(row.work_date), content: String(row.content),
      projectName: row.name === null ? null : String(row.name),
      deletedAt: Number(row.deleted_at), expiresAt: Number(row.deleted_at) + RETENTION_MS
    }))
  }

  restore({ id, deletedAt }: TrashKey): void {
    const { changes } = this.dbManager.db.prepare(
      'UPDATE work_records SET deleted_at = NULL WHERE id = ? AND deleted_at = ? AND deleted_at > ?'
    ).run(id, deletedAt, Date.now() - RETENTION_MS)
    if (!changes) throw new Error('记录已恢复、已过期或已被清理')
  }

  // 只删除确认时的快照，避免误删之后新移入的记录。
  purge(keys: TrashKey[]): void {
    this.dbManager.transaction(db => {
      const remove = db.prepare('DELETE FROM work_records WHERE id = ? AND deleted_at = ?')
      for (const { id, deletedAt } of keys) {
        if (!remove.run(id, deletedAt).changes) throw new Error('回收站已变化，请刷新后重试')
      }
    })
  }

  inTrash(id: number): boolean {
    return !!this.dbManager.db.prepare(
      'SELECT 1 FROM work_records WHERE id = ? AND deleted_at IS NOT NULL'
    ).get(id)
  }

  listLabels(): string[] {
    return new LabelsRepo(this.dbManager).list().map(label => label.name)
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
      if (insert.run(recordId, fileId).changes) {
        db.prepare('UPDATE project_files SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), fileId)
      }
    }
  }

  private labelsOf(recordIds: number[]): Map<number, LabelRef[]> {
    const rows = this.dbManager.db
      .prepare(
        `SELECT rl.record_id, wl.name, wl.color FROM record_labels rl JOIN work_labels wl ON wl.id = rl.label_id
         WHERE rl.record_id IN (SELECT value FROM json_each(?)) ORDER BY wl.id`
      )
      .all(JSON.stringify(recordIds))
    return groupById(rows.map((row) => [Number(row.record_id), { name: String(row.name), color: String(row.color) }]))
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

  private hydrate(rows: RecordRow[], labels: Map<number, LabelRef[]>): WorkRecordItem[] {
    const files = this.filesOf(rows.map((row) => row.id))
    return rows.map((row) => ({
      id: row.id,
      projectId: row.project_id,
      projectName: row.project_name,
      date: row.work_date,
      time: row.work_time,
      kind: row.kind,
      autoKind: row.auto_kind === 1,
      progress: row.progress,
      content: row.content,
      labels: (labels.get(row.id) ?? []).map(label => label.name),
      labelColors: Object.fromEntries((labels.get(row.id) ?? []).filter(l => l.color).map(l => [l.name, l.color])),
      files: files.get(row.id) ?? [],
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }))
  }
}
