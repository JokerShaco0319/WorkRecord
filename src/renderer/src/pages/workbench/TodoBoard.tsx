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

export default function TodoBoard() {
  const { dataVersion, notifyDataChanged, toast, openTodoForm } = useAppActions()
  const [todos, setTodos] = useState<TodoItem[]>([])
  const [archivedCount, setArchivedCount] = useState(0)
  const [showArchive, setShowArchive] = useState(false)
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
    void apply(window.api.todos.toggle(todo.id, done))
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
    return <TodoArchivePanel archivedCount={archivedCount} onBack={() => setShowArchive(false)} />
  }

  const today = formatDateKey(new Date())

  return (
    <section className="mt-6" data-action="todo-board">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <h2>四象限待办</h2>
        <button type="button" className="btn btn-sm" onClick={() => setShowArchive(true)}>
          已归档 · {archivedCount}
        </button>
        <small className="hint">拖动待办可更换象限</small>
        <button type="button" className="btn btn-primary" onClick={() => openTodoForm()}>
          ＋ 新建待办
        </button>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 min-[760px]:grid-cols-2">
        {QUADRANTS.map((quadrant) => {
          const list = todos.filter((todo) => todo.quadrant === quadrant)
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
                  onClick={() => openTodoForm({ defaults: { quadrant } })}
                >
                  ＋ 添加
                </button>
              </div>

              {list.map((todo) => (
                <div
                  key={todo.id}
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
                      {todo.dueDate && (
                        <span className={!todo.done && todo.dueDate < today ? 'text-danger' : ''}>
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
              ))}
              {list.length === 0 && <p className="hint mt-2">暂无待办</p>}
            </section>
          )
        })}
      </div>
    </section>
  )
}
