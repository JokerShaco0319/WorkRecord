import { useState } from 'react'
import type { ProjectStatus, ProjectSummary } from '@shared/api'
import { PROJECT_STATUS_LABELS } from '@shared/icons'
import { useAppActions } from '../../navigation'

export default function ProjectSettingsTab({ project }: { project: ProjectSummary }) {
  const { notifyDataChanged, toast, openProjectForm, confirm, navigate } = useAppActions()
  const [busy, setBusy] = useState(false)
  const archived = project.status === 2
  const paused = project.status === 1
  const action = archived ? '恢复' : '归档'
  const pending = project.openTodoCount

  async function changeStatus(status: ProjectStatus): Promise<void> {
    await window.api.projects.setStatus(project.id, status)
    notifyDataChanged()
    toast.show('项目状态已更新为「' + PROJECT_STATUS_LABELS[status] + '」')
  }

  function toggleArchive(): void {
    const reminder = !archived && pending ? '还有 ' + pending + ' 条待办未完成。' : ''
    confirm({
      title: action + '项目',
      message: action + '「' + project.name + '」？' + reminder + '工作记录、待办、资产和文件均会保留。',
      confirmLabel: action,
      onConfirm: () => changeStatus(archived ? 0 : 2)
    })
  }

  async function run(task: () => Promise<void>): Promise<void> {
    setBusy(true)
    try {
      await task()
    } catch (error) {
      toast.error(error)
    } finally {
      setBusy(false)
    }
  }

  async function rescan(): Promise<void> {
    await window.api.files.rescan(project.id)
    notifyDataChanged()
    toast.show('当前项目的文件索引已刷新')
  }

  return (
    <div className="settings-grid">
      <section className="card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2>基本信息</h2>
          <button type="button" className="btn" disabled={busy} onClick={() => openProjectForm({ project })}>
            编辑项目
          </button>
        </div>
        <h3 className="mt-4">{project.name}</h3>
        <p className="mt-2 whitespace-pre-wrap text-muted">{project.description || '暂无项目说明'}</p>
        <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 border-t border-line pt-3 text-sm">
          <dt className="text-muted">创建日期</dt>
          <dd>{new Date(project.createdAt).toLocaleDateString('zh-CN')}</dd>
          <dt className="text-muted">最近工作</dt>
          <dd>{project.lastWorkDate ?? '暂无工作记录'}</dd>
        </dl>
      </section>

      <section className="card">
        <div className="flex items-center justify-between gap-2">
          <h2>项目状态</h2>
          <span className="tag">{PROJECT_STATUS_LABELS[project.status]}</span>
        </div>
        {!archived && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
            <p className="hint">{paused ? '继续后回到进行中项目列表。' : '暂停后排在进行中的项目之后，仍可记录工作。'}</p>
            <button type="button" className="btn" data-action="toggle-pause" disabled={busy}
              onClick={() => void run(() => changeStatus(paused ? 0 : 1))}>
              {paused ? '继续项目' : '暂停项目'}
            </button>
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 basis-52">
            <p className="hint">{archived ? '恢复后项目将回到进行中。' : '归档后保留全部数据，随时可以恢复。'}</p>
            {pending > 0 && <p className="mt-1 text-sm">还有 {pending} 条待办未完成</p>}
          </div>
          <button type="button" className="btn" data-action="toggle-archive" disabled={busy} onClick={toggleArchive}>
            {action}项目
          </button>
        </div>
      </section>

      <section className="card">
        <div className="flex items-center justify-between gap-2">
          <h2>项目文件</h2>
          <span className="hint">{project.fileCount} 个文件</span>
        </div>
        <p className="hint mt-4">在资源管理器中更改文件后，可重新扫描本项目目录，更新文件列表。</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="btn" disabled={busy} onClick={() => void run(rescan)}>刷新索引</button>
          <button type="button" className="btn" onClick={() => navigate({ page: 'project-detail', projectId: project.id, tab: 'files' })}>
            文件管理 →
          </button>
        </div>
      </section>
    </div>
  )
}
