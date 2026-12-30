import { useEffect, useState } from 'react'
import { formatDateKey, weekdayCn } from '@shared/date'
import { PageHeader } from '../../components/AppShell'
import type { ComposePrefill } from '../../navigation'
import DailyComposer from './DailyComposer'
import TodoBoard from './TodoBoard'
import WeekTimeline from './WeekTimeline'

interface Props {
  todoTarget?: { id: number; archived?: boolean }
  /** 从项目或文件跳转时带入写日报的内容 */
  compose?: ComposePrefill
  /** 带入内容写进输入框后调用，避免再次应用 */
  onComposeConsumed: () => void
}

export default function WorkbenchPage({ todoTarget, compose, onComposeConsumed }: Props) {
  const now = new Date()
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('workrecord.todos.collapsed') === '1')
  const [tasks, setTasks] = useState(false)
  useEffect(() => {
    if (todoTarget) {
      setTasks(true)
      setCollapsed(false)
    }
  }, [todoTarget])
  function toggle(): void {
    localStorage.setItem('workrecord.todos.collapsed', collapsed ? '0' : '1')
    setCollapsed(!collapsed)
  }

  return (
    <>
      <PageHeader title="工作台" hint={`${formatDateKey(now)} ${weekdayCn(now)}`} />
      <DailyComposer compose={compose} onComposeConsumed={onComposeConsumed} />
      <div className="mt-3 flex items-center gap-2 min-[1180px]:justify-end">
        <button type="button" className="btn btn-sm min-[1180px]:hidden" aria-pressed={!tasks}
          onClick={() => setTasks(false)}>工作记录</button>
        <button type="button" className="btn btn-sm min-[1180px]:hidden" aria-pressed={tasks}
          onClick={() => setTasks(true)}>四象限待办</button>
        <button type="button" className="btn-link text-sm max-[1179px]:hidden" onClick={toggle}
          aria-expanded={!collapsed}>{collapsed ? '展开四象限待办' : '收起四象限待办'}</button>
      </div>
      <div className="workbench-layout" data-collapsed={collapsed} data-tasks={tasks}>
        <div className="work-feed"><WeekTimeline /></div>
        <div className="work-todos"><TodoBoard todoTarget={todoTarget} /></div>
      </div>
    </>
  )
}
