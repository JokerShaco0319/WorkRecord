import { PagedItems } from '../../components/PagedItems'
import { Icon } from '../../components/Ui'
import InlineTodo from './InlineTodo'
import TodoDone from './TodoDone'
import { useEffect, useState, type DragEvent } from 'react'
import type { QuadrantIndex, TodoItem } from '@shared/api'
import { formatDateKey, formatMonthDay } from '@shared/date'
import { QUADRANT_LABELS } from '@shared/icons'
import { useAppActions } from '../../navigation'
import TodoArchivePanel from './TodoArchivePanel'

const QUADRANT_COLORS = ['#d96254', '#436ad3', '#d39935', '#4f9886'] as const
const QUADRANTS: readonly QuadrantIndex[] = [0, 1, 2, 3]
/** 待办拖拽专用类型，与文件拖入互不干扰 */
const DRAG_TYPE = 'application/x-workrecord-todo'

export default function TodoBoard({ todoTarget }: { todoTarget?: { id: number; archived?: boolean } }) {
  const { dataVersion, notifyDataChanged, toast, openTodoForm, confirm, openRecordForm } = useAppActions()
  const [drafts, setDrafts] = useState(['', '', '', ''])
  const [adding, setAdding] = useState<QuadrantIndex | null>(null)
  const [completed, setCompleted] = useState<TodoItem | null>(null)
  const [todos, setTodos] = useState<TodoItem[]>([])
  const [archivedCount, setArchivedCount] = useState(0)
  const [showArchive, setShowArchive] = useState(false)
  const [archiveFocus, setArchiveFocus] = useState<number>()
  useEffect(() => {
    if (todoTarget) {
      setArchiveFocus(todoTarget.archived ? todoTarget.id : undefined)
      setShowArchive(!!todoTarget.archived)
    }
  }, [todoTarget])
  const [overQuadrant, setOverQuadrant] = useState<QuadrantIndex | null>(null)

  useEffect(() => {
    let cancelled = false
    Promise.all([
      window.api.todos.listActive(),
      window.api.todos.listArchived({ page: 1, pageSize: 1 })
    ])
      .then(([active, archive]) => {
        if (cancelled) return
        setTodos(active)
        setArchivedCount(archive.total)
      })
      .catch(toast.error)
    return () => {
      cancelled = true
    }
  }, [dataVersion, toast])

  async function apply(change: Promise<unknown>, message?: string): Promise<void> {
    try {
      await change
      if (message) toast.show(message)
    } catch (cause) {
      toast.error(cause)
    } finally {
      // 失败时也重新读取，撤销界面上的乐观更新
      notifyDataChanged()
    }
  }

  function toggle(todo: TodoItem, done: boolean): void {
    setTodos((list) => list.map((item) => (item.id === todo.id ? { ...item, done } : item)))
    void apply(window.api.todos.toggle(todo.id, done).then((saved) => {
      if (done) setCompleted(saved)
      else setCompleted((last) => last?.id === todo.id ? null : last)
    }))
  }

  function handleDragOver(event: DragEvent, quadrant: QuadrantIndex): void {
    if (!event.dataTransfer.types.includes(DRAG_TYPE)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    setOverQuadrant(quadrant)
  }

  function handleDrop(event: DragEvent, quadrant: QuadrantIndex): void {
    if (!event.dataTransfer.types.includes(DRAG_TYPE)) return
    event.preventDefault()
    setOverQuadrant(null)
    const id = Number(event.dataTransfer.getData(DRAG_TYPE))
    const todo = todos.find((item) => item.id === id)
    if (!todo || todo.quadrant === quadrant) return
    void apply(window.api.todos.moveQuadrant(id, quadrant))
  }

  if (showArchive) {
    return <TodoArchivePanel key={archiveFocus} focusId={archiveFocus} archivedCount={archivedCount}
      onBack={() => { setShowArchive(false); setArchiveFocus(undefined) }} />
  }

  const today = formatDateKey(new Date())
  const doneIds = todos.filter((todo) => todo.done).map((todo) => todo.id)

  function archiveCompleted(): void {
    confirm({
      title: '归档已完成待办',
      message: `将四个象限的 ${doneIds.length} 条已完成待办移入归档？可从归档列表恢复。`,
      confirmLabel: '确认归档',
      onConfirm: async () => {
        await window.api.todos.setArchived(doneIds, true)
        setCompleted(null)
        notifyDataChanged()
        toast.show(`已归档 ${doneIds.length} 条待办`)
      }
    })
  }

  function renderItem(todo: TodoItem) {
    return (
      <div
        key={todo.id}
        data-todo={todo.id}
        className="cursor-grab pt-2"
        draggable
        onDragStart={(event) => {
          event.dataTransfer.setData(DRAG_TYPE, String(todo.id))
          event.dataTransfer.effectAllowed = 'move'
        }}
        onDragEnd={() => setOverQuadrant(null)}
      >
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-1.5 shrink-0"
            checked={todo.done}
            onChange={(event) => toggle(todo, event.target.checked)}
          />
          <span
            className={`min-w-0 whitespace-pre-wrap ${todo.done ? 'text-muted line-through' : ''}`}
          >
            {todo.content}
          </span>
        </label>
        <div className="flex flex-wrap items-center justify-between gap-2 pl-[21px]">
          <small className="hint">
            {todo.projectName ?? '个人待办'}
            {todo.completedDate && <span> · {formatMonthDay(todo.completedDate)} 完成</span>}
            {todo.sourceRecordId && (
              <button type="button" className="btn-link ml-1"
                onClick={() => void window.api.records.get(todo.sourceRecordId!)
                  .then((record) => openRecordForm({ record })).catch(toast.error)}>
                来源记录
              </button>
            )}
            {!todo.done && todo.dueDate && (
              <span className={todo.dueDate < today ? 'text-danger' : ''}>
                　截止 {formatMonthDay(todo.dueDate)}
              </span>
            )}
          </small>
          <span className="flex gap-1 text-[13px]">
            <button
              type="button"
              className="btn-link"
              onClick={() => void apply(window.api.todos.archive(todo.id), '待办已归档')}
            >
              归档
            </button>
            <button type="button" className="btn-link" onClick={() => openTodoForm({ todo })}>
              编辑
            </button>
          </span>
        </div>
      </div>
    )
  }

  return (
    <section data-action="todo-board">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <h2>四象限待办</h2>
        <button type="button" className="btn btn-sm" onClick={() => setShowArchive(true)}>
          已归档 · {archivedCount}
        </button>
        {doneIds.length > 0 && (
          <button type="button" className="btn-link text-[13px]" onClick={archiveCompleted}>
            归档已完成 · {doneIds.length}
          </button>
        )}
        <button type="button" className="btn btn-primary" onClick={() => openTodoForm()}>
          <Icon name="plus" /> 新建待办
        </button>
      </div>

      {completed && todos.some((t) => t.id === completed.id && t.done) && (
        <TodoDone todo={completed} dismiss={() => setCompleted(null)} />
      )}
      {todos.length === 0 && <p className="hint mt-2">选择象限中的「添加」快速安排待办，拖动待办可更换象限。</p>}
      <div className="mt-3 grid grid-cols-1 gap-3 min-[760px]:grid-cols-2">
        {QUADRANTS.map((quadrant) => {
          const list = todos.filter((todo) => todo.quadrant === quadrant)
          const finished = list.filter((t) => t.done).sort((a, b) =>
            (b.completedDate ?? '').localeCompare(a.completedDate ?? '') || b.id - a.id)
          return (
            <section
              key={quadrant}
              className={`card min-h-[124px] min-[1460px]:min-h-[clamp(150px,20vh,300px)] !px-4 !py-3 ${overQuadrant === quadrant ? 'dropping' : ''}`}
              style={{ borderTop: `3px solid ${QUADRANT_COLORS[quadrant]}` }}
              data-quadrant={quadrant}
              onDragOver={(event) => handleDragOver(event, quadrant)}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setOverQuadrant(null)
                }
              }}
              onDrop={(event) => handleDrop(event, quadrant)}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[15px]">{QUADRANT_LABELS[quadrant]}</h3>
                <button
                  type="button"
                  className="btn-link text-[13px]"
                  aria-label={QUADRANT_LABELS[quadrant] + (adding === quadrant ? '收起输入框' : '添加待办')}
                  aria-expanded={adding === quadrant}
                  onClick={() => setAdding(adding === quadrant ? null : quadrant)}
                >
                  {adding === quadrant ? '收起' : drafts[quadrant] ? '继续输入' : <> <Icon name="plus" /> 添加</>}
                </button>
              </div>

              {adding === quadrant && (
                <InlineTodo
                  quadrant={quadrant}
                  text={drafts[quadrant]}
                  setText={(value) => setDrafts((current) =>
                    current.map((item, index) => index === quadrant ? value : item)
                  )}
                  close={() => setAdding(null)}
                />
              )}
              <PagedItems items={list.filter(todo => !todo.done)} target={todoTarget} render={renderItem} />
              {finished.length > 0 && (
                <details className="mt-2 border-t border-line pt-2" data-action="completed-todos">
                  <summary className="cursor-pointer text-[13px] text-muted">
                    已完成 {finished.length} · 今天 {finished.filter((t) => t.completedDate === today).length}
                  </summary>
                  <PagedItems items={finished} target={todoTarget} render={renderItem} />
                </details>
              )}
              {todos.length > 0 && list.length === 0 && adding !== quadrant && <p className="hint mt-2">暂无待办</p>}
            </section>
          )
        })}
      </div>
    </section>
  )
}
