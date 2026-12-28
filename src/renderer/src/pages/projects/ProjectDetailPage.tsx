import { useEffect, useState } from 'react'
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
  const { dataVersion, navigate } = useAppActions()
  const [overview, setOverview] = useState<ProjectOverview | null>(null)
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    let cancelled = false
    window.api.projects
      .getOverview(projectId)
      .then((next) => {
        if (cancelled) return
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
      ‹ 项目管理
    </button>
  )

  if (!overview || loadError) {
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
        return <ProjectRecordsTab project={project} />
      case 'assets':
        return <ProjectAssetsTab projectId={project.id} focusRequest={focusRequest} />
      case 'files':
        return <ProjectFilesTab projectId={project.id} />
      case 'settings':
        return <ProjectSettingsTab project={project} />
    }
  }

  return (
    <>
      <PageHeader title={project.name} hint={PROJECT_STATUS_LABELS[project.status]} />
      <div className="mt-4 mb-5 flex flex-wrap items-center justify-between gap-2.5 border-b border-line pb-3.5">
        {back}
        <nav className="flex flex-wrap gap-1.5" aria-label="项目标签页">
          {TABS.map((item) => (
            <button
              key={item.tab}
              type="button"
              className={`btn ${tab === item.tab ? 'btn-primary' : ''}`}
              data-action={`tab-${item.tab}`}
              aria-current={tab === item.tab ? 'page' : undefined}
              onClick={() => navigate({ page: 'project-detail', projectId, tab: item.tab })}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </div>
      {renderTab()}
    </>
  )
}
