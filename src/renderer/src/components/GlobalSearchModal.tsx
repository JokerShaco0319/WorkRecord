import { Icon } from './Ui'
import { parseSearch } from '@shared/searchSyntax'
import { initialRecords, positionOf, recentProjects } from '../pages/projects/projectBrowsing'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { GlobalSearchHit, SearchLimits, WorkRecordItem } from '@shared/api'
import RecordFeed from '../pages/projects/RecordFeed'
import { useAppActions, type SearchTarget } from '../navigation'
import Modal from './Modal'

const KIND_LABELS: Record<GlobalSearchHit['kind'], string> = {
  project: '项目',
  record: '记录',
  todo: '待办',
  file: '文件',
  asset: '资产',
  report: '报告'
}

type Kind = GlobalSearchHit['kind']
const kinds = Object.keys(KIND_LABELS) as Kind[]
const STEP = 6

export function createSearchMemory() {
  return { query: '', category: '' as Kind | '', limits: {} as SearchLimits, active: 0, top: 0, sensitive: false }
}

type Memory = ReturnType<typeof createSearchMemory>
interface Props { memory: Memory; onClose: () => void }

export function useSearchTarget(target?: SearchTarget) {
  useEffect(() => {
    if (!target || target.kind === 'asset') return
    const selector = {
      project: '.app-page h1',
      record: `[data-record="${target.id}"]`,
      file: `[data-file="${target.id}"]`,
      todo: `[data-todo="${target.id}"]`,
      report: '[aria-label="报告内容"]'
    }[target.kind]
    const parent = document.querySelector('.app-main')
    if (!parent) return
    let found: HTMLElement | null = null
    let frame = 0
    const locate = () => {
      const node = parent.querySelector<HTMLElement>(selector)
      if (!node) return
      observer.disconnect()
      found = node
      const details = node.closest('details')
      if (details) details.open = true
      node.classList.add('search-located')
      frame = requestAnimationFrame(() => node.scrollIntoView({ block: 'center', inline: 'nearest' }))
    }
    const observer = new MutationObserver(locate)
    observer.observe(parent, { childList: true, subtree: true })
    locate()
    const timer = window.setTimeout(() => {
      observer.disconnect()
      found?.classList.remove('search-located')
    }, 4500)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      found?.classList.remove('search-located')
    }
  }, [target])
}

function Highlight({ text, term }: { text: string; term: string }) {
  if (!term) return <>{text}</>
  const lower = text.toLowerCase()
  const needle = term.toLowerCase()
  const parts = []
  let start = 0
  for (let i = lower.indexOf(needle); i >= 0; i = lower.indexOf(needle, start)) {
    parts.push(text.slice(start, i), <mark className="rounded bg-amber-200 text-slate-900" key={i}>
      {text.slice(i, i + term.length)}
    </mark>)
    start = i + term.length
  }
  return <>{parts}{text.slice(start)}</>
}

export default function GlobalSearchModal(props: Props) {
  const { lockVersion } = useAppActions()
  // 锁定时直接卸载包含明文的结果列表，旧的异步响应不能写回新列表。
  return <SearchPanel key={lockVersion} {...props} />
}

