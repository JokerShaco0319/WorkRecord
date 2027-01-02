import { Icon, EmptyState } from '../../components/Ui'
import { positionOf, projectList } from './projectBrowsing'
import { useEffect, useLayoutEffect, useState } from 'react'
import type { ProjectStatus, ProjectSummary } from '@shared/api'
import { PROJECT_STATUS_LABELS } from '@shared/icons'
import { PageHeader } from '../../components/AppShell'
import { errorMessage, useAppActions } from '../../navigation'

/** 下标即 ProjectStatus */
const STATUS_COLORS = ['#3769dd', '#ce8a38', '#9099aa'] as const
const STATUSES: readonly ProjectStatus[] = [0, 1, 2]

const GROUP_KEY = 'workrecord.projects.expanded'

function readExpanded(): ProjectStatus[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(GROUP_KEY) ?? '[]')
    return Array.isArray(saved) ? STATUSES.filter(value => saved.includes(value)) : []
  } catch {
    return []
  }
}

export default function ProjectsPage() {
  const { dataVersion, toast, openProjectForm } = useAppActions()
  const [keyword, setKeyword] = useState(projectList.keyword)
  const [status, setStatus] = useState<ProjectStatus | undefined>(projectList.status)
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null)

  const ready = projects !== null
  useLayoutEffect(() => {
    projectList.keyword = keyword
    projectList.status = status
  }, [keyword, status])
  useLayoutEffect(() => {
    const main = document.querySelector<HTMLElement>('.project-list-scroll')
    if (!main || !ready) return
    main.scrollTop = projectList.top
    const remember = () => { projectList.top = main.scrollTop }
    main.addEventListener('scroll', remember)
    return () => {
      main.removeEventListener('scroll', remember)
      main.scrollTop = 0
    }
  }, [ready])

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

  const [expanded, setExpanded] = useState(readExpanded)
  const filtering = !!keyword.trim() || status !== undefined

  function toggle(group: ProjectStatus) {
    const next = expanded.includes(group) ? expanded.filter(value => value !== group) : [...expanded, group]
    setExpanded(next)
    try {
      localStorage.setItem(GROUP_KEY, JSON.stringify(next))
    } catch {
      toast.error('本次展开状态仅在当前页面有效')
    }
  }

  return (
    <>
      <PageHeader title="项目管理" hint="按状态分组 · 组内置顶优先，其余按最近工作排序" />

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
          <Icon name="plus" />新建项目
        </button>
      </div>

      <div className="project-list-scroll">
      {loadError ? (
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
        <EmptyState icon="projects" title={filtering ? '没有匹配的项目' : '还没有项目'}>
          {filtering ? <button className="btn-link" onClick={() => { setKeyword(''); setStatus(undefined) }}>清空筛选</button>
            : <>集中管理工作记录、文件和资产。<button className="btn-link" onClick={() => openProjectForm()}>新建项目</button></>}
        </EmptyState>
      ) : (
        STATUSES.map(group => {
          const items = projects.filter(project => project.status === group)
          if (!items.length) return null
          const collapsible = group !== 0 && !filtering
          const visible = !collapsible || expanded.includes(group)
          const heading = (
            <>
              <span className="size-2 rounded-full" style={{ backgroundColor: STATUS_COLORS[group] }} />
              {PROJECT_STATUS_LABELS[group]}
              <span className="hint font-normal">{items.length}</span>
            </>
          )
          return (
            <section key={group} data-project-group={group} className="mt-5">
              <h2 className="mb-3 flex items-center gap-2">
                {collapsible ? (
                  <button type="button" className="flex w-full items-center gap-2 py-1 hover:text-link"
                    aria-expanded={visible} onClick={() => toggle(group)}>
                    {heading}
                    <span className="h-px flex-1 bg-line" />
                    <span className="hint font-normal">{visible ? '收起' : '展开'} <Icon name={visible ? 'up' : 'down'} /></span>
                  </button>
                ) : heading}
              </h2>
              {visible && (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,clamp(260px,19vw,360px)),1fr))] gap-3">
                  {items.map(project => <ProjectCard key={project.id} project={project} />)}
                </div>
              )}
            </section>
          )
        })
      )}
      </div>
    </>
  )
}

function ProjectCard({ project }: { project: ProjectSummary }) {
  const { openProjectRecord, openTodoForm, navigate, notifyDataChanged, toast } = useAppActions()
  const [busy, setBusy] = useState(false)
  const { id, name, pinned, lastWorkDate, lastWorkSummary } = project
  const summary = lastWorkSummary || project.description || '点击「记录工作」添加第一条记录'
  const pinLabel = pinned ? '取消置顶' : '置顶'

  async function togglePin() {
    setBusy(true)
    try {
      await window.api.projects.setPinned(id, !pinned)
      notifyDataChanged()
    } catch (cause) {
      toast.error(cause)
    } finally {
      setBusy(false)
    }
  }

  return (
    <article data-project={id} className="card relative flex flex-col !p-4 hover:border-accent/50 hover:shadow-md">
      <div className="flex items-center gap-2">
        <button type="button" title={name} aria-label={`查看项目 ${name}`}
          className="min-w-0 flex-1 truncate text-left text-[16px] font-semibold after:absolute after:inset-0 after:rounded-lg hover:text-link"
          onClick={() => navigate({ page: 'project-detail', projectId: id, tab: positionOf(id).tab })}>
          {name}
        </button>
        <button type="button" aria-pressed={pinned} aria-label={`${pinLabel} ${name}`} title={pinLabel}
          className={`relative rounded px-2 py-1 text-xs hover:bg-accent-soft ${pinned ? 'bg-accent-soft text-link' : 'text-muted'}`}
          disabled={busy} onClick={() => void togglePin()}>
          {pinned ? '已置顶' : '置顶'}
        </button>
      </div>
      <div className="hint mt-3 flex items-center justify-between gap-2">
        <span>{lastWorkDate ? '最近工作 · ' + lastWorkDate : '尚无记录'}</span>
        <span>{project.recordCount} 条记录</span>
      </div>
      <p className="mt-1.5 mb-3 line-clamp-2 h-10 break-all text-sm leading-5">{summary}</p>
      <div className="relative mt-auto grid grid-cols-3 gap-1 border-t border-line pt-2 text-[13px]">
        <button type="button" className="rounded py-1.5 text-link hover:bg-accent-soft"
          onClick={() => openProjectRecord(id)}><Icon name="plus" /> 记录工作</button>
        <button type="button" className="rounded py-1.5 hover:bg-accent-soft"
          title="新建待办" onClick={() => openTodoForm({ defaults: { projectId: id } })}>
          <Icon name="plus" /> 新建待办{project.openTodoCount > 0 && ` · ${project.openTodoCount}`}
        </button>
        <button type="button" className="rounded py-1.5 hover:bg-accent-soft"
          onClick={() => navigate({ page: 'project-detail', projectId: id, tab: 'files' })}>
          文件 · {project.fileCount}
        </button>
      </div>
    </article>
  )
}
