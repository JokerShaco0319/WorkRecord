import { useEffect, useState } from 'react'
import type { PagedResult, ProjectSummary, QuadrantIndex, TodoItem } from '@shared/api'
import { QUADRANT_LABELS } from '@shared/icons'
import { useAppActions } from '../../navigation'

const PAGE_SIZE = 8

interface Filters {
  keyword: string
  /** 'all' 全部项目，'personal' 个人待办，其余为项目 id */
  project: string
  /** 空字符串表示全部象限 */
  quadrant: string
  month: string
}

const EMPTY_FILTERS: Filters = { keyword: '', project: 'all', quadrant: '', month: '' }

interface Props {
  focusId?: number
  archivedCount: number
  onBack: () => void
}

export default function TodoArchivePanel({ archivedCount, onBack, focusId }: Props) {
  const { dataVersion, notifyDataChanged, toast } = useAppActions()
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS)
  const [selected, setSelected] = useState<number[]>([])
  const [restoring, setRestoring] = useState(false)
  const [page, setPage] = useState(1)
  const [locating, setLocating] = useState(focusId)
  const [result, setResult] = useState<PagedResult<TodoItem> | null>(null)
  const [months, setMonths] = useState<string[]>([])
  const [projects, setProjects] = useState<ProjectSummary[]>([])

  useEffect(() => {
    let cancelled = false
    Promise.all([window.api.projects.list(), window.api.todos.listArchiveMonths()])
      .then(([projectList, monthList]) => {
        if (cancelled) return
        setProjects(projectList)
        setMonths(monthList)
        // 所选月份的待办全部恢复后，回到全部月份
        setFilters((current) =>
          current.month && !monthList.includes(current.month) ? { ...current, month: '' } : current
        )
      })
      .catch(toast.error)
    return () => {
      cancelled = true
    }
  }, [dataVersion, toast])

  useEffect(() => {
    let cancelled = false
    const { keyword, project, quadrant, month } = filters
    window.api.todos
      .listArchived({
        keyword,
        projectId: project === 'all' ? undefined : project === 'personal' ? null : Number(project),
        quadrant: quadrant === '' ? undefined : (Number(quadrant) as QuadrantIndex),
        month: month || undefined,
        page,
        focusId: locating,
        pageSize: PAGE_SIZE
      })
      .then((next) => {
        if (cancelled) return
        if (locating !== undefined) {
          setPage(next.page)
          setLocating(undefined)
        }
        const lastPage = Math.max(1, Math.ceil(next.total / PAGE_SIZE))
        if (next.page > lastPage) setPage(lastPage)
        else setResult(next)
      })
      .catch(toast.error)
    return () => {
      cancelled = true
    }
  }, [filters, page, dataVersion, toast, locating])

  useEffect(() => {
    setSelected([])
  }, [page, filters, dataVersion])

  async function restoreSelected(): Promise<void> {
    if (!selected.length || restoring) return
    setRestoring(true)
    try {
      await window.api.todos.setArchived(selected, false)
      toast.show(`已恢复 ${selected.length} 条待办到原象限`)
      setSelected([])
      notifyDataChanged()
    } catch (cause) {
      toast.error(cause)
    } finally {
      setRestoring(false)
    }
  }

  function update(patch: Partial<Filters>): void {
    setFilters((current) => ({ ...current, ...patch }))
    setPage(1)
  }

  async function restore(todo: TodoItem): Promise<void> {
    try {
      await window.api.todos.restore(todo.id)
      notifyDataChanged()
      toast.show(`已恢复至「${QUADRANT_LABELS[todo.quadrant]}」`)
    } catch (cause) {
      toast.error(cause)
    }
  }

  const total = result?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <section className="card" data-action="todo-archive">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <h2>归档待办 · {archivedCount}</h2>
        <button type="button" className="btn btn-sm" onClick={onBack}>
          返回四象限
        </button>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-[13px]">
        <input
          type="search"
          className="input !w-[220px]"
          placeholder="搜索归档待办"
          value={filters.keyword}
          onChange={(event) => update({ keyword: event.target.value })}
        />
        <select
          className="input !w-auto max-w-[190px]"
          aria-label="归档项目"
          value={filters.project}
          onChange={(event) => update({ project: event.target.value })}
        >
          <option value="all">全部项目</option>
          <option value="personal">个人待办</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
        <select
          className="input !w-auto"
          aria-label="归档象限"
          value={filters.quadrant}
          onChange={(event) => update({ quadrant: event.target.value })}
        >
          <option value="">全部象限</option>
          {QUADRANT_LABELS.map((label, index) => (
            <option key={label} value={index}>
              {label}
            </option>
          ))}
        </select>
        <select
          className="input !w-auto"
          aria-label="归档月份"
          value={filters.month}
          onChange={(event) => update({ month: event.target.value })}
        >
          <option value="">全部月份</option>
          {months.map((month) => (
            <option key={month} value={month}>
              {month}
            </option>
          ))}
        </select>
        <button type="button" className="btn" onClick={() => update(EMPTY_FILTERS)}>
          清空筛选
        </button>
      </div>

      {result && result.items.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={restoring}
              checked={result.items.every((todo) => selected.includes(todo.id))}
              onChange={(e) => setSelected(e.target.checked ? result.items.map((t) => t.id) : [])} />
            全选本页
          </label>
          <button type="button" className="btn btn-sm" disabled={!selected.length || restoring}
            onClick={() => void restoreSelected()}>恢复所选 · {selected.length}</button>
        </div>
      )}
      <div className="mt-2">
        {result?.items.map((todo) => (
          <div
            key={todo.id} data-todo={todo.id}
            className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3.5 border-b border-line py-2"
          >
            <input type="checkbox" checked={selected.includes(todo.id)} disabled={restoring}
              aria-label={'选择 ' + todo.content}
              onChange={(e) => setSelected(e.target.checked
                ? [...selected, todo.id] : selected.filter((id) => id !== todo.id))} />
            <div>
              <p className="whitespace-pre-wrap font-bold">{todo.content}</p>
              <small className="hint">
                {todo.archivedDate} · {todo.projectName ?? '个人待办'} · {QUADRANT_LABELS[todo.quadrant]} ·{' '}
                {todo.done ? '已完成' : '未完成'}
              </small>
            </div>
            <button type="button" className="btn btn-sm" disabled={restoring} onClick={() => void restore(todo)}>
              恢复
            </button>
          </div>
        ))}
        {result && total === 0 && <p className="hint py-3">没有符合条件的归档待办</p>}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5">
        <small className="hint">共 {total} 项</small>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            className="btn btn-sm"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            上一页
          </button>
          <span className="hint">
            {page} / {pages}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={page >= pages}
            onClick={() => setPage(page + 1)}
          >
            下一页
          </button>
        </div>
      </div>
    </section>
  )
}
