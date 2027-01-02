import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'

export function usePanel(name: string, initial = 260) {
  const root = useRef<HTMLDivElement>(null)
  const [wide, setWide] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const [pinned, setPinned] = useState(() => localStorage.getItem(name + '.open') !== 'false')
  const [width, setWidth] = useState(() =>
    Math.max(200, Math.min(420, Number(localStorage.getItem(name + '.width')) || initial)))
  useLayoutEffect(() => {
    const observer = new ResizeObserver(entries => setWide(entries[0].contentRect.width >= 960))
    if (root.current) observer.observe(root.current)
    return () => observer.disconnect()
  })
  useLayoutEffect(() => {
    if (wide || !drawer || name !== 'reportOptions') return
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('[aria-modal=true],[role=menu]')) setDrawer(false)
    }
    window.addEventListener('keydown', dismiss)
    return () => window.removeEventListener('keydown', dismiss)
  }, [wide, drawer, name])
  function show(value: boolean) {
    if (!wide) return setDrawer(value)
    setPinned(value)
    localStorage.setItem(name + '.open', String(value))
  }
  function resize(value: number) {
    const next = Math.max(200, Math.min(420, value))
    setWidth(next)
    localStorage.setItem(name + '.width', String(next))
  }
  return { root, wide, open: wide ? pinned : drawer, show, resize, width }
}

export function SidePanel({ panel, title, close, children }: {
  panel: ReturnType<typeof usePanel>
  title: string
  close?: () => void
  children: ReactNode
}) {
  return <aside className="workspace-side" aria-label={title}
    style={{ '--panel-width': panel.width + 'px' } as CSSProperties}>
    <div role="separator" aria-orientation="vertical" tabIndex={0} aria-label="调整面板宽度"
      aria-valuemin={200} aria-valuemax={420} aria-valuenow={panel.width}
      className="panel-divider" onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={e => {
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          panel.resize(e.currentTarget.parentElement!.getBoundingClientRect().right - e.clientX)
      }} onKeyDown={e => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault()
          panel.resize(panel.width + (e.key === 'ArrowLeft' ? 16 : -16))
        }
      }} />
    <div className="flex items-center justify-between py-1"><strong>{title}</strong>
      <button className="btn-link" onClick={close ?? (() => panel.show(false))}>收起</button></div>
    {children}
  </aside>
}
