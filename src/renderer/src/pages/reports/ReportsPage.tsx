/** 工作报告：左侧月历选周 / 月，右侧自动汇总、编辑、复制与导出 */
import { useEffect, useRef, useState } from 'react'
import type { ReportKind, WorkReportDoc } from '@shared/api'
import {
  addMonthsToMonthKey,
  buildMonthGrid,
  formatDateKey,
  monthEndKey,
  monthStartKey,
  weekEndKey,
  weekStartKey
} from '@shared/date'
import { PageHeader } from '../../components/AppShell'
import { useSubmit } from '../../components/Modal'
import { errorMessage, useAppActions } from '../../navigation'

const AUTOSAVE_DELAY_MS = 600
const KIND_LABELS: Record<ReportKind, string> = { weekly: '周报', monthly: '月报' }
const EMPTY_SUMMARY = '本期暂无工作记录'

interface PeriodKey {
  kind: ReportKind
  periodStart: string
}

interface Draft extends PeriodKey {
  autoText: string
  extraText: string
}

interface Loaded {
  doc: WorkReportDoc
  autoText: string
  extraText: string
}

function periodStartOf(kind: ReportKind, anchorDate: string): string {
  return kind === 'weekly' ? weekStartKey(anchorDate) : monthStartKey(anchorDate.slice(0, 7))
}

const samePeriod = (a: PeriodKey, b: PeriodKey): boolean =>
  a.kind === b.kind && a.periodStart === b.periodStart

/** 不含标题行的报告正文，预览与导出共用 */
function reportBody(autoText: string, extraText: string): string {
  const body = autoText || EMPTY_SUMMARY
  return extraText.trim() ? `${body}\n\n## 补充与计划\n${extraText}` : body
}

