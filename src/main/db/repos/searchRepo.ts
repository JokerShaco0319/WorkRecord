import { parseSearch } from '@shared/searchSyntax'
import type { GlobalSearchHit, ReportKind, SearchLimits } from '@shared/api'
import type { DbManager } from '../connection'
import { excerpt, includesText } from './projectsRepo'
import { RecordsRepo } from './recordsRepo'
import { reportPeriod } from './reportsRepo'

/** 每类默认返回条数 */
const LIMIT = 20

/** 已解锁会话提供的资产明文摘要，不含密码 */
export interface UnlockedAsset {
  id: number
  projectId: number
  projectName: string
  title: string
  ref?: string
  extra?: string
}

export class SearchRepo {
  constructor(private readonly dbManager: DbManager) {}

  query(keyword: string, unlockedAssets: UnlockedAsset[] = [], limits: SearchLimits = {}): GlobalSearchHit[] {
    const { scope, text: term } = parseSearch(keyword)
    if ((!term && scope === 'all') || scope === 'command') return []
    const size = (kind: GlobalSearchHit['kind']) => {
      const count = limits[kind] ?? LIMIT
      return Number.isSafeInteger(count) && count > 0 ? count : LIMIT
    }
    switch (scope) {
      case 'project': return this.projects(term, size('project'))
      case 'record': return this.records(term, size('record'))
      case 'tag': return this.records(term, size('record'), true)
      case 'todo': return this.todos(term, size('todo'))
      case 'file': return this.files(term, size('file'))
      case 'report': return this.reports(term, size('report'))
      case 'asset': return this.assets(term, unlockedAssets, size('asset'))
    }
    return [
      ...this.projects(term, size('project')),
      ...this.records(term, size('record')),
      ...this.todos(term, size('todo')),
      ...this.files(term, size('file')),
      ...this.assets(term, unlockedAssets, size('asset')),
      ...this.reports(term, size('report'))
    ]
  }

  private projects(term: string, limit: number): GlobalSearchHit[] {
    return this.dbManager.db.prepare(`
      SELECT id, name, description FROM projects
      WHERE wr_contains(name, ?) OR wr_contains(description, ?)
      ORDER BY sort_order, id LIMIT ?
    `).all(term.toLowerCase(), term.toLowerCase(), limit).map(row => ({
      kind: 'project',
      id: Number(row.id),
      title: String(row.name),
      snippet: excerpt(String(row.description), term),
      projectId: Number(row.id),
      projectName: String(row.name)
    }))
  }

  private records(term: string, limit: number, tagsOnly = false): GlobalSearchHit[] {
    return new RecordsRepo(this.dbManager)
      .list({ keyword: term, limit, tagsOnly })
      .map((record) => ({
        kind: 'record',
        id: record.id,
        title: `${record.date} ${record.time}`,
        snippet: [excerpt(record.content, term), ...record.labels
          .filter(label => includesText(label, term) && !record.content.includes('#' + label))
          .map(label => '#' + label)].join(' · '),
        projectId: record.projectId,
        projectName: record.projectName,
        date: record.date
      }))
  }

  private todos(term: string, limit: number): GlobalSearchHit[] {
    return this.dbManager.db
      .prepare(
        `SELECT t.id, t.content, t.archived, t.project_id, p.name AS project_name
         FROM todos t LEFT JOIN projects p ON p.id = t.project_id
         WHERE wr_contains(t.content, ?) OR wr_contains(p.name, ?)
         ORDER BY t.archived, t.updated_at DESC, t.id DESC LIMIT ?`
      )
      .all(term.toLowerCase(), term.toLowerCase(), limit)
      .map((row) => ({
        kind: 'todo',
        id: Number(row.id),
        title: excerpt(String(row.content), term, 40),
        snippet: excerpt(String(row.content), term),
        projectId: row.project_id as number | null,
        projectName: row.project_name as string | null,
        archived: row.archived === 1
      }))
  }

  private files(term: string, limit: number): GlobalSearchHit[] {
    return this.dbManager.db
      .prepare(
        `SELECT f.id, f.name, f.rel_path, f.folder_id, f.project_id, p.name AS project_name,
           (SELECT json_group_array(t.name) FROM project_file_tags ft
              JOIN file_tags t ON t.id = ft.tag_id WHERE ft.file_id = f.id) AS tags
         FROM project_files f JOIN projects p ON p.id = f.project_id
         WHERE wr_contains(f.name, ?) OR wr_contains(f.rel_path, ?) OR EXISTS (
           SELECT 1 FROM project_file_tags ft JOIN file_tags t ON t.id = ft.tag_id
           WHERE ft.file_id = f.id AND wr_contains(t.name, ?))
         ORDER BY f.updated_at DESC, f.id DESC LIMIT ?`
      )
      .all(term.toLowerCase(), term.toLowerCase(), term.toLowerCase(), limit)
      .map((row) => ({
        kind: 'file',
        folderId: Number(row.folder_id),
        id: Number(row.id),
        title: String(row.name),
        snippet: [String(row.rel_path), ...(JSON.parse(String(row.tags)) as string[])
          .filter(tag => includesText(tag, term)).map(tag => '#' + tag)].join(' · '),
        projectId: Number(row.project_id),
        projectName: String(row.project_name)
      }))
  }

  private assets(term: string, assets: UnlockedAsset[], limit: number): GlobalSearchHit[] {
    return assets
      .filter((asset) => [asset.title, asset.ref, asset.extra].some((v) => includesText(v, term)))
      .slice(0, limit)
      .map((asset) => ({
        kind: 'asset',
        id: asset.id,
        title: asset.title,
        snippet: [asset.ref, asset.extra].filter(Boolean).join(' · '),
        projectId: asset.projectId,
        projectName: asset.projectName
      }))
  }

  private reports(term: string, limit: number): GlobalSearchHit[] {
    return this.dbManager.db
      .prepare(
        `SELECT id, kind, period_start, period_end, auto_text, extra_text FROM work_reports
         ORDER BY period_start DESC, kind`
      )
      .all()
      .map((row) => {
        const reportKind = String(row.kind) as ReportKind
        const periodStart = String(row.period_start)
        const { title } = reportPeriod(reportKind, periodStart)
        const body = `${String(row.auto_text)}\n${String(row.extra_text)}`
        const period = `${title} ${periodStart} ${String(row.period_end)}`
        return { id: Number(row.id), reportKind, periodStart, title, body, period }
      })
      .filter((report) => includesText(report.body, term) || includesText(report.period, term))
      .slice(0, limit)
      .map((report) => ({
        kind: 'report',
        id: report.id,
        title: report.title,
        snippet: excerpt(report.body, term),
        projectId: null,
        projectName: null,
        reportKind: report.reportKind,
        periodStart: report.periodStart
      }))
  }
}
