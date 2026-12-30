import { PagedItems } from '../../components/PagedItems'
import { Icon } from '../../components/Ui'
import { useProjectScroll } from './projectBrowsing'
import { useState } from 'react'
import TodoDone from '../workbench/TodoDone'
import type { ProjectOverview, TodoItem } from '@shared/api'
import { formatDateKey, formatMonthDay } from '@shared/date'
import { QUADRANT_LABELS } from '@shared/icons'
import { useAppActions, type ProjectTab } from '../../navigation'
import RecordFeed from './RecordFeed'

export default function ProjectOverviewTab({ overview }: { overview: ProjectOverview }) {
  const { navigate, notifyDataChanged, toast, openRecordForm, openTodoForm } = useAppActions()
  const { project, recentRecords, openTodos } = overview
  useProjectScroll(project.id, 'overview')
  const [completed, setCompleted] = useState<TodoItem | null>(null)
  const today = formatDateKey(new Date())

  const shortcuts: { tab: ProjectTab; label: string; count: number }[] = [
    { tab: 'records', label: '工作记录', count: project.recordCount },
    { tab: 'assets', label: '项目资产', count: project.assetCount },
    { tab: 'files', label: '项目文件', count: project.fileCount }
  ]

  function openTab(tab: ProjectTab): void {
    navigate({ page: 'project-detail', projectId: project.id, tab })
  }

  async function complete(todo: TodoItem): Promise<void> {
    try {
      await window.api.todos.toggle(todo.id, true)
      setCompleted(todo)
    } catch (cause) {
      toast.error(cause)
    } finally {
      notifyDataChanged()
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <p className="min-w-0 flex-1 basis-[260px] whitespace-pre-wrap text-muted">
          {project.description || '暂无项目说明'}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn"
            onClick={() =>
              openRecordForm({ defaults: { projectId: project.id }, lockProject: true })
            }
          >
            补录工作
          </button>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,200px),1fr))] gap-4">
        {shortcuts.map((item) => (
          <button
            key={item.tab}
            type="button"
            className="card text-left hover:border-accent/50"
            data-action={`metric-${item.tab}`}
            onClick={() => openTab(item.tab)}
          >
            <b className="block">{item.label}</b>
            <span className="text-[22px]">{item.count} <Icon name="link" /></span>
          </button>
        ))}
      </div>

      <div className="mt-4 grid grid-cols-1 items-start gap-4 min-[980px]:grid-cols-[minmax(0,2fr)_minmax(270px,1fr)]">
        <section className="card">
          <div className="flex items-center justify-between gap-2">
            <h2>近期工作</h2>
            <button type="button" className="btn btn-sm" onClick={() => openTab('records')}>
              查看全部
            </button>
          </div>
          <div className="mt-3">
            {recentRecords.length > 0 ? (
              <RecordFeed records={recentRecords} />
            ) : (
              <p className="hint">点击「记录工作」添加第一条记录。</p>
            )}
          </div>
        </section>

        <section className="card">
          <div className="flex items-center justify-between gap-2">
            <h2>工作计划</h2>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => openTodoForm({ defaults: { projectId: project.id } })}
            >
              <Icon name="plus" />新建待办
            </button>
          </div>
          {completed && <TodoDone todo={completed} dismiss={() => setCompleted(null)} />}
          <PagedItems items={openTodos} render={todo => (
            <div key={todo.id} className="border-b border-line py-2.5" data-todo={todo.id}>
              <small className="hint">
                {QUADRANT_LABELS[todo.quadrant]}
                {todo.dueDate && (
                  <span className={`ml-3 ${todo.dueDate < today ? 'text-danger' : ''}`}>
                    截止 {formatMonthDay(todo.dueDate)}
                  </span>
                )}
              </small>
              <p className="whitespace-pre-wrap">{todo.content}</p>
              <div className="flex justify-end gap-1 text-[13px]">
                <button type="button" className="btn-link" onClick={() => openTodoForm({ todo })}>
                  编辑
                </button>
                <button type="button" className="btn-link" onClick={() => void complete(todo)}>
                  完成
                </button>
              </div>
            </div>
          )} />
          {openTodos.length === 0 && <p className="hint mt-3">点击「新建待办」安排下一步工作。</p>}
        </section>
      </div>
    </>
  )
}
