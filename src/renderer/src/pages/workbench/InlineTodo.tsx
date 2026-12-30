import { useEffect, useRef, useState } from 'react'
import type { ProjectSummary, QuadrantIndex } from '@shared/api'
import { useSubmit } from '../../components/Modal'
import { useAppActions } from '../../navigation'
import { parseProjectMentions } from './mentions'
import SmartTextarea from './SmartTextarea'

interface Props {
  quadrant: QuadrantIndex
  text: string
  setText: (value: string) => void
  close: () => void
}

export default function InlineTodo({ quadrant, text, setText, close }: Props) {
  const { dataVersion, notifyDataChanged, toast, openTodoForm } = useAppActions()
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const ref = useRef<HTMLTextAreaElement>(null)
  const { busy, run, error, setError } = useSubmit()

  useEffect(() => { ref.current?.focus() }, [])
  useEffect(() => {
    let current = true
    window.api.projects.list({ recentFirst: true }).then((list) => {
      if (current) setProjects(list)
    }).catch(toast.error)
    return () => { current = false }
  }, [dataVersion, toast])

  function submit(detail: boolean): void {
    const { names, content } = parseProjectMentions(text)
    if (names.length > 1) return setError('一条待办只能关联一个项目')
    if (!content && !detail) return setError('请填写待办内容')
    const project = projects.find((p) => p.name.toLowerCase() === names[0]?.toLowerCase())
    const projectId = project?.id ?? null
    if (detail) {
      openTodoForm({
        defaults: { content, projectId, quadrant },
        projectName: !project ? names[0] : undefined,
        onSaved: () => setText('')
      })
      return
    }
    void run(async () => {
      await window.api.todos.create({ content, quadrant, projectId, projectName: project ? undefined : names[0] })
      setText('')
      notifyDataChanged()
      requestAnimationFrame(() => ref.current?.focus())
    })
  }

  return (
    <div className="my-2" onKeyDown={(event) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing && !busy) close()
    }}>
      <SmartTextarea todo inputRef={ref} value={text} onChange={(value) => { setText(value); setError('') }}
        onSubmit={() => submit(false)} readOnly={busy} tags={[]}
        projects={projects.filter((p) => p.status !== 2).map((p) => p.name)}
        hiddenProjects={projects.filter((p) => p.status === 2).map((p) => p.name)}
        className="input !min-h-[54px] text-sm" placeholder="输入待办，@ 选择项目" />
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
        <span className="hint mr-auto">回车连续添加</span>
        <button className="btn-link" type="button" disabled={busy} onClick={() => submit(true)}>详细设置</button>
        <button className="btn-link" type="button" disabled={busy} onClick={close}>收起</button>
      </div>
    </div>
  )
}
