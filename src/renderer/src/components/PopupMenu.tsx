import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export interface PopupMenuItem {
  label: string
  icon?: ReactNode
  onSelect: () => void
  danger?: boolean
  disabled?: boolean
}

interface Props {
  open: boolean
  anchor: HTMLElement | null
  items: PopupMenuItem[]
  onClose: () => void
}

const WIDTH = 176
const ITEM_HEIGHT = 32

export default function PopupMenu({ open, anchor, items, onClose }: Props) {
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    if (!open || !anchor) {
      setPosition(null)
      return
    }
    const rect = anchor.getBoundingClientRect()
    const height = Math.min(items.length * ITEM_HEIGHT + 8, 320)
    let left = rect.right - WIDTH
    let top = rect.bottom + 4
    if (left < 8) left = 8
    if (left + WIDTH > window.innerWidth - 8) left = window.innerWidth - WIDTH - 8
    if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 4)
    setPosition({ left, top })
  }, [open, anchor, items.length])

  useEffect(() => {
    if (!open) return
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') onClose()
    }
    function onScroll(): void {
      onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', onScroll)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', onScroll)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open, onClose])

  if (!open || !position) return null

  return createPortal(
    <div className="fixed inset-0 z-[70]" onMouseDown={onClose}>
      <div
        role="menu"
        className="absolute overflow-hidden rounded-lg border border-line bg-surface py-1 shadow-[0_12px_32px_rgb(0_0_0_/_0.16)]"
        style={{ left: position.left, top: position.top, width: WIDTH }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        {items.map((item) => (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              onClose()
              item.onSelect()
            }}
            className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] transition-colors disabled:opacity-40 ${
              item.danger
                ? 'text-red-600 hover:bg-red-50'
                : 'text-ink hover:bg-paper'
            }`}
          >
            {item.icon && <span className="shrink-0 text-muted">{item.icon}</span>}
            <span className="truncate">{item.label}</span>
          </button>
        ))}
      </div>
    </div>,
    document.body
  )
}
