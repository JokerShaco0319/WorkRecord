import { useState, type FormEvent } from 'react'
import type { QuadrantIndex } from '@shared/api'
import { QUADRANT_LABELS } from '@shared/icons'
import { useAppActions, type TodoFormOptions } from '../navigation'
import Modal, { submitOnEnter, useSubmit } from './Modal'
import { ProjectSelect } from './ProjectFormModal'

export default function TodoFormModal({
  todo,
  defaults,
  lockProject,
  onSaved,
  onClose
}: TodoFormOptions & { onClose: () => void }) {
  const { notifyDataChanged, toast } = useAppActions()
  const [content, setContent] = useState(todo?.content ?? '')
  const [quadrant, setQuadrant] = useState<QuadrantIndex>(todo?.quadrant ?? defaults?.quadrant ?? 0)
  const [projectId, setProjectId] = useState<number | null>(
    todo ? todo.projectId : (defaults?.projectId ?? null)
  )
  const [dueDate, setDueDate] = useState(todo?.dueDate ?? '')
  const { busy, error, setError, run } = useSubmit()

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (!content.trim()) {
      setError('请填写待办内容')
      return
    }
    void run(async () => {
      const input = { content: content.trim(), quadrant, projectId, dueDate: dueDate || null }
      const saved = todo
        ? await window.api.todos.update(todo.id, input)
        : await window.api.todos.create(input)
      notifyDataChanged()
      toast.show(todo ? '待办已保存' : '待办已创建')
      onClose()
      onSaved?.(saved)
    })
  }

  return (
    <Modal title={todo ? '编辑待办' : '新建待办'} onClose={onClose}>
      <form className="grid gap-3.5" onSubmit={submit}>
        <label className="field">
          <span>待办内容</span>
          <textarea
            className="input"
            autoFocus
            required
            value={content}
            onChange={(event) => setContent(event.target.value)}
            onKeyDown={submitOnEnter}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="field">
            <span>象限</span>
            <select
              className="input"
              value={quadrant}
              onChange={(event) => setQuadrant(Number(event.target.value) as QuadrantIndex)}
            >
              {QUADRANT_LABELS.map((label, index) => (
                <option key={label} value={index}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>截止日期（可选）</span>
            <input
              type="date"
              className="input"
              value={dueDate}
              onChange={(event) => setDueDate(event.target.value)}
            />
          </label>
        </div>
        <label className="field">
          <span>所属项目</span>
          <ProjectSelect
            value={projectId}
            onChange={setProjectId}
            emptyLabel="个人待办"
            disabled={lockProject}
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <small className="hint mr-auto">Enter 保存 · Shift + Enter 换行</small>
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            保存
          </button>
        </div>
      </form>
    </Modal>
  )
}
