import type { ProjectSummary } from '@shared/api'
import { PROJECT_STATUS_LABELS } from '@shared/icons'
import { useAppActions } from '../../navigation'

export default function ProjectSettingsTab({ project }: { project: ProjectSummary }) {
  const { notifyDataChanged, toast, openProjectForm, confirm } = useAppActions()
  const archived = project.status === 2
  const action = archived ? '恢复' : '归档'

  function toggleArchive(): void {
    confirm({
      title: `${action}项目`,
      message: `${action}「${project.name}」？工作记录、文件和资产随项目保留。`,
      confirmLabel: action,
      onConfirm: async () => {
        await window.api.projects.setStatus(project.id, archived ? 0 : 2)
        notifyDataChanged()
        toast.show(`项目已${action}`)
      }
    })
  }

  return (
    <div className="grid max-w-[760px] gap-4">
      <section className="card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2>基本信息</h2>
          <button type="button" className="btn" onClick={() => openProjectForm({ project })}>
            编辑项目
          </button>
        </div>
        <p className="mt-3">
          {project.name}　·　{PROJECT_STATUS_LABELS[project.status]}
        </p>
        <p className="mt-2 whitespace-pre-wrap text-muted">
          {project.description || '暂无项目说明'}
        </p>
      </section>

      <section className="card flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2>项目归档</h2>
          <small className="hint">归档后保留工作记录、资产和文件，可随时恢复。</small>
        </div>
        <button type="button" className="btn" data-action="toggle-archive" onClick={toggleArchive}>
          {action}项目
        </button>
      </section>
    </div>
  )
}
