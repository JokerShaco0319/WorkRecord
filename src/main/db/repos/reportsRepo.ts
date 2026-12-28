import { createHash } from 'node:crypto'
import type { ReportKind, WorkReportDoc } from '@shared/api'
import {
  formatMonthDay,
  isDateKey,
  monthEndKey,
  monthStartKey,
  weekEndKey,
  weekStartKey
} from '@shared/date'
import type { DbManager } from '../connection'

interface Period {
  start: string
  end: string
  title: string
}

interface StoredReport {
  auto_text: string
  extra_text: string
  source_hash: string
  generated: number
  updated_at: string
}

export function reportPeriod(kind: ReportKind, anchorDate: string): Period {
  if (!isDateKey(anchorDate)) throw new Error('日期格式无效')
  if (kind === 'weekly') {
    const start = weekStartKey(anchorDate)
    const end = weekEndKey(anchorDate)
    return { start, end, title: `周报（${start} ~ ${end}）` }
  }
  if (kind !== 'monthly') throw new Error('报告类型无效')
  const month = anchorDate.slice(0, 7)
  const [year, monthNumber] = month.split('-').map(Number)
  return {
    start: monthStartKey(month),
    end: monthEndKey(month),
    title: `${year} 年 ${monthNumber} 月 月报`
  }
}

const hashOf = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

export class ReportsRepo {
  constructor(private readonly dbManager: DbManager) {}

  get(kind: ReportKind, anchorDate: string): WorkReportDoc {
    const period = reportPeriod(kind, anchorDate)
    return this.dbManager.transaction(() => {
      const source = this.summarize(period)
      const hash = hashOf(source.text)
      let stored = this.find(kind, period.start)
      // 未生成且正文仍等于上次汇总（用户未改写）时，自动同步最新记录
      if (
        stored &&
        !stored.generated &&
        stored.source_hash !== hash &&
        hashOf(stored.auto_text) === stored.source_hash
      ) {
        this.save(kind, period, source.text, stored.extra_text, hash, false)
        stored = this.find(kind, period.start)
      }
      return {
        kind,
        periodStart: period.start,
        periodEnd: period.end,
        title: period.title,
        recordCount: source.count,
        autoText: stored?.auto_text ?? source.text,
        extraText: stored?.extra_text ?? '',
        generated: stored?.generated === 1,
        stale: !!stored && stored.source_hash !== hash,
        edited: !!stored && hashOf(stored.auto_text) !== stored.source_hash,
        updatedAt: stored?.updated_at ?? null
      }
    })
  }

  /** 覆盖汇总正文，始终保留补充内容 */
  generate(kind: ReportKind, anchorDate: string): WorkReportDoc {
    const period = reportPeriod(kind, anchorDate)
    return this.dbManager.transaction(() => {
      const { text } = this.summarize(period)
      const extra = this.find(kind, period.start)?.extra_text ?? ''
      this.save(kind, period, text, extra, hashOf(text), true)
      return this.get(kind, period.start)
    })
  }

  saveDraft(kind: ReportKind, periodStart: string, autoText: string, extraText: string): WorkReportDoc {
    const period = reportPeriod(kind, periodStart)
    return this.dbManager.transaction(() => {
      const stored = this.find(kind, period.start)
      // 保存草稿不改变汇总基线，否则会掩盖记录变更
      const hash = stored?.source_hash ?? hashOf(this.summarize(period).text)
      this.save(kind, period, autoText, extraText, hash, stored?.generated === 1)
      return this.get(kind, period.start)
    })
  }

  listActiveDates(month: string): string[] {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('月份格式无效')
    return this.dbManager.db
      .prepare(
        'SELECT DISTINCT work_date FROM work_records WHERE work_date BETWEEN ? AND ? ORDER BY work_date'
      )
      .all(monthStartKey(month), monthEndKey(month))
      .map((row) => String(row.work_date))
  }

  /** 按项目分组汇总，无项目归属的记录排在最后的「日常记录」中 */
  private summarize(period: Period): { text: string; count: number } {
    const rows = this.dbManager.db
      .prepare(
        `SELECT r.project_id, p.name AS project_name, r.work_date, r.kind, r.progress, r.content
         FROM work_records r
         LEFT JOIN projects p ON p.id = r.project_id
         WHERE r.work_date BETWEEN ? AND ?
         ORDER BY r.project_id IS NULL, p.sort_order, p.id, r.work_date, r.work_time, r.id`
      )
      .all(period.start, period.end)

    const sections = new Map<number | null, string[]>()
    for (const row of rows) {
      const projectId = row.project_id === null ? null : Number(row.project_id)
      let lines = sections.get(projectId)
      if (!lines) {
        lines = [`## ${projectId === null ? '日常记录' : String(row.project_name)}`, '']
        sections.set(projectId, lines)
      }
      const kind = row.kind ? `[${String(row.kind)}] ` : ''
      const content = String(row.content).replace(/\s*[\r\n]+\s*/g, ' ')
      const progress = row.progress === null ? '' : `（${Number(row.progress)}%）`
      lines.push(`- ${formatMonthDay(String(row.work_date))} ${kind}${content}${progress}`)
    }

    return {
      text: [...sections.values()].map((lines) => lines.join('\n')).join('\n\n'),
      count: rows.length
    }
  }

  private find(kind: ReportKind, periodStart: string): StoredReport | undefined {
    return this.dbManager.db
      .prepare(
        `SELECT auto_text, extra_text, source_hash, generated, updated_at FROM work_reports
         WHERE kind = ? AND period_start = ?`
      )
      .get(kind, periodStart) as unknown as StoredReport | undefined
  }

  private save(
    kind: ReportKind,
    period: Period,
    autoText: string,
    extraText: string,
    sourceHash: string,
    generated: boolean
  ): void {
    this.dbManager.db
      .prepare(
        `INSERT INTO work_reports(kind, period_start, period_end, auto_text, extra_text, source_hash, generated, updated_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(kind, period_start) DO UPDATE SET
           period_end = excluded.period_end, auto_text = excluded.auto_text,
           extra_text = excluded.extra_text, source_hash = excluded.source_hash,
           generated = excluded.generated, updated_at = excluded.updated_at`
      )
      .run(
        kind,
        period.start,
        period.end,
        autoText,
        extraText,
        sourceHash,
        generated ? 1 : 0,
        new Date().toISOString()
      )
  }
}
