import { useState, type FormEvent } from 'react'
import { WORK_KINDS } from '@shared/icons'
import { useAppActions } from '../navigation'
import Modal, { submitOnEnter, useSubmit } from './Modal'
import { ProjectSelect } from './ProjectFormModal'

export default function QuickCaptureModal({ onClose }: { onClose: () => void }) {
  const { notifyDataChanged, toast } = useAppActions()
  const [content, setContent] = useState('')
  const [projectId, setProjectId] = useState<number | null>(null)
  const [kind, setKind] = useState('')
  const [progress, setProgress] = useState('')
  const { busy, error, run } = useSubmit()

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (!content.trim()) return
    void run(async () => {
      await window.api.capture.submit({
        content: content.trim(),
        projectId,
        kind,
        progress: progress === '' ? null : Number(progress)
      })
      notifyDataChanged()
      toast.show('已保存到今日时间线')
      onClose()
    })
  }

  return (
    <Modal title="快捷记录" onClose={onClose} dataAction="quick-capture-modal">
      <form className="grid gap-3.5" onSubmit={submit}>
        <textarea
          className="input"
          autoFocus
          required
          placeholder="刚刚做了什么？"
          value={content}
          onChange={(event) => setContent(event.target.value)}
          onKeyDown={submitOnEnter}
        />
        <div className="grid grid-cols-[minmax(0,1fr)_auto_92px] gap-2.5">
          <ProjectSelect value={projectId} onChange={setProjectId} emptyLabel="未指定项目" />
          <select
            className="input"
            aria-label="类型"
            value={kind}
            onChange={(event) => setKind(event.target.value)}
          >
            <option value="">不分类</option>
            {WORK_KINDS.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
          <input
            type="number"
            className="input"
            min={0}
            max={100}
            step={1}
            placeholder="进度 %"
            aria-label="进度"
            value={progress}
            onChange={(event) => setProgress(event.target.value)}
          />
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions !mt-0 !justify-between">
          <small className="hint">Enter 保存 · Shift + Enter 换行</small>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            保存
          </button>
        </div>
      </form>
    </Modal>
  )
}
