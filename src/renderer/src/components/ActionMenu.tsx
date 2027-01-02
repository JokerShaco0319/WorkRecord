import { Icon } from './Ui'
import { createPortal } from 'react-dom'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

export function ActionMenu({ label, x, y, items, close }: {
  label: string
  x: number
  y: number
  items: [string, () => void][]
  close: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = ref.current!
    const margin = 12
    const left = Math.max(margin, Math.min(x, innerWidth - element.offsetWidth - margin))
    const top = y + element.offsetHeight + margin <= innerHeight
      ? y
      : Math.max(margin, y - element.offsetHeight - 8)
    element.style.left = left + 'px'
    element.style.top = top + 'px'
  }, [x, y])

  useEffect(() => {
    const element = ref.current!
    const previous = document.activeElement
    element.querySelector('button')?.focus({ preventScroll: true })
    function restoreTrigger(event: KeyboardEvent): void {
      if (!event.isComposing && ['Tab', 'Escape'].includes(event.key) && previous instanceof HTMLElement && previous.isConnected) {
        previous.focus({ preventScroll: true })
      }
    }
    element.addEventListener('keydown', restoreTrigger)
    function outside(event: Event): void {
      const target = event.target as Node
      if (!element.contains(target) && !(event.type === 'pointerdown' &&
          previous instanceof HTMLElement && previous.getAttribute('aria-haspopup') === 'menu' &&
          previous.contains(target))) close()
    }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('blur', close)
    window.addEventListener('scroll', outside, true)
    window.addEventListener('resize', close)
    return () => {
      element.removeEventListener('keydown', restoreTrigger)
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('scroll', outside, true)
      window.removeEventListener('resize', close)
      if (previous instanceof HTMLElement && previous.isConnected && document.activeElement === document.body) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [])
  return createPortal(
    <div ref={ref} role="menu" aria-label={label}
      className="fixed z-[100] max-h-[calc(100dvh-24px)] w-[176px] overflow-y-auto rounded-lg border border-line bg-surface p-1 shadow-lg"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Tab') {
          close()
        } else if (event.key === 'Escape') {
          event.stopPropagation()
          event.preventDefault()
          close()
        } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
          event.preventDefault()
          const buttons = Array.from(event.currentTarget.querySelectorAll('button'))
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
          buttons[next].focus()
        }
      }}>
      {items.map(([name, action]) => (
        <button key={name} type="button" role="menuitem" tabIndex={-1}
          className={`block h-9 w-full rounded px-3 text-left text-sm hover:bg-accent-soft focus:bg-accent-soft ${['移至回收站', '删除'].includes(name) ? 'text-danger' : ''}`}
          onClick={() => { close(); action() }}>{name}</button>
      ))}
    </div>,
    document.body
  )
}

export function MoreActions({ label, text, items }: { label: string; text?: string; items: [string, () => void][] }) {
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null)
  function open(button: HTMLButtonElement) {
    button.focus({ preventScroll: true })
    const rect = button.getBoundingClientRect()
    setPoint({ x: rect.right - 176, y: rect.bottom + 4 })
  }
  return <>
    <button type="button" aria-label={label} title={label} className="btn btn-sm"
      aria-haspopup="menu" aria-expanded={!!point}
      onKeyDown={event => {
        if (event.key !== 'ArrowDown') return
        event.preventDefault()
        open(event.currentTarget)
      }}
      onClick={event => point ? setPoint(null) : open(event.currentTarget)}>
      <Icon name="more" />{text ?? "更多"}
    </button>
    {point && <ActionMenu label={label} {...point} items={items} close={() => setPoint(null)} />}
  </>
}
