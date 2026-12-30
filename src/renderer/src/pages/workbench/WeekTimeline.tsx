import { Icon, EmptyState } from '../../components/Ui'
import { MoreActions } from '../../components/ActionMenu'
import { useEffect, useState } from 'react'
import type { ProjectSummary, WorkRecordItem } from '@shared/api'
import { addDaysKey, formatDateKey, weekEndKey, weekStartKey } from '@shared/date'
import { WORK_KINDS } from '@shared/icons'
import Modal from '../../components/Modal'
import { useAppActions } from '../../navigation'
import { onLabelChange } from '../../labelChanges'
import RecordFeed from '../projects/RecordFeed'

interface Filters {
  project: string
  kind: string
  keyword: string
  label: string
  attachment: string
  start: string
  end: string
}

const EMPTY: Filters = {
  project: '', kind: '', keyword: '', label: '', attachment: '', start: '', end: ''
}

export default function WeekTimeline() {
  const [history, setHistory] = useState<Filters | null>(null)
  return (
    <section className="card" data-action="week-timeline">
      <Timeline onHistory={setHistory} />
      {history && (
        <Modal title="历史记录" width={860} onClose={() => setHistory(null)} dataAction="history">
          <Timeline initial={history} />
        </Modal>
      )}
    </section>
  )
}

