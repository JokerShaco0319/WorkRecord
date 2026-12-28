import type { GlobalSearchHit, ReportKind } from '@shared/api'
import type { DbManager } from '../connection'
import { excerpt, includesText, ProjectsRepo } from './projectsRepo'
import { RecordsRepo } from './recordsRepo'
import { reportPeriod } from './reportsRepo'

/** 每类结果的上限 */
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

  query(keyword: string, unlockedAssets: UnlockedAsset[] = []): GlobalSearchHit[] {
    const term = keyword.trim()
    if (!term) return []
    return [
      ...this.projects(term),
      ...this.records(term),
      ...this.todos(term),
      ...this.files(term),
      ...this.assets(term, unlockedAssets),
      ...this.reports(term)
    ]
  }

  private projects(term: string): GlobalSearchHit[] {
    return new ProjectsRepo(this.dbManager)
      .list({ keyword: term })
      .slice(0, LIMIT)
      .map((project) => ({
        kind: 'project',
        id: project.id,
        title: project.name,
        snippet: excerpt(project.description, term),
        projectId: project.id,
        projectName: project.name
      }))
  }

  private records(term: string): GlobalSearchHit[] {
    return new RecordsRepo(this.dbManager)
      .list({ keyword: term, limit: LIMIT })
      .map((record) => ({
        kind: 'record',
        id: record.id,
        title: `${record.date} ${record.time}`,
        snippet: excerpt(record.content, term),
        projectId: record.projectId,
        projectName: record.projectName,
        date: record.date
      }))
  }

  private todos(term: string): GlobalSearchHit[] {
    return this.dbManager.db
      .prepare(
        `SELECT t.id, t.content, t.archived, t.project_id, p.name AS project_name
         FROM todos t LEFT JOIN projects p ON p.id = t.project_id
         ORDER BY t.archived, t.updated_at DESC, t.id DESC`
      )
      .all()
      .filter(
        (row) =>
          includesText(String(row.content), term) ||
          includesText(row.project_name as string | null, term)
      )
      .slice(0, LIMIT)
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

  private files(term: string): GlobalSearchHit[] {
    return this.dbManager.db
      .prepare(
        `SELECT f.id, f.name, f.rel_path, f.project_id, p.name AS project_name,
           (SELECT json_group_array(t.name) FROM project_file_tags ft
              JOIN file_tags t ON t.id = ft.tag_id WHERE ft.file_id = f.id) AS tags
         FROM project_files f JOIN projects p ON p.id = f.project_id
         ORDER BY f.updated_at DESC, f.id DESC`
      )
      .all()
      .filter(
        (row) =>
          includesText(String(row.name), term) ||
          includesText(String(row.rel_path), term) ||
          (JSON.parse(String(row.tags)) as string[]).some((tag) => includesText(tag, term))
      )
      .slice(0, LIMIT)
      .map((row) => ({
        kind: 'file',
        id: Number(row.id),
        title: String(row.name),
        snippet: String(row.rel_path),
        projectId: Number(row.project_id),
        projectName: String(row.project_name)
      }))
  }

  private assets(term: string, assets: UnlockedAsset[]): GlobalSearchHit[] {
    return assets
      .filter((asset) => [asset.title, asset.ref, asset.extra].some((v) => includesText(v, term)))
      .slice(0, LIMIT)
      .map((asset) => ({
        kind: 'asset',
        id: asset.id,
        title: asset.title,
        snippet: [asset.ref, asset.extra].filter(Boolean).join(' · '),
        projectId: asset.projectId,
        projectName: asset.projectName
      }))
  }

  private reports(term: string): GlobalSearchHit[] {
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
      .slice(0, LIMIT)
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
