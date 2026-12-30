import { createHash } from 'node:crypto'
import { reportFilter } from '@shared/reportFilter'
import { LABEL_PATTERN } from '@shared/labelKind'
import type { ReportRecord, ReportKind, ReportOptions, WorkReportDoc } from '@shared/api'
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
  if (kind === 'daily') return { start: anchorDate, end: anchorDate, title: `日报（${anchorDate}）` }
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

  private options(kind: ReportKind, start: string): ReportOptions {
    const db = this.dbManager.db
    const row = db.prepare('SELECT options_json FROM work_reports WHERE kind = ? AND period_start = ?')
      .get(kind, start) ?? db.prepare('SELECT options_json FROM report_defaults WHERE kind = ?').get(kind)
    return row?.options_json ? JSON.parse(String(row.options_json))
      : { group: 'project', template: '{汇总}', line: '' }
  }

  get(kind: ReportKind, anchorDate: string): WorkReportDoc {
    const period = reportPeriod(kind, anchorDate)
    return this.dbManager.transaction(() => {
      const options = this.options(kind, period.start)
      const source = this.summarize(period, options, kind)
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
        options,
        records: source.records,
        pendingTodos: source.pendingTodos,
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
  generate(kind: ReportKind, anchorDate: string, options?: ReportOptions): WorkReportDoc {
    const period = reportPeriod(kind, anchorDate)
    return this.dbManager.transaction(() => {
      const config = options ?? this.options(kind, period.start)
      if (!['project', 'date', 'kind', 'tag'].includes(config.group) ||
          typeof config.template !== 'string' || !config.template.includes('{汇总}') ||
          typeof config.line !== 'string' || (config.line && !config.line.includes('{内容}'))) {
        throw new Error('正文模板须包含 {汇总}，自定义条目须包含 {内容}')
      }
      const { text } = this.summarize(period, config, kind)
      const extra = this.find(kind, period.start)?.extra_text ?? ''
      this.save(kind, period, text, extra, hashOf(text), true)
      if (options) {
        const json = JSON.stringify(config)
        this.dbManager.db.prepare('UPDATE work_reports SET options_json = ? WHERE kind = ? AND period_start = ?')
          .run(json, kind, period.start)
        this.dbManager.db.prepare('INSERT OR REPLACE INTO report_defaults(kind, options_json) VALUES (?, ?)')
          .run(kind, JSON.stringify({
            group: config.group, template: config.template, line: config.line,
            hideDate: config.hideDate, hideTags: config.hideTags
          }))
      }
      return this.get(kind, period.start)
    })
  }

  saveDraft(kind: ReportKind, periodStart: string, autoText: string, extraText: string): WorkReportDoc {
    const period = reportPeriod(kind, periodStart)
    return this.dbManager.transaction(() => {
      const stored = this.find(kind, period.start)
      // 保存草稿不改变汇总基线，否则会掩盖记录变更
      const hash = stored?.source_hash ?? hashOf(this.summarize(period, this.options(kind, period.start), kind).text)
      this.save(kind, period, autoText, extraText, hash, stored?.generated === 1)
      return this.get(kind, period.start)
    })
  }

  listActiveDates(month: string): string[] {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('月份格式无效')
    return this.dbManager.db
      .prepare(
        'SELECT DISTINCT work_date FROM active_work_records WHERE work_date BETWEEN ? AND ? ORDER BY work_date'
      )
      .all(monthStartKey(month), monthEndKey(month))
      .map((row) => String(row.work_date))
  }

  private summarize(period: Period, options: ReportOptions, reportKind: ReportKind) {
    const groupBy = (options.hideTags && options.group === 'tag') ||
      (options.hideDate && options.group === 'date') ? 'project' : options.group
    const clean = (text: string) => options.hideTags
      ? text.replace(LABEL_PATTERN, '').replace(/[ \t]{2,}/g, ' ').trim()
      : text
    const order = groupBy === 'project'
      ? 'r.project_id IS NULL, p.sort_order, p.id, r.work_date, r.work_time, r.id'
      : 'r.work_date, r.work_time, r.id'
    const rows = this.dbManager.db.prepare(`
      SELECT r.id, r.project_id, p.name AS project_name, r.work_date, r.work_time, r.kind, r.progress, r.content,
        (SELECT json_group_array(json_object('id', l.id, 'name', l.name)) FROM record_labels rl JOIN work_labels l ON l.id = rl.label_id
          WHERE rl.record_id = r.id) AS tags
      FROM active_work_records r LEFT JOIN projects p ON p.id = r.project_id
      WHERE r.work_date BETWEEN ? AND ? ORDER BY ${order}
    `).all(period.start, period.end)

    const records: ReportRecord[] = rows.map(row => ({
      id: Number(row.id), projectId: row.project_id === null ? null : Number(row.project_id),
      project: String(row.project_name ?? '日常记录'), date: String(row.work_date),
      content: String(row.content), tags: JSON.parse(String(row.tags))
    }))
    const include = reportFilter(options)
    let count = 0
    const sections = new Map<string, string[]>()
    const render = (pattern: string, values: Record<string, string>) =>
      pattern.replace(/\{([^{}]+)\}/g, (token, key) => Object.hasOwn(values, key) ? values[key] : token)
    for (const [index, row] of rows.entries()) {
      const record = records[index]
      if (!include(record)) continue
      count++
      const project = String(row.project_name ?? '日常记录')
      const date = String(row.work_date)
      const kind = String(row.kind || '未分类')
      const tags = options.hideTags ? [] : record.tags.map(tag => '#' + tag.name)
      const content = clean(record.content).replace(/\s*[\r\n]+\s*/g, ' ')
      const progress = row.progress === null ? '' : String(row.progress) + '%'
      const groups = groupBy === 'tag' ? (tags.length ? tags : ['未标记'])
        : [groupBy === 'project' ? project : groupBy === 'date' ? date : kind]
      const prefix = [
        !options.hideDate && groupBy !== 'date' && formatMonthDay(date),
        groupBy !== 'project' && project,
        groupBy !== 'kind' && row.kind && '[' + kind + ']'
      ].filter(Boolean).join(' ')
      const line = options.line ? render(options.line, {
        日期: options.hideDate ? '' : date, 时间: String(row.work_time), 项目: project, 类型: kind,
        内容: content, 进度: progress, 标签: tags.join(' ')
      }) : `- ${prefix ? prefix + ' ' : ''}${content}${progress ? '（' + progress + '）' : ''}`
      for (const group of groups) {
        const key = groupBy === 'project' ? String(row.project_id) : group
        const lines = sections.get(key) ?? ['## ' + group, '']
        lines.push(line)
        sections.set(key, lines)
      }
    }
    const body = [...sections.values()].map(lines => lines.join('\n')).join('\n\n')
    const pendingTodos = reportKind !== 'weekly' ? [] : this.dbManager.db.prepare(`
      SELECT t.id, t.content, p.name FROM todos t LEFT JOIN projects p ON p.id = t.project_id
      WHERE t.archived = 0 AND t.done = 0 ORDER BY t.quadrant, t.sort_order, t.id
    `).all().map(t => ({ id: Number(t.id), content: String(t.content), project: String(t.name ?? '') }))
    const selected = new Set(options.planIds)
    const plans = pendingTodos.filter(t => selected.has(t.id))
      .map(t => '- ' + (t.project ? t.project + ' · ' : '') + clean(t.content))
    const summary = render(options.template, {
        汇总: body, 标题: options.hideDate ? ({ daily: '日报', weekly: '周报', monthly: '月报' })[reportKind] : period.title,
        开始日期: options.hideDate ? '' : period.start, 结束日期: options.hideDate ? '' : period.end,
        条数: String(count)
    })
    return {
      text: plans.length ? [summary, '## 下周计划', plans.join('\n')].filter(Boolean).join('\n\n') : summary,
      count, records, pendingTodos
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
        `INSERT INTO work_reports(kind, period_start, period_end, auto_text, extra_text, source_hash, generated, updated_at, options_json)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        new Date().toISOString(),
        JSON.stringify(this.options(kind, period.start))
      )
  }
}
