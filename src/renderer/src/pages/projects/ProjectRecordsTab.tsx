import { Icon, EmptyState } from '../../components/Ui'
import { MoreActions } from '../../components/ActionMenu'
import { useEffect, useRef, useState } from 'react'
import type { ProjectSummary } from '@shared/api'
import {
  addMonthsToMonthKey,
  buildMonthGrid,
  formatDateKey,
  monthStartKey
} from '@shared/date'
import { errorMessage, useAppActions } from '../../navigation'
import { onLabelChange } from '../../labelChanges'
import { initialRecords as initial, positionOf, useProjectScroll } from './projectBrowsing'
import RecordFeed from './RecordFeed'

const WEEKDAY_HEADERS = ['一', '二', '三', '四', '五', '六', '日']

type HistoryResult = Awaited<ReturnType<typeof window.api.records.history>>

export default function ProjectRecordsTab({ project }: { project: ProjectSummary }) {
  const { dataVersion, openLabelManager, openRecordTrash, openRecordForm } = useAppActions()
  const projectId = project.id
  const position = positionOf(projectId)
  const [view, setView] = useState(() => position.records ?? initial)
  useEffect(() => onLabelChange((previous, next) => {
    setView(current => current.label === previous ? { ...current, label: next } : current)
  }), [])
  const { keyword, label, kind, dateFrom, dateTo, day, calendar } = view
  const [result, setResult] = useState<HistoryResult>()
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const today = formatDateKey(new Date())
  const selectedDay = day || result?.records[0]?.date || result?.months[0]?.latest || today
  const month = selectedDay.slice(0, 7)
  const requestedMonth = day.slice(0, 7)
  const invalid = !!dateFrom && !!dateTo && dateFrom > dateTo
  const list = result?.records ?? []
  const months = result?.months ?? []
  const newer = months.filter(m => m.month > month).pop()
  const older = months.find(m => m.month < month)

  const timeline = useRef<HTMLElement>(null)
  const lastQuery = useRef<{ key: string; month: string } | null>(null)
  useProjectScroll(projectId, 'records', !!result && !loading)
  const located = useRef(position.scroll.records === undefined ? '' : day)
  useEffect(() => {
    if (calendar || !day) located.current = ''
    if (!calendar && day && day !== located.current && !loading && !loadError && !invalid && requestedMonth === result?.records[0]?.date.slice(0, 7)) {
      const section = timeline.current?.querySelector(`[data-record-day="${day}"]`)
      if (section) {
        located.current = day
        section.scrollIntoView({ block: 'nearest' })
      }
    }
  }, [calendar, day, loading, loadError, invalid, requestedMonth, result])

  function change(patch: Partial<typeof initial>) {
    const next = { ...view, ...patch }
    position.scroll.records = 0
    position.records = next
    setView(next)
  }

  function setSelectedDay(day: string) { change({ day }) }
  function setLabel(label: string) { change({ label, day: '' }) }

  useEffect(() => {
    if (invalid) return
    let cancelled = false
    // 数据变化时保留已渲染的时间线、折叠状态和当前月份。
    const key = JSON.stringify([projectId, keyword, label, kind, dateFrom, dateTo, requestedMonth])
    const previous = lastQuery.current
    const refresh = previous?.key === key
    const month = requestedMonth || (refresh ? previous.month : '')
    setLoading(!refresh)
    setLoadError('')
    const load = () => {
      const filter = { projectId, keyword, label, dateFrom, dateTo, kind: kind ? kind.slice(1) : undefined }
      window.api.records.history({ ...filter, month }).then(async data => {
        // 自动定位的月份若已删空，回到最新有记录的月份。手动指定的空月仍可补录。
        if (!cancelled && !requestedMonth && month && !data.records.length && data.months.length) {
          data = await window.api.records.history(filter)
        }
        if (cancelled) return
        lastQuery.current = { key, month: data.records[0]?.date.slice(0, 7) ?? '' }
        if (!requestedMonth && data.records.length) {
          position.records = { ...view, day: data.records[0].date }
        }
        setResult(data)
      }).catch(cause => {
        if (!cancelled) setLoadError(errorMessage(cause))
      }).finally(() => {
        if (!cancelled) setLoading(false)
      })
    }
    // 仅对输入关键词防抖，保存和撤销后立即刷新。
    const timer = keyword && !refresh ? setTimeout(load, 180) : undefined
    if (timer === undefined) load()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [projectId, dataVersion, keyword, label, kind, dateFrom, dateTo, requestedMonth, invalid, attempt])

  /** 日历模式下默认补录到选中日期，保存后跳到记录所在日期 */
  function backfill(date?: string): void {
    openRecordForm({
      defaults: { projectId, date },
      lockProject: true,
      onSaved: (record) => setSelectedDay(record.date)
    })
  }

  function renderCalendar() {
    const counts = new Map<string, number>()
    for (const record of list) counts.set(record.date, (counts.get(record.date) ?? 0) + 1)
    const dayRecords = list.filter((record) => record.date === selectedDay)

    function shiftMonth(delta: number): void {
      setSelectedDay(monthStartKey(addMonthsToMonthKey(month, delta)))
    }

    return (
      <div className="grid grid-cols-1 items-start gap-4 min-[980px]:grid-cols-[minmax(350px,1fr)_minmax(0,1.15fr)]">
        <section className="card" data-action="record-calendar">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn btn-sm"
              aria-label="上个月"
              onClick={() => shiftMonth(-1)}
            >
              <Icon name="left" />
            </button>
            <b>{month}</b>
            <button
              type="button"
              className="btn btn-sm"
              aria-label="下个月"
              onClick={() => shiftMonth(1)}
            >
              <Icon name="right" />
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setSelectedDay(today)}>
              今天
            </button>
          </div>
          <div className="mt-4 grid grid-cols-7 gap-1.5 text-center">
            {WEEKDAY_HEADERS.map((name) => (
              <small key={name} className="hint">
                {name}
              </small>
            ))}
            {buildMonthGrid(month)
              .flat()
              .map((cell) => {
                const count = counts.get(cell.date)
                const selected = cell.date === selectedDay
                return (
                  <button
                    aria-label={`${cell.date} · ${count ?? 0} 条`}
                    key={cell.date}
                    type="button"
                    title={cell.date}
                    aria-pressed={selected}
                    className={`min-h-[clamp(48px,7vh,96px)] rounded-md border py-1.5 hover:bg-accent-soft ${
                      selected ? 'border-accent bg-accent-soft' : 'border-line'
                    } ${cell.inMonth ? '' : 'text-muted opacity-60'} ${
                      cell.date === today ? 'font-bold' : ''
                    }`}
                    onClick={() => setSelectedDay(cell.date)}
                  >
                    {Number(cell.date.slice(8))}
                    <small className="block h-5 text-xs text-link">
                      {count ? `${count} 条` : ''}
                    </small>
                  </button>
                )
              })}
          </div>
        </section>

        <section className="card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <b>{selectedDay}</b>
            <button type="button" className="btn btn-sm" onClick={() => backfill(selectedDay)}>
              <Icon name="plus" />补录当日工作
            </button>
          </div>
          <div className="mt-3">
            {dayRecords.length > 0 ? (
              <RecordFeed records={dayRecords} editable onLabel={setLabel} />
            ) : (
              <p className="hint">当天暂无记录</p>
            )}
          </div>
        </section>
      </div>
    )
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-2">工作记录 · {months.reduce((sum, m) => sum + m.count, 0)} 条</h2>
          {[false, true].map((value) => (
            <button
              key={String(value)}
              type="button"
              className="btn btn-sm"
              aria-pressed={calendar === value}
              onClick={() => change({ calendar: value, day: selectedDay })}
            >
              {value ? '日历' : '时间线'}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn"
            onClick={() => backfill(calendar ? selectedDay : undefined)}
          >
            <Icon name="plus" />补录工作
          </button>
          <MoreActions label="更多记录操作" items={[
          ['标签管理', openLabelManager], ['记录回收站', openRecordTrash]
        ]} />
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input type="search" aria-label="搜索记录" placeholder="搜索正文或标签" className="input !w-auto min-w-[130px] flex-1"
          value={keyword} onChange={e => change({ keyword: e.target.value, day: '' })} />
        <select aria-label="标签" className="input !w-auto max-w-44" value={label} onChange={e => setLabel(e.target.value)}>
          <option value="">全部标签</option>
          {Array.from(new Set([...(result?.labels ?? []), label])).filter(Boolean).map(l =>
            <option key={l} value={l}>#{l}</option>)}
        </select>
        <select aria-label="工作类型" className="input !w-auto max-w-44" value={kind}
          onChange={e => change({ kind: e.target.value, day: '' })}>
          <option value="">全部类型</option>
          {Array.from(new Set([...(result?.kinds ?? []).map(k => ':' + k), kind])).filter(Boolean).map(k =>
            <option key={k} value={k}>{k.slice(1) || '未分类'}</option>)}
        </select>
        <div className="flex items-center gap-1">
          <input type="date" aria-label="起始日期" className="input !w-auto" value={dateFrom}
            onChange={e => change({ dateFrom: e.target.value, day: '' })} />
          至
          <input type="date" aria-label="结束日期" className="input !w-auto" value={dateTo}
            onChange={e => change({ dateTo: e.target.value, day: '' })} />
        </div>
        <button className="btn btn-sm" onClick={() => change({ ...initial, calendar })}>清空筛选</button>
      </div>
      {!invalid && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <input type="month" aria-label="定位年月" className="input !w-auto" value={month}
            onChange={e => {
              const key = e.target.value
              setSelectedDay(months.find(m => m.month === key)?.latest || (key ? monthStartKey(key) : ''))
            }} />
          <span className="hint">本月 {months.find(m => m.month === month)?.count ?? 0} 条</span>
          {older && <button className="btn btn-sm" onClick={() => setSelectedDay(older.latest)}><Icon name="left" /> {older.month} · {older.count} 条</button>}
          {newer && <button className="btn btn-sm" onClick={() => setSelectedDay(newer.latest)}>{newer.month} · {newer.count} 条 <Icon name="right" /></button>}
          {!calendar && <button className="btn btn-sm" onClick={() => setSelectedDay(today)}>今天</button>}
        </div>
      )}
      <div className="records-scroll" data-project-scroll>
      {invalid ? (
        <p role="alert" className="form-error">起始日期不能晚于结束日期</p>
      ) : loadError ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="form-error" role="alert">
            加载失败：{loadError}
          </p>
          <button type="button" className="btn btn-sm" onClick={() => setAttempt(n => n + 1)}>
            重试
          </button>
        </div>
      ) : loading ? (
        <p className="hint">正在加载…</p>
      ) : calendar ? (
        renderCalendar()
      ) : (
        <section ref={timeline} className="card">
          {list.length > 0 ? (
            <RecordFeed records={list} editable onLabel={setLabel} />
          ) : (
            <EmptyState icon="reports" title="没有匹配的工作记录">
              切换月份或调整筛选条件，也可以<button className="btn-link" onClick={() => backfill()}>补录工作</button>
            </EmptyState>
          )}
        </section>
      )}
      </div>
    </>
  )
}