function Timeline({ initial, onHistory }: {
  initial?: Filters
  onHistory?: (filters: Filters) => void
}) {
  const { dataVersion, openDailyReport, openLabelManager, openRecordTrash, toast, openRecordForm } = useAppActions()
  const [filters, setFilters] = useState(initial ?? EMPTY)
  useEffect(() => onLabelChange((previous, next) => {
    setFilters(current => current.label === previous ? { ...current, label: next } : current)
  }), [])
  const [showFilters, setShowFilters] = useState(!!initial)
  const [records, setRecords] = useState<WorkRecordItem[] | null>(null)
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [labels, setLabels] = useState<string[]>([])
  const [error, setError] = useState(false)
  const [limit, setLimit] = useState(100)
  const today = formatDateKey(new Date())
  const yesterday = addDaysKey(today, -1)
  const monday = weekStartKey(today)
  const sunday = weekEndKey(today)
  const { project, kind, label, keyword, attachment } = filters
  const projectId = project === 'none' ? null : project ? Number(project) : undefined
  const within = (date: string) => (initial || (date >= monday && date <= sunday)) ? date : ''
  const start = within(filters.start)
  const end = within(filters.end)
  const from = start || (initial ? undefined : monday)
  const to = end || (initial ? undefined : sunday)
  const invalid = Boolean(from && to && from > to)

  useEffect(() => {
    let cancelled = false
    Promise.all([window.api.projects.list(), window.api.records.listLabels()])
      .then(([items, tags]) => {
        if (!cancelled) {
          setProjects(items)
          setLabels(tags)
        }
      })
      .catch(toast.error)
    return () => { cancelled = true }
  }, [dataVersion, toast])

  useEffect(() => {
    if (invalid) return
    let cancelled = false
    setError(false)
    window.api.records.list({
      projectId,
      kind: kind || undefined,
      label: label || undefined,
      keyword,
      dateFrom: from,
      dateTo: to,
      hasFiles: attachment ? attachment === 'yes' : undefined,
      limit: limit + 1
    }).then((items) => {
      if (!cancelled) setRecords(items)
    }).catch((cause) => {
      if (!cancelled) {
        setError(true)
        toast.error(cause)
      }
    })
    return () => { cancelled = true }
  }, [dataVersion, projectId, kind, label, keyword, from, to, invalid, attachment, limit, toast])

  function update(patch: Partial<Filters>): void {
    setLimit(100)
    setFilters((current) => ({ ...current, ...patch }))
  }

  function day(date: string): void {
    if (onHistory && date < monday) onHistory({ ...filters, start: date, end: date })
    else update({ start: date, end: date })
  }

  const chips: [string, Partial<Filters>][] = []
  if (project) chips.push([projectId === null ? '未归属项目' :
    projects.find((p) => p.id === projectId)?.name ?? '指定项目', { project: '' }])
  if (kind) chips.push([kind, { kind: '' }])
  if (label) chips.push(['#' + label, { label: '' }])
  if (keyword) chips.push(['搜索 · ' + keyword, { keyword: '' }])
  if (attachment) chips.push([attachment === 'yes' ? '有附件' : '无附件', { attachment: '' }])
  if (start || end) chips.push([
    start === end ? start : (start || '最早') + ' 至 ' + (end || '最近'),
    { start: '', end: '' }
  ])
  const list = records?.slice(0, limit) ?? []
  const more = !!records && records.length > limit
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto">{initial ? '查询结果' : '本周时间线'}
          <small className="hint ml-2 font-normal">{invalid || error ? '—' : list.length}{more && '+'} 条</small>
        </h2>
        {onHistory && <button className="btn-link text-sm" onClick={() => openDailyReport(today)}>今日日报</button>}
        {onHistory && (
          <button type="button" className="btn-link text-sm"
            onClick={() => onHistory({ ...filters, start: addDaysKey(today, -29), end: today })}>
            历史记录
          </button>
        )}
        <button type="button" className="btn btn-sm" aria-expanded={showFilters}
          onClick={() => setShowFilters(!showFilters)}><Icon name="filter" />{showFilters ? '收起筛选' : '筛选'}</button>
        <button type="button" className="btn btn-sm" onClick={() =>
          openRecordForm({ defaults: { projectId, date: start && start === end ? start : undefined } })
        }><Icon name="plus" />补录工作</button>
        <MoreActions label="更多记录操作" items={[
          ['标签管理', openLabelManager], ['记录回收站', openRecordTrash]
        ]} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1 text-sm">
        <button type="button" className="period-btn" aria-pressed={start === today && end === today}
          onClick={() => day(today)}>今天</button>
        <button type="button" className="period-btn" aria-pressed={start === yesterday && end === yesterday}
          onClick={() => day(yesterday)}>昨天</button>
        <button type="button" className="period-btn" aria-pressed={from === monday && to === sunday}
          onClick={() => update({ start: initial ? monday : '', end: initial ? sunday : '' })}>本周</button>
        {!initial && <small className="hint ml-auto">{monday.slice(5)} 至 {sunday.slice(5)}</small>}
      </div>
      {showFilters && (
        <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,145px),1fr))] gap-2 text-[13px]">
          <input type="search" className="input" aria-label="搜索工作记录" placeholder="搜索内容或标签"
            value={keyword} onChange={(e) => update({ keyword: e.target.value })} />
          <select className="input" aria-label="项目范围" value={project}
            onChange={(e) => update({ project: e.target.value })}>
            <option value="">全部项目</option>
            <option value="none">未归属项目</option>
            {projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <select className="input" aria-label="工作标签" value={label}
            onChange={(e) => update({ label: e.target.value })}>
            <option value="">全部标签</option>
            {labels.map((item) => <option key={item} value={item}>#{item}</option>)}
          </select>
          <select className="input" aria-label="工作类型" value={kind}
            onChange={(e) => update({ kind: e.target.value })}>
            <option value="">全部类型</option>
            {WORK_KINDS.map((item) => <option key={item}>{item}</option>)}
          </select>
          <select className="input" aria-label="附件状态" value={attachment}
            onChange={(e) => update({ attachment: e.target.value })}>
            <option value="">全部附件状态</option>
            <option value="yes">有附件</option>
            <option value="no">无附件</option>
          </select>
          <input className="input" type="date" aria-label="开始日期" title="开始日期"
            min={initial ? undefined : monday} max={initial ? undefined : sunday}
            value={start} onChange={(e) => update({ start: e.target.value })} />
          <input className="input" type="date" aria-label="结束日期" title="结束日期"
            min={initial ? undefined : monday} max={initial ? undefined : sunday}
            value={end} onChange={(e) => update({ end: e.target.value })} />
        </div>
      )}
      {chips.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {chips.map(([text, reset]) => (
            <button type="button" key={Object.keys(reset)[0]} className="tag max-w-full truncate"
              title={'移除条件 ' + text} onClick={() => update(reset)}>{text} <Icon name="close" /></button>
          ))}
          <button type="button" className="btn-link text-xs" onClick={() => update(EMPTY)}>清空筛选</button>
        </div>
      )}
      {invalid ? <p className="form-error mt-3">结束日期不能早于开始日期</p>
        : error ? <p className="form-error mt-3">无法加载工作记录</p>
        : !records ? <p className="hint mt-3">正在加载…</p>
        : !list.length ? <EmptyState icon="reports" title={chips.length ? '没有匹配的记录' : '暂无工作记录'}>
          {chips.length ? '调整项目、标签或日期，或清空筛选查看全部记录。' :
            '在上方输入工作内容，按 Enter 保存。过去的工作可用「补录工作」添加。'}
        </EmptyState>
        : <RecordFeed onDaily={openDailyReport} records={list} editable showProject onLabel={(value) => update({ label: value })} />}
      {!invalid && !error && more && (
        <button type="button" className="btn mt-3 w-full" onClick={() => setLimit(limit + 100)}>加载更多记录</button>
      )}
    </>
  )
}
