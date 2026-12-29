import { formatDateKey, weekdayCn } from '@shared/date'
import { PageHeader } from '../../components/AppShell'
import type { ComposePrefill } from '../../navigation'
import DailyComposer from './DailyComposer'
import TodoBoard from './TodoBoard'
import WeekTimeline from './WeekTimeline'

interface Props {
  /** 从项目或文件跳转时带入写日报的内容 */
  compose?: ComposePrefill
  /** 带入内容写进输入框后调用，避免再次应用 */
  onComposeConsumed: () => void
}

export default function WorkbenchPage({ compose, onComposeConsumed }: Props) {
  const now = new Date()

  return (
    <>
      <PageHeader title="工作台" hint={`${formatDateKey(now)} ${weekdayCn(now)}`} />
      <div className="workbench-layout">
        <div>
          <DailyComposer compose={compose} onComposeConsumed={onComposeConsumed} />
          <TodoBoard />
        </div>
        <WeekTimeline />
      </div>
    </>
  )
}
