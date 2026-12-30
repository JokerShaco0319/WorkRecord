import { useEffect, useState } from 'react'
import type { ProjectSummary, WorkRecordItem } from '@shared/api'
import {
  addMonthsToMonthKey,
  buildMonthGrid,
  formatDateKey,
  monthStartKey
} from '@shared/date'
import { errorMessage, useAppActions } from '../../navigation'
import RecordFeed from './RecordFeed'

const WEEKDAY_HEADERS = ['一', '二', '三', '四', '五', '六', '日']

export default function ProjectRecordsTab({ project }: { project: ProjectSummary }) {
  const { dataVersion, toast, navigate, openRecordForm } = useAppActions()
  const [records, setRecords] = useState<WorkRecordItem[] | null>(null)
  const [label, setLabel] = useState('')
  const [calendar, setCalendar] = useState(false)
  const today = formatDateKey(new Date())
  const [selectedDay, setSelectedDay] = useState(today)
  const projectId = project.id

  const [loadError, setLoadError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    window.api.records
      .list({ projectId })
      .then((list) => {
        if (cancelled) return
        setRecords(list)
        setLoadError('')
      })
      .catch((cause) => {
        if (cancelled) return
        setLoadError(errorMessage(cause))
        toast.error(cause)
      })
    return () => {
      cancelled = true
    }
  }, [projectId, dataVersion, toast, attempt])

  function retry(): void {
    setLoadError('')
    setAttempt((value) => value + 1)
  }

  const list = label ? (records ?? []).filter((item) => item.labels.includes(label)) : records ?? []

  /** 日历模式下默认补录到选中日期，保存后跳到记录所在日期 */
  function backfill(date?: string): void {
    openRecordForm({
      defaults: { projectId, date },
      lockProject: true,
      onSaved: (record) => setSelectedDay(record.date)
    })
  }

  function writeDaily(): void {
    navigate({
      page: 'workbench',
      compose: { key: Date.now(), projectName: project.name, files: [] }
    })
  }

  function renderCalendar() {
    const month = selectedDay.slice(0, 7)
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
              ‹
            </button>
            <b>{month}</b>
            <button
              type="button"
              className="btn btn-sm"
              aria-label="下个月"
              onClick={() => shiftMonth(1)}
            >
              ›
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
              ＋ 当日补录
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
          <h2 className="mr-2">工作记录 · {list.length}</h2>
          {label && (
            <button type="button" className="tag max-w-full truncate" onClick={() => setLabel('')}>
              #{label} ×
            </button>
          )}
          {[false, true].map((value) => (
            <button
              key={String(value)}
              type="button"
              className={`btn btn-sm ${calendar === value ? 'btn-primary' : ''}`}
              aria-pressed={calendar === value}
              onClick={() => setCalendar(value)}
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
            补录工作
          </button>
          <button type="button" className="btn btn-primary" onClick={writeDaily}>
            ＋ 写日报
          </button>
        </div>
      </div>

      {records === null && loadError ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="form-error" role="alert">
            加载失败：{loadError}
          </p>
          <button type="button" className="btn btn-sm" onClick={retry}>
            重试
          </button>
        </div>
      ) : records === null ? (
        <p className="hint">正在加载…</p>
      ) : calendar ? (
        renderCalendar()
      ) : (
        <section className="card">
          {list.length > 0 ? (
            <RecordFeed records={list} editable onLabel={setLabel} />
          ) : (
            <p className="hint">暂无工作记录</p>
          )}
        </section>
      )}
    </>
  )
}
