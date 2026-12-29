import { useEffect, useState, type DragEvent } from 'react'
import type { ProjectSummary, WorkRecordItem } from '@shared/api'
import { formatDateKey, weekEndKey, weekStartKey } from '@shared/date'
import { WORK_KINDS } from '@shared/icons'
import { useAppActions } from '../../navigation'
import { droppedPaths, isFileDrag } from './fileDrop'

interface Filters {
  /** 'all' 全部项目，'none' 未归属项目，其余为项目 id */
  project: string
  /** 空字符串表示全部类型 */
  kind: string
  start: string
  end: string
  keyword: string
}

const EMPTY_FILTERS: Filters = { project: 'all', kind: '', start: '', end: '', keyword: '' }

export default function WeekTimeline() {
  const { dataVersion, notifyDataChanged, toast, openRecordForm, openFileInfo, confirm } =
    useAppActions()
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS)
  const [records, setRecords] = useState<WorkRecordItem[] | null>(null)
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [dropId, setDropId] = useState<number | null>(null)

  const today = formatDateKey(new Date())
  const weekStart = weekStartKey(today)
  const weekEnd = weekEndKey(today)
  // 跨周后上一周的日期条件自动失效
  const inWeek = (date: string): string => (date >= weekStart && date <= weekEnd ? date : '')
  const start = inWeek(filters.start)
  const end = inWeek(filters.end)
  const badRange = start !== '' && end !== '' && start > end
  const { project, kind, keyword } = filters

  useEffect(() => {
    let cancelled = false
    window.api.projects
      .list()
      .then((list) => {
        if (!cancelled) setProjects(list)
      })
      .catch(toast.error)
    return () => {
      cancelled = true
    }
  }, [dataVersion, toast])

  useEffect(() => {
    let cancelled = false
    window.api.records
      .list({
        projectId: project === 'all' ? undefined : project === 'none' ? null : Number(project),
        kind: kind || undefined,
        dateFrom: start || weekStart,
        dateTo: end || weekEnd,
        keyword
      })
      .then((list) => {
        if (!cancelled) setRecords(list)
      })
      .catch(toast.error)
    return () => {
      cancelled = true
    }
  }, [project, kind, keyword, start, end, weekStart, weekEnd, dataVersion, toast])

  function update(patch: Partial<Filters>): void {
    setFilters((current) => ({ ...current, ...patch }))
  }

  async function addAttachments(recordId: number, paths: string[]): Promise<void> {
    if (paths.length === 0) return
    try {
      await window.api.records.addAttachments(recordId, paths)
      notifyDataChanged()
      toast.show('附件已添加')
    } catch (cause) {
      toast.error(cause)
    }
  }

  async function chooseAttachments(recordId: number): Promise<void> {
    try {
      await addAttachments(recordId, await window.api.files.chooseLocalPaths())
    } catch (cause) {
      toast.error(cause)
    }
  }

  function remove(record: WorkRecordItem): void {
    confirm({
      title: '删除工作记录',
      message: (
        <>
          <p className="whitespace-pre-wrap">{record.content}</p>
          <p className="hint mt-2">同时解除这条记录的文件关联，保留原文件。</p>
        </>
      ),
      confirmLabel: '确认删除',
      danger: true,
      onConfirm: async () => {
        await window.api.records.remove(record.id)
        notifyDataChanged()
        toast.show('记录已删除')
      }
    })
  }

  function handleDragOver(event: DragEvent, recordId: number): void {
    if (!isFileDrag(event.dataTransfer)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    setDropId(recordId)
  }

  function handleDrop(event: DragEvent, recordId: number): void {
    if (!isFileDrag(event.dataTransfer)) return
    event.preventDefault()
    setDropId(null)
    void addAttachments(recordId, droppedPaths(event.dataTransfer))
  }

  const list = badRange ? [] : (records ?? [])
  const days = new Map<string, WorkRecordItem[]>()
  for (const record of list) {
    const day = days.get(record.date)
    if (day) day.push(record)
    else days.set(record.date, [record])
  }

  return (
    <section className="card mt-6 min-[1460px]:mt-4" data-action="week-timeline">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <h2>
          本周时间线
          <small className="hint ml-3 font-normal">
            {weekStart} 至 {weekEnd} · {list.length} 条
          </small>
        </h2>
        <button
          type="button"
          className="btn"
          onClick={() =>
            openRecordForm(
              project === 'all' || project === 'none'
                ? undefined
                : { defaults: { projectId: Number(project) } }
            )
          }
        >
          ＋ 补录工作
        </button>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-[13px]">
        <select
          className="input !w-auto max-w-[190px]"
          aria-label="项目范围"
          value={project}
          onChange={(event) => update({ project: event.target.value })}
        >
          <option value="all">全部项目</option>
          <option value="none">未归属项目</option>
          {projects.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <select
          className="input !w-auto"
          aria-label="工作类型"
          value={kind}
          onChange={(event) => update({ kind: event.target.value })}
        >
          <option value="">全部类型</option>
          {WORK_KINDS.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
        <input
          type="date"
          className="input !w-auto"
          aria-label="开始日期"
          min={weekStart}
          max={weekEnd}
          value={start}
          onChange={(event) => update({ start: event.target.value })}
        />
        <span className="hint">至</span>
        <input
          type="date"
          className="input !w-auto"
          aria-label="结束日期"
          min={weekStart}
          max={weekEnd}
          value={end}
          onChange={(event) => update({ end: event.target.value })}
        />
        <input
          type="search"
          className="input !w-auto flex-[1_1_160px] max-w-[320px]"
          placeholder="搜索内容或标签"
          value={keyword}
          onChange={(event) => update({ keyword: event.target.value })}
        />
        <button type="button" className="btn" onClick={() => setFilters(EMPTY_FILTERS)}>
          重置
        </button>
      </div>

      {badRange ? (
        <p className="form-error mt-4">结束日期须晚于或等于开始日期</p>
      ) : records === null ? (
        <p className="hint mt-4">正在加载…</p>
      ) : list.length === 0 ? (
        <p className="hint mt-4">暂无匹配记录</p>
      ) : (
        <div className="mt-4 ml-2 border-l-2 border-line pl-6">
          {[...days].map(([date, items]) => (
            <div key={date}>
              <h3 className="relative mt-4 mb-1 first:mt-0">
                <span className="absolute top-1.5 -left-[31px] size-3 rounded-full border-2 border-surface bg-[#4464ce]" />
                {date === today && '今天　'}
                {date}
              </h3>
              {items.map((record) => (
                <div
                  key={record.id}
                  className={`rounded-md border-b border-line px-2 py-3 ${dropId === record.id ? 'dropping' : ''}`}
                  data-record={record.id}
                  onDragOver={(event) => handleDragOver(event, record.id)}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                      setDropId(null)
                    }
                  }}
                  onDrop={(event) => handleDrop(event, record.id)}
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    <small className="hint">{record.time}</small>
                    <span className="tag">{record.projectName ?? '日常'}</span>
                    <small className="hint">
                      {record.kind}
                      {record.progress !== null && `　${record.progress}%`}
                    </small>
                    <span className="ml-auto flex flex-wrap gap-1 text-[13px]">
                      <button
                        type="button"
                        className="btn-link"
                        onClick={() => void chooseAttachments(record.id)}
                      >
                        ＋ 附件
                      </button>
                      <button
                        type="button"
                        className="btn-link"
                        onClick={() => openRecordForm({ record })}
                      >
                        编辑
                      </button>
                      <button type="button" className="btn-link" onClick={() => remove(record)}>
                        删除
                      </button>
                    </span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap">{record.content}</p>
                  {record.files.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {record.files.map((file) => (
                        <button
                          key={file.id}
                          type="button"
                          className={`tag max-w-full truncate ${file.missing ? 'line-through opacity-60' : ''}`}
                          title={file.missing ? '文件已移走或缺失' : `${file.projectName} / ${file.relPath}`}
                          onClick={() => openFileInfo({ projectId: file.projectId, fileId: file.id })}
                        >
                          ↗ {file.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
