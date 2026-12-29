import { useEffect, useState, type CSSProperties, type KeyboardEvent } from 'react'
import type { ProjectStatus, ProjectSummary } from '@shared/api'
import { PROJECT_STATUS_LABELS } from '@shared/icons'
import { PageHeader } from '../../components/AppShell'
import { errorMessage, useAppActions } from '../../navigation'

/** 下标即 ProjectStatus */
const STATUS_COLORS = ['#3769dd', '#ce8a38', '#9099aa'] as const
const STATUSES: readonly ProjectStatus[] = [0, 1, 2]

export default function ProjectsPage() {
  const { dataVersion, toast, navigate, openProjectForm } = useAppActions()
  const [keyword, setKeyword] = useState('')
  const [status, setStatus] = useState<ProjectStatus | undefined>(undefined)
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null)

  const [loadError, setLoadError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    window.api.projects
      .list({ keyword, status, recentFirst: true })
      .then((list) => {
        if (cancelled) return
        setProjects(list)
        setLoadError('')
      })
      .catch((cause) => {
        if (cancelled) return
        setLoadError(errorMessage(cause))
        toast.error(cause)
      })
    return () => {
      cancelled = true
    }
  }, [keyword, status, dataVersion, toast, attempt])

  function retry(): void {
    setLoadError('')
    setAttempt((value) => value + 1)
  }

  function open(projectId: number): void {
    navigate({ page: 'project-detail', projectId, tab: 'overview' })
  }

  function handleKeyDown(event: KeyboardEvent, projectId: number): void {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    open(projectId)
  }

  return (
    <>
      <PageHeader title="项目管理" hint="进行中优先 · 按最近工作排序" />

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <input
          type="search"
          className="input !w-[260px]"
          placeholder="搜索项目名称或说明"
          aria-label="搜索项目"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
        />
        <select
          className="input !w-auto"
          aria-label="项目状态"
          value={status ?? ''}
          onChange={(event) =>
            setStatus(
              event.target.value === '' ? undefined : (Number(event.target.value) as ProjectStatus)
            )
          }
        >
          <option value="">全部状态</option>
          {STATUSES.map((item) => (
            <option key={item} value={item}>
              {PROJECT_STATUS_LABELS[item]}
            </option>
          ))}
        </select>
        <button type="button" className="btn btn-primary ml-auto" onClick={() => openProjectForm()}>
          ＋ 新建项目
        </button>
      </div>

      {projects === null && loadError ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <p className="form-error" role="alert">
            加载失败：{loadError}
          </p>
          <button type="button" className="btn btn-sm" onClick={retry}>
            重试
          </button>
        </div>
      ) : projects === null ? (
        <p className="hint mt-4">正在加载…</p>
      ) : projects.length === 0 ? (
        <p className="hint mt-4">
          {keyword.trim() || status !== undefined ? '没有匹配的项目' : '还没有项目，点击「新建项目」开始'}
        </p>
      ) : (
        <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(min(100%,clamp(260px,19vw,360px)),1fr))] gap-4">
          {projects.map((project) => (
            <article
              key={project.id}
              role="button"
              tabIndex={0}
              className="card flex cursor-pointer flex-col !border-t-[3px] !border-t-(--accent) !p-[18px] hover:border-accent/50 hover:shadow-md"
              style={{ '--accent': STATUS_COLORS[project.status] } as CSSProperties}
              data-project={project.id}
              onClick={() => open(project.id)}
              onKeyDown={(event) => handleKeyDown(event, project.id)}
            >
              <div className="flex items-start justify-between gap-2">
                <b className="min-w-0 text-[17px]">{project.name}</b>
                <span className="tag shrink-0">{PROJECT_STATUS_LABELS[project.status]}</span>
              </div>
              <p className="mt-3.5 mb-1 line-clamp-2 h-[45px] text-muted">
                {project.description || project.lastWorkSummary || '暂无工作记录'}
              </p>
              <small className="hint">最近工作　{project.lastWorkDate ?? '—'}</small>
              <div className="mt-3.5 flex justify-between gap-2 border-t border-line pt-2.5 text-[13px] text-muted">
                <span>{project.recordCount} 条记录</span>
                <span>{project.openTodoCount} 待办</span>
                <span className="text-link">查看详情 →</span>
              </div>
            </article>
          ))}
        </div>
      )}
    </>
  )
}