function SearchPanel({ memory, onClose }: Props) {
  const actions = useAppActions()
  const { dataVersion, toast } = actions
  const [query, setQuery] = useState(memory.query)
  const [category, setCategory] = useState(memory.category)
  const [limits, setLimits] = useState(memory.limits)
  const [active, setActive] = useState(memory.active)
  const [result, setResult] = useState<{ term: string; hits: GlobalSearchHit[] }>()
  const [error, setError] = useState('')
  const [daily, setDaily] = useState<{ date: string; id: number; rows: WorkRecordItem[] }>()
  const list = useRef<HTMLDivElement>(null)
  const pendingEnter = useRef<'open' | 'edit' | null>(null)
  const mounted = useRef(true)
  const parsed = parseSearch(query)
  const commandsOnly = parsed.scope === 'command'
  const term = commandsOnly ? '' : query.trim()
  const [recent, setRecent] = useState<{ id: number; name: string }[]>([])
  useEffect(() => {
    if (term || commandsOnly || !recentProjects.length) return
    let cancelled = false
    window.api.projects.list().then(projects => {
      if (cancelled) return
      const byId = new Map(projects.map(project => [project.id, project.name]))
      setRecent(recentProjects.flatMap(id => {
        const name = byId.get(id)
        return name ? [{ id, name }] : []
      }))
    }).catch(toast.error)
    return () => { cancelled = true }
  }, [term, commandsOnly, dataVersion, toast])

  const commands = [
    { label: '快捷记录', aliases: '写日报 记工作 capture', run: () => actions.openQuickCapture() },
    { label: '新建待办', aliases: '添加任务 todo', run: () => actions.openTodoForm() },
    { label: '新建项目', aliases: '添加项目 project', run: () => actions.openProjectForm() },
    { label: '标签管理', aliases: 'tag', run: () => actions.openLabelManager() },
    { label: '记录回收站', aliases: '恢复删除 trash', run: () => actions.openRecordTrash() },
    { label: '工作报告', aliases: '周报 月报 report', run: () => actions.navigate({ page: 'reports' }) },
    { label: '系统设置', aliases: '偏好 settings', run: () => actions.navigate({ page: 'settings' }) }
  ].filter(item => (item.label + ' ' + item.aliases).includes(parsed.text.toLowerCase()))
  const shortcuts = [
    ...commands,
    ...(commandsOnly ? [] : recent.map(project => ({
      label: project.name,
      run: () => actions.navigate({ page: 'project-detail', projectId: project.id, tab: positionOf(project.id).tab })
    })))
  ]
  const shortcutIndex = Math.min(active, Math.max(0, shortcuts.length - 1))
  function execute(index: number) {
    const item = shortcuts[index]
    if (!item) return
    Object.assign(memory, createSearchMemory())
    onClose()
    item.run()
  }

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    if (!term) return
    let cancelled = false
    const sizes = Object.fromEntries(kinds.map(kind => [kind, (limits[kind] ?? STEP) + 1]))
    const timer = setTimeout(() => {
      window.api.search.query(term, sizes).then(hits => {
        if (cancelled) return
        memory.sensitive = parseSearch(term).scope === 'asset' || hits.some(hit => hit.kind === 'asset')
        setResult({ term, hits })
        setError('')
      }).catch(cause => {
        if (!cancelled) {
          setResult(undefined)
          setError(String(cause))
          pendingEnter.current = null
        }
      })
    }, 120)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [term, dataVersion, limits, memory])

  const hits = result?.term === term ? result.hits : []
  const groups = kinds.map(kind => {
    const rows = hits.filter(hit => hit.kind === kind)
    const limit = limits[kind] ?? STEP
    return { kind, rows: rows.slice(0, limit), more: rows.length > limit }
  }).filter(group => group.rows.length)
  const selected = groups.some(group => group.kind === category) ? category : ''
  const shown = groups.filter(group => !selected || group.kind === selected)
  const items = shown.flatMap(group => group.rows)
  const indices = new Map(items.map((hit, i) => [hit, i]))
  const index = Math.max(0, Math.min(active, items.length - 1))

  useEffect(() => {
    if (result?.term !== term) return
    if (list.current) list.current.scrollTop = memory.top
    if (pendingEnter.current) {
      const action = pendingEnter.current === 'edit' ? edit : open
      pendingEnter.current = null
      if (items[index]) void action(items[index])
    }
  }, [result, term])

  async function edit(hit: GlobalSearchHit) {
    try {
      if (hit.kind === 'record') {
        const record = await window.api.records.get(hit.id)
        if (mounted.current) actions.openRecordForm({ record })
      } else if (hit.kind === 'todo') {
        const todo = await window.api.todos.get(hit.id)
        if (mounted.current) actions.openTodoForm({ todo })
      } else if (hit.kind === 'project') {
        const { project } = await window.api.projects.getOverview(hit.id)
        if (mounted.current) actions.openProjectForm({ project })
      } else if (hit.kind === 'file') {
        actions.openFileInfo({ projectId: hit.projectId!, fileId: hit.id })
      } else await open(hit)
    } catch (cause) { toast.error(cause) }
  }

  async function open(hit: GlobalSearchHit) {
    const searchTarget = { kind: hit.kind, id: hit.id }
    try {
      switch (hit.kind) {
        case 'project':
          return actions.navigate({ page: 'project-detail', projectId: hit.id, tab: 'overview', searchTarget })
        case 'asset':
          if (!(await window.api.security.status()).unlocked || !mounted.current) return
          return actions.navigate({ page: 'project-detail', projectId: hit.projectId!, tab: 'assets', assetId: hit.id, searchTarget })
        case 'report':
          return actions.navigate({ page: 'reports', kind: hit.reportKind, anchorDate: hit.periodStart, searchTarget })
        case 'file': {
          const projectId = hit.projectId!
          positionOf(projectId).files = {
            folderId: hit.folderId, focusId: hit.id, query: '', onlyFavorites: false, tag: '', collapsed: [], treeTop: 0, tableLeft: 0
          }
          return actions.navigate({ page: 'project-detail', projectId, tab: 'files', searchTarget })
        }
        case 'record': {
          if (hit.projectId === null) {
            const rows = await window.api.records.list({ projectId: null, dateFrom: hit.date, dateTo: hit.date })
            if (mounted.current) setDaily({ date: hit.date, id: hit.id, rows })
            return
          }
          positionOf(hit.projectId).records = { ...initialRecords, day: hit.date }
          return actions.navigate({ page: 'project-detail', projectId: hit.projectId, tab: 'records', searchTarget })
        }
        case 'todo':
          return actions.navigate({ page: 'workbench', searchTarget: { ...searchTarget, archived: hit.archived } })
      }
    } catch (cause) { toast.error(cause) }
  }

  function choose(next: Kind | '') {
    setCategory(memory.category = next)
    setActive(memory.active = 0)
    memory.top = 0
    if (list.current) list.current.scrollTop = 0
  }

  function keyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return
    if (!term) {
      if (!shortcuts.length) return
      if (event.key === 'Enter') {
        event.preventDefault()
        execute(shortcutIndex)
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const count = shortcuts.length
        const next = (shortcutIndex + count + (event.key === 'ArrowDown' ? 1 : -1)) % count
        setActive(memory.active = next)
        list.current?.querySelectorAll('[data-shortcut]')[next]?.scrollIntoView({ block: 'nearest' })
      }
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!items.length) return
      const next = (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      setActive(memory.active = next)
      list.current?.querySelectorAll('[data-hit]')[next]?.scrollIntoView({ block: 'nearest' })
    } else if (event.key === 'Enter' && term) {
      event.preventDefault()
      if (result?.term !== term) pendingEnter.current = event.ctrlKey ? 'edit' : 'open'
      else if (items[index]) void (event.ctrlKey ? edit(items[index]) : open(items[index]))
    }
  }

  return (
    <Modal title="全局搜索" onClose={onClose} width={720} closeOnBackdrop dataAction="search-modal">
      <input type="search" className="input" autoFocus aria-label="全局搜索"
        placeholder="搜索工作库，输入 @ 项目、# 标签或 > 命令"
        value={query} onKeyDown={keyDown} onFocus={e => e.target.select()}
        onChange={event => {
          pendingEnter.current = null
          setQuery(memory.query = event.target.value)
          memory.sensitive = !!memory.query.trim()
          setError('')
          setResult(undefined)
          setLimits(memory.limits = {})
          choose('')
        }} />
      <p className="hint mt-2">{term ? '↑↓ 选择 · Enter 定位 · Ctrl + Enter 快捷编辑 · Esc 关闭' : '↑↓ 选择 · Enter 执行 · 支持 项目: 记录: 待办: 文件: 资产: 报告:'}</p>
      {groups.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn btn-sm" aria-pressed={!selected} onClick={() => choose('')}>全部</button>
          {groups.map(({ kind }) => (
            <button key={kind} className={`btn btn-sm ${selected === kind ? 'btn-primary' : ''}`}
              aria-pressed={selected === kind} onClick={() => choose(kind)}>{KIND_LABELS[kind]}</button>
          ))}
        </div>
      )}
      <div ref={list} className="mt-2 max-h-[50vh] overflow-y-auto" onScroll={e => { memory.top = e.currentTarget.scrollTop }}>
        {!term && (
          <>
            <h3 className="hint py-2">{commandsOnly ? '匹配命令' : '常用操作'}</h3>
            {!shortcuts.length && <p className="hint">没有匹配的命令</p>}
            {shortcuts.map((item, i) => (
              <div key={i}>
                {i === commands.length && <h3 className="hint mt-2 border-t border-line py-2">最近访问的项目</h3>}
                <button type="button" data-shortcut={i} onClick={() => execute(i)}
                  className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-left hover:bg-accent-soft ${shortcutIndex === i ? 'bg-accent-soft' : ''}`}>
                  <span className="text-link"><Icon name={i < commands.length ? 'right' : 'clock'} /></span>
                  <span className="min-w-0 flex-1 truncate"><Highlight text={item.label} term={parsed.text} /></span>
                  {shortcutIndex === i && <small className="hint">Enter ↵</small>}
                </button>
              </div>
            ))}
          </>
        )}
        {shown.map(({ kind, rows, more }) => (
          <section key={kind} data-group={kind}>
            <h3 className="hint py-2 font-semibold">{KIND_LABELS[kind]} · {rows.length}{more && '+'}</h3>
            {rows.map(hit => {
              const i = indices.get(hit)!
              return (
                <div key={hit.id} data-hit={hit.id} className={`flex items-center gap-2 rounded-md px-3 hover:bg-accent-soft ${index === i ? 'bg-accent-soft' : ''}`}>
                  <button className="min-w-0 flex-1 py-2 text-left" onClick={() => {
                    setActive(memory.active = i)
                    void open(hit)
                  }}>
                    <span className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate"><Highlight text={hit.title} term={parsed.text} /></span>
                      {kind !== 'project' && hit.projectName && (
                        <small className="hint max-w-[40%] truncate"><Highlight text={hit.projectName} term={parsed.text} /></small>
                      )}
                      {hit.kind === 'todo' && hit.archived && <small className="hint">已归档</small>}
                    </span>
                    {hit.snippet && hit.snippet !== hit.title && (
                      <span className="hint line-clamp-2 break-all"><Highlight text={hit.snippet} term={parsed.text} /></span>
                    )}
                  </button>
                  {(kind === 'file' || kind === 'record' || kind === 'todo' || kind === 'project') && (
                    <button className="btn-link text-sm" onClick={() => void edit(hit)}>{kind === 'file' ? '详情' : '编辑'}</button>
                  )}
                </div>
              )
            })}
            {more && <button className="btn-link my-2 w-full text-sm" onClick={() => {
              setLimits(memory.limits = { ...limits, [kind]: rows.length + 20 })
            }}>更多{KIND_LABELS[kind]}结果 ↓</button>}
          </section>
        ))}
        {error && <p className="form-error" role="alert">{error}</p>}
        {term && !error && result?.term !== term && <p className="hint">搜索中…</p>}
        {term && !error && result?.term === term && !hits.length && <p className="hint">没有匹配结果</p>}
      </div>
      {daily && <DailyContext {...daily} onClose={() => setDaily(undefined)} />}
    </Modal>
  )
}

function DailyContext({ date, id, rows, onClose }: {
  date: string; id: number; rows: WorkRecordItem[]; onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = ref.current?.querySelector(`[data-record="${id}"]`)
    node?.classList.add('search-located')
    node?.scrollIntoView({ block: 'center' })
  }, [id])
  return (
    <Modal title={date + ' · 日常记录'} onClose={onClose} width={640}>
      <div ref={ref}><RecordFeed records={rows} /></div>
    </Modal>
  )
}
