import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { GlobalSearchHit } from '@shared/api'
import { useAppActions } from '../navigation'
import Modal from './Modal'

const KIND_LABELS: Record<GlobalSearchHit['kind'], string> = {
  project: '项目',
  record: '记录',
  todo: '待办',
  file: '文件',
  asset: '资产',
  report: '报告'
}

interface Results {
  keyword: string
  hits: GlobalSearchHit[]
}

const EMPTY: Results = { keyword: '', hits: [] }

export default function GlobalSearchModal({ onClose }: { onClose: () => void }) {
  const actions = useAppActions()
  const { dataVersion, lockVersion, toast } = actions
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Results>(EMPTY)
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const keyword = query.trim()

  useEffect(() => {
    let cancelled = false
    if (!keyword) {
      setResults(EMPTY)
      return
    }
    window.api.search
      .query(keyword)
      .then((hits) => {
        if (cancelled) return
        setResults({ keyword, hits })
        setActive(0)
      })
      .catch(toast.error)
    return () => {
      cancelled = true
    }
  }, [keyword, dataVersion, lockVersion, toast])

  async function select(hit: GlobalSearchHit): Promise<void> {
    try {
      switch (hit.kind) {
        case 'project':
          actions.navigate({ page: 'project-detail', projectId: hit.id, tab: 'overview' })
          return
        case 'asset':
          actions.navigate({
            page: 'project-detail',
            projectId: hit.projectId!,
            tab: 'assets',
            assetId: hit.id
          })
          return
        case 'report':
          actions.navigate({ page: 'reports', kind: hit.reportKind, anchorDate: hit.periodStart })
          return
        case 'file':
          onClose()
          actions.openFileInfo({ projectId: hit.projectId!, fileId: hit.id })
          return
        case 'record': {
          const records = await window.api.records.list({
            projectId: hit.projectId,
            dateFrom: hit.date,
            dateTo: hit.date
          })
          const record = records.find((item) => item.id === hit.id)
          if (!record) throw new Error('工作记录已不存在')
          onClose()
          actions.openRecordForm({ record })
          return
        }
        case 'todo': {
          const todos = hit.archived
            ? (
                await window.api.todos.listArchived({
                  projectId: hit.projectId,
                  pageSize: Number.MAX_SAFE_INTEGER
                })
              ).items
            : await window.api.todos.listActive()
          const todo = todos.find((item) => item.id === hit.id)
          if (!todo) throw new Error('待办已不存在')
          onClose()
          actions.openTodoForm({ todo })
          return
        }
      }
    } catch (error) {
      toast.error(error)
    }
  }

  function move(delta: number): void {
    const count = results.hits.length
    if (!count) return
    const next = (active + delta + count) % count
    setActive(next)
    listRef.current?.children[next]?.scrollIntoView({ block: 'nearest' })
  }

  async function onKeyDown(event: KeyboardEvent): Promise<void> {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      move(event.key === 'ArrowDown' ? 1 : -1)
    } else if (event.key === 'Enter' && keyword) {
      event.preventDefault()
      try {
        // 结果尚未返回时直接查询一次，避免选中上一个关键词的条目
        const hit =
          results.keyword === keyword
            ? results.hits[active]
            : (await window.api.search.query(keyword))[0]
        if (hit) await select(hit)
      } catch (error) {
        toast.error(error)
      }
    }
  }

  return (
    <Modal title="全局搜索" onClose={onClose} width={560} closeOnBackdrop dataAction="search-modal">
      <input
        type="search"
        className="input"
        autoFocus
        placeholder="搜索项目、记录、待办、文件、资产或报告"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => void onKeyDown(event)}
      />
      <div ref={listRef} className="mt-3 max-h-[50vh] overflow-y-auto">
        {results.hits.map((hit, index) => (
          <button
            key={`${hit.kind}-${hit.id}`}
            type="button"
            className={`block w-full border-b border-line px-3 py-2.5 text-left ${
              index === active ? 'bg-accent-soft' : ''
            }`}
            onMouseEnter={() => setActive(index)}
            onClick={() => void select(hit)}
          >
            <span className="flex items-baseline gap-2">
              <span className="tag">{KIND_LABELS[hit.kind]}</span>
              <span className="min-w-0 flex-1 truncate">{hit.title}</span>
              {hit.kind !== 'project' && hit.projectName && (
                <small className="hint shrink-0">{hit.projectName}</small>
              )}
              {hit.kind === 'todo' && hit.archived && <small className="hint">已归档</small>}
            </span>
            {hit.snippet && <span className="hint block truncate">{hit.snippet}</span>}
          </button>
        ))}
      </div>
      {!keyword && <p className="hint">输入关键词开始搜索 · ↑↓ 选择 · Enter 打开</p>}
      {keyword && results.keyword === keyword && results.hits.length === 0 && (
        <p className="hint">没有匹配结果</p>
      )}
    </Modal>
  )
}
