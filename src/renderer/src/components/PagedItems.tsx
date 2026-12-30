import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

export function PageBar({ count, page, size, change }: {
  count: number
  page: number
  size: number
  change: (page: number) => void
}) {
  if (count <= size) return null
  const pages = Math.ceil(count / size)
  return <div className="my-2 flex flex-wrap items-center gap-1 text-xs">
    <button type="button" className="btn-link" disabled={!page} onClick={() => change(page - 1)}>上一页</button>
    <span className="hint" aria-live="polite">{page + 1} / {pages} · {count} 项</span>
    <button type="button" className="btn-link" disabled={page + 1 >= pages} onClick={() => change(page + 1)}>下一页</button>
  </div>
}

// 父级保留所有勾选和操作状态，只挂载当前页。搜索跳转时定位到目标所在页。
export function PagedItems<T extends { id: number }>({ items, render, target, size = 50 }: {
  items: T[]
  render: (item: T) => ReactNode
  target?: { id: number }
  size?: number
}) {
  const [index, setIndex] = useState(0)
  const start = useRef<HTMLDivElement>(null)
  const handled = useRef<typeof target>(undefined)
  useLayoutEffect(() => {
    if (!target || target === handled.current) return
    const i = items.findIndex(item => item.id === target.id)
    if (i < 0) return
    handled.current = target
    setIndex(Math.floor(i / size))
  }, [items, target, size])
  const page = Math.max(0, Math.min(index, Math.ceil(items.length / size) - 1))
  const pager = <PageBar count={items.length} page={page} size={size} change={next => {
    setIndex(next)
    start.current?.scrollIntoView({ block: 'nearest' })
  }} />
  return <>
    {items.length > size && <div ref={start}>{pager}</div>}
    {items.slice(page * size, (page + 1) * size).map(render)}
    {pager}
  </>
}