export default function ReportsPage({
  target
}: {
  /** 每次跳转是一个新对象；全局搜索带入要查看的报告 */
  target: { kind?: ReportKind; anchorDate?: string }
}) {
  const { dataVersion, toast, confirm } = useAppActions()
  const [kind, setKind] = useState<ReportKind>(target.kind ?? 'weekly')
  const [anchor, setAnchor] = useState(() => target.anchorDate ?? formatDateKey(new Date()))
  const [calendarMonth, setCalendarMonth] = useState(() => anchor.slice(0, 7))
  const [activeDates, setActiveDates] = useState<Set<string>>(new Set())
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [loadError, setLoadError] = useState('')
  const [editing, setEditing] = useState(false)
  const { busy, run } = useSubmit()

  const periodStart = periodStartOf(kind, anchor)
  const periodEnd =
    kind === 'weekly' ? weekEndKey(periodStart) : monthEndKey(periodStart.slice(0, 7))
  const view = loaded && samePeriod(loaded.doc, { kind, periodStart }) ? loaded : null
  const title = `${KIND_LABELS[kind]} ${periodStart} 至 ${periodEnd}`
  const today = formatDateKey(new Date())

  /** 当前选中的周期；异步结果返回时据此丢弃过期内容 */
  const selection = useRef<PeriodKey>({ kind, periodStart })
  selection.current = { kind, periodStart }
  /** 尚未提交的改动 */
  const pending = useRef<Draft | null>(null)
  /** 每次键入递增，避免较早发出的查询覆盖正在输入的内容 */
  const revision = useRef(0)
  const saveTimer = useRef<number | undefined>(undefined)

  /** 立即提交未保存的改动；IPC 消息在首个 await 之前发出，随后的查询能读到结果 */
  async function flush(): Promise<void> {
    window.clearTimeout(saveTimer.current)
    const draft = pending.current
    if (!draft) return
    pending.current = null
    try {
      const doc = await window.api.reports.saveDraft(
        draft.kind,
        draft.periodStart,
        draft.autoText,
        draft.extraText
      )
      setLoaded((current) =>
        current && samePeriod(current.doc, doc) ? { ...current, doc } : current
      )
    } catch (error) {
      pending.current ??= draft
      throw error
    }
  }

  const flushNow = (): void => void flush().catch(toast.error)

  // 离开页面时提交尚在等待中的改动
  const flushRef = useRef(flushNow)
  flushRef.current = flushNow
  useEffect(() => () => flushRef.current(), [])

  function edit(patch: { autoText?: string; extraText?: string }): void {
    if (!view) return
    const next = { ...view, ...patch }
    revision.current++
    pending.current = {
      kind,
      periodStart,
      autoText: next.autoText,
      extraText: next.extraText
    }
    setLoaded(next)
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => flushRef.current(), AUTOSAVE_DELAY_MS)
  }

  useEffect(() => {
    let cancelled = false
    flushNow()
    const requestedAt = revision.current
    window.api.reports
      .get(kind, periodStart)
      .then((doc) => {
        if (cancelled) return
        setLoadError('')
        // 查询期间有新输入，或改动保存失败时，保留编辑中的文字
        const unsaved =
          revision.current !== requestedAt ||
          (pending.current !== null && samePeriod(pending.current, doc))
        setLoaded((current) =>
          unsaved && current && samePeriod(current.doc, doc)
            ? { ...current, doc }
            : { doc, autoText: doc.autoText, extraText: doc.extraText }
        )
      })
      .catch((cause) => {
        if (!cancelled) setLoadError(errorMessage(cause))
      })
    return () => {
      cancelled = true
    }
  }, [kind, periodStart, dataVersion])

  useEffect(() => {
    let cancelled = false
    window.api.reports
      .activeDates(calendarMonth)
      .then((dates) => {
        if (!cancelled) setActiveDates(new Set(dates))
      })
      .catch(toast.error)
    return () => {
      cancelled = true
    }
  }, [calendarMonth, dataVersion, toast])

  function choose(nextKind: ReportKind, date: string): void {
    flushNow()
    setEditing(false)
    setKind(nextKind)
    setAnchor(date)
  }

  // 已停留在本页时的全局搜索跳转
  useEffect(() => {
    if (!target.kind && !target.anchorDate) return
    const date = target.anchorDate ?? formatDateKey(new Date())
    choose(target.kind ?? 'weekly', date)
    setCalendarMonth(date.slice(0, 7))
  }, [target])

  /** 0 表示回到本月；切换月份时同时选中该月的同类报告 */
  function shiftCalendar(delta: number): void {
    const month = delta
      ? addMonthsToMonthKey(calendarMonth, delta)
      : formatDateKey(new Date()).slice(0, 7)
    setCalendarMonth(month)
    choose(kind, delta ? monthStartKey(month) : formatDateKey(new Date()))
  }

  async function generate(period: PeriodKey): Promise<void> {
    const doc = await window.api.reports.generate(period.kind, period.periodStart)
    if (!samePeriod(selection.current, period)) return
    setLoaded({ doc, autoText: doc.autoText, extraText: doc.extraText })
    setEditing(false)
    toast.show(`已生成${KIND_LABELS[period.kind]}`)
  }

  function requestGenerate(): void {
    const period = { kind, periodStart }
    void run(async () => {
      try {
        await flush()
        const latest = await window.api.reports.get(period.kind, period.periodStart)
        if (!latest.edited) return await generate(period)
        confirm({
          title: '更新汇总正文',
          message: '将覆盖手动修改的汇总正文，保留补充与计划',
          confirmLabel: '继续生成',
          onConfirm: () => generate(period)
        })
      } catch (error) {
        toast.error(error)
      }
    })
  }

  const markdown = (content: Loaded): string =>
    `# ${title}\n\n${reportBody(content.autoText, content.extraText)}\n`

  function copy(): void {
    if (!view) return
    flushNow()
    navigator.clipboard
      .writeText(markdown(view))
      .then(() => toast.show('已复制'))
      .catch(toast.error)
  }

  function exportMarkdown(): void {
    if (!view) return
    flushNow()
    window.api.reports
      .exportMarkdown(
        `导出${KIND_LABELS[kind]}`,
        `${KIND_LABELS[kind]}-${periodStart}.md`,
        markdown(view)
      )
      .then((saved) => {
        if (saved) toast.show('已导出 Markdown')
      })
      .catch(toast.error)
  }

  const notice = !view
    ? ''
    : view.doc.stale
      ? '工作记录有更新，重新生成可同步最新内容'
      : view.doc.generated
        ? '已生成 · 已保存到本地数据库'
        : '自动汇总草稿'

  return (
    <>
      <PageHeader title="工作报告" hint={kind === 'weekly' ? '按周汇总' : '按月汇总'} />
      <div className="mt-4 grid items-start gap-4 min-[1150px]:grid-cols-[minmax(335px,39%)_minmax(0,1fr)]">
        <section
          className="card w-full justify-self-center max-[1149px]:max-w-[650px]"
          aria-label="报告月历"
        >
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn btn-sm"
              aria-label="上个月"
              data-action="report-prev-month"
              onClick={() => shiftCalendar(-1)}
            >
              ‹
            </button>
            <b>{calendarMonth}</b>
            <button
              type="button"
              className="btn btn-sm"
              aria-label="下个月"
              data-action="report-next-month"
              onClick={() => shiftCalendar(1)}
            >
              ›
            </button>
            <button type="button" className="btn btn-sm" onClick={() => shiftCalendar(0)}>
              本月
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary ml-auto"
              data-action="report-monthly"
              onClick={() => choose('monthly', monthStartKey(calendarMonth))}
            >
              月报
            </button>
          </div>

          <div className="mt-3 grid grid-cols-[repeat(7,minmax(24px,1fr))_66px] items-center gap-1 text-center">
            {['一', '二', '三', '四', '五', '六', '日', '报告'].map((label) => (
              <small key={label} className="hint">
                {label}
              </small>
            ))}
            {buildMonthGrid(calendarMonth).map((week) => (
              <div key={week[0].weekStart} className="contents">
                {week.map((cell) => {
                  const selected = cell.date >= periodStart && cell.date <= periodEnd
                  const marked = activeDates.has(cell.date)
                  return (
                    <button
                      key={cell.date}
                      type="button"
                      title={cell.date}
                      data-date={cell.date}
                      aria-pressed={selected}
                      className={[
                        'rounded-md border py-1.5',
                        cell.date === today ? 'border-accent' : 'border-transparent',
                        selected ? 'bg-accent-soft text-link' : 'hover:bg-surface-2',
                        !selected && !cell.inMonth ? 'text-muted opacity-60' : '',
                        marked ? 'shadow-[inset_0_-3px_0_var(--primary)]' : ''
                      ].join(' ')}
                      onClick={() => choose('weekly', cell.date)}
                    >
                      {Number(cell.date.slice(8))}
                    </button>
                  )
                })}
                <button
                  type="button"
                  className="btn-link text-[13px] whitespace-nowrap"
                  data-action="report-week"
                  onClick={() => choose('weekly', week[0].weekStart)}
                >
                  周报 ↗
                </button>
              </div>
            ))}
          </div>
          <p className="hint mt-3">蓝色下划线表示当天有工作记录</p>
        </section>

        <section className="card" aria-label="报告内容">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <h2>{title}</h2>
            {view && <small className="hint">{view.doc.recordCount} 条记录</small>}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-primary"
              data-action="report-generate"
              disabled={!view || busy}
              onClick={requestGenerate}
            >
              {view?.doc.generated ? '重新生成' : `生成${KIND_LABELS[kind]}`}
            </button>
            <button
              type="button"
              className="btn"
              data-action="report-toggle-edit"
              disabled={!view}
              onClick={() => {
                flushNow()
                setEditing(!editing)
              }}
            >
              {editing ? '预览' : '编辑'}
            </button>
            <button
              type="button"
              className="btn"
              data-action="report-copy"
              disabled={!view}
              onClick={copy}
            >
              复制
            </button>
            <button
              type="button"
              className="btn"
              data-action="report-export"
              disabled={!view}
              onClick={exportMarkdown}
            >
              导出 Markdown
            </button>
          </div>

          {loadError && <p className="form-error mt-3">{loadError}</p>}
          {!view && !loadError && <p className="hint mt-3">正在加载…</p>}
          {view && (
            <>
              <p
                className={`mt-2 text-[13px] ${view.doc.stale ? 'text-warning' : 'text-muted'}`}
                role="status"
              >
                {notice}
              </p>
              {editing ? (
                <div className="mt-3 grid gap-3">
                  <label className="field">
                    <span>汇总正文</span>
                    <textarea
                      className="input !min-h-[320px] leading-relaxed"
                      data-action="report-auto-text"
                      readOnly={busy}
                      value={view.autoText}
                      onChange={(event) => edit({ autoText: event.target.value })}
                      onBlur={flushNow}
                    />
                  </label>
                  <label className="field">
                    <span>补充与计划（重新生成时保留）</span>
                    <textarea
                      className="input !min-h-[120px] leading-relaxed"
                      data-action="report-extra-text"
                      readOnly={busy}
                      value={view.extraText}
                      onChange={(event) => edit({ extraText: event.target.value })}
                      onBlur={flushNow}
                    />
                  </label>
                </div>
              ) : (
                <ReportPreview text={reportBody(view.autoText, view.extraText)} />
              )}
            </>
          )}
        </section>
      </div>
    </>
  )
}

/** `## ` 开头的行渲染为小标题，其余保留原文换行 */
function ReportPreview({ text }: { text: string }) {
  return (
    <div className="mt-3 border-t border-line pt-3 whitespace-pre-wrap [overflow-wrap:anywhere]">
      {text.split('\n').map((line, index) =>
        line.startsWith('## ') ? (
          <h3 key={index} className="mt-3 first:mt-0">
            {line.slice(3)}
          </h3>
        ) : (
          <p key={index} className="min-h-[1.6em]">
            {line}
          </p>
        )
      )}
    </div>
  )
}
