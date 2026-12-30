import { Icon } from './Ui'
import { useState, type FormEvent } from 'react'
import type { QuadrantIndex } from '@shared/api'
import { QUADRANT_LABELS } from '@shared/icons'
import { useAppActions, type TodoFormOptions } from '../navigation'
import Modal, { submitOnEnter, useSubmit } from './Modal'
import { ProjectSelect } from './ProjectFormModal'

export default function TodoFormModal({
  todo,
  projectName,
  defaults,
  lockProject,
  onSaved,
  onClose
}: TodoFormOptions & { onClose: () => void }) {
  const { notifyDataChanged, toast, openRecordForm } = useAppActions()
  const [newProject, setNewProject] = useState(projectName)
  const [content, setContent] = useState(todo?.content ?? defaults?.content ?? '')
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
      const input = {
        content: content.trim(), quadrant, projectId, dueDate: dueDate || null,
        sourceRecordId: defaults?.sourceRecordId,
        projectName: newProject
      }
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
        {todo?.archived && (
          <div className="flex items-center justify-between gap-2">
            <span className="hint">已归档 · {todo.archivedDate}</span>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void run(async () => {
              await window.api.todos.restore(todo.id)
              notifyDataChanged()
              toast.show('已恢复到原象限')
              onClose()
            })}>恢复到原象限</button>
          </div>
        )}
        {todo?.sourceRecordId && (
          <button type="button" className="btn-link justify-self-start"
            onClick={() => void window.api.records.get(todo.sourceRecordId!)
              .then((record) => openRecordForm({ record })).catch(toast.error)}>
            查看来源记录 <Icon name="right" />
          </button>
        )}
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
          {newProject ? (
            <span className="flex flex-wrap items-center gap-2">
              保存时新建项目「{newProject}」
              <button type="button" className="btn-link" onClick={() => setNewProject(undefined)}>更换项目</button>
            </span>
          ) : <ProjectSelect
            value={projectId}
            onChange={setProjectId}
            emptyLabel="个人待办"
            disabled={lockProject}
          />}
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
