import { Icon, switchTab } from '../../components/Ui'
import { positionOf, visitProject } from './projectBrowsing'
import { useEffect, useLayoutEffect, useState } from 'react'
import type { ProjectOverview } from '@shared/api'
import { PROJECT_STATUS_LABELS } from '@shared/icons'
import { PageHeader } from '../../components/AppShell'
import { errorMessage, useAppActions, type ProjectTab } from '../../navigation'
import ProjectAssetsTab from './ProjectAssetsTab'
import ProjectFilesTab from './ProjectFilesTab'
import ProjectOverviewTab from './ProjectOverviewTab'
import ProjectRecordsTab from './ProjectRecordsTab'
import ProjectSettingsTab from './ProjectSettingsTab'

const TABS: readonly { tab: ProjectTab; label: string }[] = [
  { tab: 'overview', label: '项目概览' },
  { tab: 'records', label: '工作记录' },
  { tab: 'assets', label: '资产管理' },
  { tab: 'files', label: '文件管理' },
  { tab: 'settings', label: '项目设置' }
]

export default function ProjectDetailPage({
  projectId,
  tab,
  focusRequest
}: {
  projectId: number
  tab: ProjectTab
  /** 全局搜索跳转携带的资产定位信息 */
  focusRequest?: { assetId?: number }
}) {
  const { dataVersion, navigate, openProjectRecord } = useAppActions()
  useLayoutEffect(() => {
    positionOf(projectId).tab = tab
  }, [projectId, tab])
  const [overview, setOverview] = useState<ProjectOverview | null>(null)
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    let cancelled = false
    window.api.projects
      .getOverview(projectId)
      .then((next) => {
        if (cancelled) return
        visitProject(projectId)
        setOverview(next)
        setLoadError('')
      })
      .catch((cause) => {
        if (!cancelled) setLoadError(errorMessage(cause))
      })
    return () => {
      cancelled = true
    }
  }, [projectId, dataVersion])

  const back = (
    <button type="button" className="btn" onClick={() => navigate({ page: 'projects' })}>
      <Icon name="left" /> 项目管理
    </button>
  )

  if (!overview) {
    return (
      <>
        <PageHeader title="项目详情" />
        <p className={`mt-4 mb-3 ${loadError ? 'form-error' : 'hint'}`}>
          {loadError || '正在加载…'}
        </p>
        {back}
      </>
    )
  }

  const { project } = overview

  function renderTab() {
    switch (tab) {
      case 'overview':
        return <ProjectOverviewTab overview={overview!} />
      case 'records':
        return <ProjectRecordsTab key={project.id} project={project} />
      case 'assets':
        return <ProjectAssetsTab key={project.id} projectId={project.id} focusRequest={focusRequest} />
      case 'files':
        return <ProjectFilesTab key={project.id} projectId={project.id} />
      case 'settings':
        return <ProjectSettingsTab project={project} />
    }
  }

  return (
    <>
      <PageHeader
        title={project.name}
        hint={
          <span className="inline-flex items-center gap-3">
            {PROJECT_STATUS_LABELS[project.status]}
            <button type="button" className={tab === 'assets' || tab === 'files' ? 'btn' : 'btn btn-primary'} data-action="project-record"
              onClick={() => openProjectRecord(project.id)}>
              <Icon name="plus" />记录工作
            </button>
          </span>
        }
      />
      {loadError && <p className="form-error" role="alert">项目概览刷新失败：{loadError}</p>}
      <div className={`settings-tabs items-center justify-between project-tabs`}>
        {back}
        <nav className="flex flex-wrap gap-x-[inherit]" aria-label="项目标签页" onKeyDown={switchTab}>
          {TABS.map((item) => (
            <button
              key={item.tab}
              type="button"
              className="settings-tab"
              data-action={`tab-${item.tab}`}
              aria-current={tab === item.tab ? 'page' : undefined}
              onClick={() => navigate({ page: 'project-detail', projectId, tab: item.tab })}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </div>
      <div className="project-body" data-tab={tab} key={project.id + tab}>{renderTab()}</div>
    </>
  )
}
