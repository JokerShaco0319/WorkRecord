import { useProjectScroll } from './projectBrowsing'
import { useState } from 'react'
import type { ProjectStatus, ProjectSummary } from '@shared/api'
import { formatDateKey } from '@shared/date'
import { PROJECT_STATUS_LABELS } from '@shared/icons'
import { useAppActions } from '../../navigation'

export default function ProjectSettingsTab({ project }: { project: ProjectSummary }) {
  const { notifyDataChanged, toast, openProjectForm, confirm, navigate } = useAppActions()
  useProjectScroll(project.id, 'settings')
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
    <div className="settings-list">
      <section>
        <h2>基本信息</h2>
        <div className="setting-row">
          <div>
            <h3>{project.name}</h3>
            <p className="hint whitespace-pre-wrap">{project.description || '暂无项目说明'}</p>
          </div>
          <div className="setting-actions">
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => openProjectForm({ project })}
            >
              编辑项目
            </button>
          </div>
        </div>
        <dl>
          <div className="setting-row">
            <dt>创建日期</dt>
            <dd>{formatDateKey(new Date(project.createdAt))}</dd>
          </div>
          <div className="setting-row">
            <dt>最近工作</dt>
            <dd>{project.lastWorkDate ?? '暂无工作记录'}</dd>
          </div>
        </dl>
      </section>

      <section>
        <h2>项目状态</h2>
        <div className="setting-row">
          <div>
            <h3>{PROJECT_STATUS_LABELS[project.status]}</h3>
            <p className="hint">
              {archived
                ? '恢复后项目将回到进行中。'
                : paused
                  ? '继续后项目将回到进行中。'
                  : '暂停后排在进行中的项目之后，仍可记录工作。'}
            </p>
            {pending > 0 && <p className="hint">还有 {pending} 条待办未完成</p>}
          </div>
          <div className="setting-actions">
            {!archived && (
              <button
                type="button"
                className="btn"
                data-action="toggle-pause"
                disabled={busy}
                onClick={() => void run(() => changeStatus(paused ? 0 : 1))}
              >
                {paused ? '继续项目' : '暂停项目'}
              </button>
            )}
            <button
              type="button"
              className="btn"
              data-action="toggle-archive"
              disabled={busy}
              onClick={toggleArchive}
            >
              {action}项目
            </button>
          </div>
        </div>
      </section>

      <section>
        <h2>项目文件</h2>
        <div className="setting-row">
          <div>
            <h3>{project.fileCount} 个文件</h3>
            <p className="hint">在资源管理器中更改文件后，刷新索引即可更新文件列表。</p>
          </div>
          <div className="setting-actions">
            <button type="button" className="btn" disabled={busy} onClick={() => void run(rescan)}>
              刷新索引
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => navigate({ page: 'project-detail', projectId: project.id, tab: 'files' })}
            >
              文件管理
            </button>
          </div>
        </div>
      </section>
    </div>
  )
}
