import { useEffect, useState, type FormEvent } from 'react'
import type { ProjectStatus, ProjectSummary } from '@shared/api'
import { PROJECT_STATUS_LABELS } from '@shared/icons'
import { useAppActions, type ProjectFormOptions } from '../navigation'
import Modal, { useSubmit } from './Modal'

interface ProjectSelectProps {
  value: number | null
  onChange: (projectId: number | null) => void
  /** value 为 null 时的选项文字 */
  emptyLabel: string
  disabled?: boolean
}

/** 项目下拉框；已归档项目仅在当前已选中时列出 */
export function ProjectSelect({ value, onChange, emptyLabel, disabled }: ProjectSelectProps) {
  const { dataVersion, toast } = useAppActions()
  const [projects, setProjects] = useState<ProjectSummary[]>([])

  useEffect(() => {
    let cancelled = false
    window.api.projects
      .list()
      .then((list) => {
        if (!cancelled) setProjects(list)
      })
      .catch(toast.error)
    return () => {
      cancelled = true
    }
  }, [dataVersion, toast])

  const options = projects.filter((project) => project.status !== 2 || project.id === value)

  return (
    <select
      className="input"
      value={value ?? ''}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value ? Number(event.target.value) : null)}
    >
      <option value="">{emptyLabel}</option>
      {/* 列表返回前保留当前值，避免显示成空项 */}
      {value !== null && !options.some((project) => project.id === value) && (
        <option value={value}>加载中…</option>
      )}
      {options.map((project) => (
        <option key={project.id} value={project.id}>
          {project.name}
        </option>
      ))}
    </select>
  )
}

export default function ProjectFormModal({
  project,
  onSaved,
  onClose
}: ProjectFormOptions & { onClose: () => void }) {
  const { notifyDataChanged, toast } = useAppActions()
  const [name, setName] = useState(project?.name ?? '')
  const [description, setDescription] = useState(project?.description ?? '')
  const [status, setStatus] = useState<ProjectStatus>(project?.status ?? 0)
  const { busy, error, run } = useSubmit()
  // 归档与恢复走项目设置页，这里不改动已归档项目的状态
  const archived = project?.status === 2

  function submit(event: FormEvent): void {
    event.preventDefault()
    void run(async () => {
      const input = {
        name: name.trim(),
        description: description.trim(),
        status: archived ? undefined : status
      }
      const saved = project
        ? await window.api.projects.update(project.id, input)
        : await window.api.projects.create(input)
      notifyDataChanged()
      toast.show(project ? '项目已保存' : '项目已创建')
      onClose()
      onSaved?.(saved)
    })
  }

  return (
    <Modal title={project ? '编辑项目' : '新建项目'} onClose={onClose}>
      <form className="grid gap-3.5" onSubmit={submit}>
        <label className="field">
          <span>项目名称</span>
          <input
            className="input"
            autoFocus
            required
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="field">
          <span>项目说明</span>
          <textarea
            className="input"
            maxLength={500}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        {!archived && (
          <label className="field">
            <span>状态</span>
            <select
              className="input"
              value={status}
              onChange={(event) => setStatus(Number(event.target.value) as ProjectStatus)}
            >
              <option value={0}>{PROJECT_STATUS_LABELS[0]}</option>
              <option value={1}>{PROJECT_STATUS_LABELS[1]}</option>
            </select>
          </label>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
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
