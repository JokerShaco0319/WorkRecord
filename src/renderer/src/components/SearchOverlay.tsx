import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { SearchHit } from '@shared/api'
import { QUADRANTS } from '@shared/md/todo'
import { SearchIcon } from './icons'

import { resultKey } from '../searchNavigation'

export interface SearchSession {
  query: string
  selected: string | null
  scroll: number
}
interface Props {
  session: SearchSession
  onClose: () => void
  onOpen: (hit: SearchHit) => Promise<void>
}

function describe(hit: SearchHit): { title: string; meta: string } {
  switch (hit.kind) {
    case 'entry':
      return {
        title: hit.content,
        meta: [hit.date, hit.project].filter(Boolean).join(' · ')
      }
    case 'todo':
      return {
        title: hit.content,
        meta: QUADRANTS.find((item) => item.key === hit.quadrant)?.title ?? '待办'
      }
    case 'weekly':
      return { title: hit.text, meta: `周报 ${hit.week}` }
    case 'project-file':
      return {
        title: hit.name,
        meta:
          hit.match === 'content'
            ? `内容匹配 · ${hit.project} / ${hit.category}`
            : `${hit.project} / ${hit.category}`
      }
  }
}

export default function SearchOverlay({ session, onClose, onOpen }: Props) {
  const [revision, setRevision] = useState(0)
  useEffect(() => window.api.timeline.onChanged(() => setRevision(n => n + 1)), [])
  const [query, setQuery] = useState(session.query)
  const [hits, setHits] = useState<SearchHit[]>([])
  const [selected, setSelected] = useState(session.selected)
  const [loading, setLoading] = useState(Boolean(session.query.trim()))
  const [error, setError] = useState('')
  const list = useRef<HTMLUListElement>(null)
  const restoring = useRef(true)
  const activation = useRef(0)
  const active = hits.findIndex(hit => resultKey(hit) === selected)

  function select(key: string | null) {
    session.selected = key
    setSelected(key)
  }

  useEffect(() => () => { activation.current++ }, [])
  useEffect(() => {
    const text = query.trim()
    if (!text) { setLoading(false); return }
    let cancelled = false
    setLoading(true)
    const timer = window.setTimeout(async () => {
      try {
        const next = await window.api.search.query(text, 60)
        if (cancelled) return
        setHits(next)
        setError('')
        if (session.selected === null && next.length) select(resultKey(next[0]))
      } catch {
        if (!cancelled) setError('搜索失败，请重试')
      } finally { if (!cancelled) setLoading(false) }
    }, 120)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [query, revision, session])

  useLayoutEffect(() => {
    if (!loading && restoring.current && list.current) {
      list.current.scrollTop = session.scroll
      restoring.current = false
    }
  }, [loading, hits, session])

  function navigate(index: number) {
    const hit = hits[index]
    if (!hit) return
    select(resultKey(hit))
    list.current?.children[index]?.scrollIntoView({ block:'nearest' })
  }

  async function open(hit: SearchHit) {
    const key = resultKey(hit)
    select(key)
    const ticket = ++activation.current
    try {
      const latest = await window.api.search.query(query.trim(), 60)
      if (activation.current !== ticket || session.selected !== key) return
      setHits(latest)
      const matches = latest.filter(item => resultKey(item) === key)
      if (matches.length !== 1) {
        setError('该结果已变化，请重新选择')
        return
      }
      await onOpen(matches[0])
    } catch { if (activation.current === ticket) setError('无法打开搜索结果，请重试') }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/25 px-4 pt-[8vh] sm:pt-[12vh]"
      onMouseDown={onClose}
      data-action="search-overlay"
    >
      <div
        className="mx-auto w-full max-w-[560px] overflow-hidden rounded-xl border border-line bg-surface shadow-[0_16px_48px_rgb(0_0_0_/_0.18)]"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-line px-4">
          <SearchIcon className="h-4 w-4 shrink-0 text-muted/70" />
          <input
            autoFocus
            value={query}
            onChange={event => {
              activation.current++
              session.query = event.target.value
              session.scroll = 0
              select(null)
              setHits([])
              setError('')
              setQuery(session.query)
              if (list.current) list.current.scrollTop = 0
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Escape') {
                event.preventDefault()
                onClose()
              }
              if (event.key === 'ArrowDown') {
                event.preventDefault()
                navigate(Math.min(active + 1, hits.length - 1))
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault()
                navigate(Math.max(active - 1, 0))
              }
              if (event.key === 'Enter' && hits[active]) {
                event.preventDefault()
                void open(hits[active])
              }
            }}
            placeholder="搜索记录、待办、周报与项目文件…"
            className="w-full bg-transparent py-3 text-sm outline-none placeholder:text-muted/60"
          />
        </div>

        <ul ref={list} onScroll={e => { if (!restoring.current) session.scroll = e.currentTarget.scrollTop }} className="max-h-[52vh] overflow-y-auto py-1">
          {hits.map((hit, index) => {
            const { title, meta } = describe(hit)
            return (
              <li key={JSON.stringify([resultKey(hit),hit.kind === "project-file" ? hit.path : null])}>
                <button
                  type="button"
                  aria-current={index === active || undefined}
                  onPointerMove={() => { if (index !== active) select(resultKey(hit)) }}
                  onClick={() => void open(hit)}
                  className={`flex w-full items-start gap-3 px-4 py-2 text-left transition-colors ${
                    index === active ? 'bg-paper' : ''
                  }`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px]">{title}</span>
                    {hit.kind === 'project-file' && hit.snippet && (
                      <span className="mt-0.5 block truncate text-[11px] text-muted/70">
                        {hit.snippet}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 pt-px text-[11px] text-muted/70">{meta}</span>
                </button>
              </li>
            )
          })}

          {loading && hits.length === 0 && (
            <li className="px-4 py-6 text-center text-[12px] text-muted/70">正在搜索…</li>
          )}
          {!loading && query.trim() && hits.length === 0 && (
            <li className="px-4 py-6 text-center text-[12px] text-muted/70">没有找到匹配内容</li>
          )}
          {!query.trim() && (
            <li className="px-4 py-6 text-center text-[12px] text-muted/60">
              输入关键词，搜索日报条目、待办、周报和项目文件
            </li>
          )}
        </ul>

        {(error || (!loading && selected && active < 0)) &&
          <p role="status" className="px-4 py-2 text-xs text-muted">{error || '原选中结果已移出搜索结果，请重新选择'}</p>}
        <div className="border-t border-line px-4 py-2 text-[10px] text-muted/60">
          ↑↓ 选择 · Enter 打开 · Esc 关闭
        </div>
      </div>
    </div>
  )
}
