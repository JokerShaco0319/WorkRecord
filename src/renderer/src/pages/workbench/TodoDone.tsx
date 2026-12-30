import { Icon } from '../../components/Ui'
import type { TodoItem } from '@shared/api'
import { formatDateKey, formatTimeHm } from '@shared/date'
import { useAppActions } from '../../navigation'

export default function TodoDone({ todo, dismiss }: { todo: TodoItem; dismiss: () => void }) {
  const { openRecordForm, notifyDataChanged, toast } = useAppActions()

  function record(): void {
    const now = new Date()
    openRecordForm({
      title: '记录到日报',
      defaults: {
        projectId: todo.projectId,
        content: todo.content,
        date: formatDateKey(now),
        time: formatTimeHm(now)
      },
      onSaved: dismiss
    })
  }

  async function undo(): Promise<void> {
    try {
      await window.api.todos.toggle(todo.id, false)
      dismiss()
      notifyDataChanged()
    } catch (cause) {
      toast.error(cause)
    }
  }

  return (
    <div className="my-2 flex flex-wrap items-center gap-2 rounded-md bg-accent-soft p-2 text-sm">
      <span className="min-w-0 flex-1 truncate" title={todo.content}>已完成 · {todo.content}</span>
      <button className="btn-link" type="button" onClick={record}>记录到日报</button>
      <button className="btn-link" type="button" onClick={() => void undo()}>撤销</button>
      <button type="button" aria-label="关闭完成提示" onClick={dismiss}><Icon name="close" /></button>
    </div>
  )
}
