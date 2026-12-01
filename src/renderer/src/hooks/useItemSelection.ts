import { useCallback, useMemo, useRef, useState, type MouseEvent } from 'react'
import type { ProjectItemRef } from '@shared/api'

export function itemKey(item: ProjectItemRef): string {
  return `${item.kind}:${item.category}/${item.path}`
}

export default function useItemSelection(items: ProjectItemRef[]) {
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const anchorRef = useRef<string | null>(null)

  const isSelected = useCallback((item: ProjectItemRef) => selected.has(itemKey(item)), [selected])

  const selectedItems = useMemo(() => items.filter(isSelected), [items, isSelected])

  const clear = useCallback(() => {
    setSelected(new Set())
    anchorRef.current = null
  }, [])

  const selectAll = useCallback(() => {
    setSelected(new Set(items.map(itemKey)))
    anchorRef.current = items[0] ? itemKey(items[0]) : null
  }, [items])

  const selectOnly = useCallback((item: ProjectItemRef) => {
    const key = itemKey(item)
    setSelected(new Set([key]))
    anchorRef.current = key
  }, [])

  const handleClick = useCallback(
    (event: MouseEvent, item: ProjectItemRef) => {
      const key = itemKey(item)

      if (event.shiftKey) {
        const anchor = anchorRef.current
        const currentIndex = items.findIndex((candidate) => itemKey(candidate) === key)
        const anchorIndex = anchor
          ? items.findIndex((candidate) => itemKey(candidate) === anchor)
          : -1

        if (currentIndex === -1) return
        if (anchorIndex === -1) {
          setSelected(new Set([key]))
          anchorRef.current = key
          return
        }

        const start = Math.min(anchorIndex, currentIndex)
        const end = Math.max(anchorIndex, currentIndex)
        const range = items.slice(start, end + 1).map(itemKey)
        setSelected((current) => {
          const next = event.ctrlKey || event.metaKey ? new Set(current) : new Set<string>()
          for (const value of range) next.add(value)
          return next
        })
        return
      }

      if (event.ctrlKey || event.metaKey) {
        setSelected((current) => {
          const next = new Set(current)
          if (next.has(key)) next.delete(key)
          else next.add(key)
          return next
        })
        anchorRef.current = key
        return
      }

      setSelected(new Set([key]))
      anchorRef.current = key
    },
    [items]
  )

  return { selected, selectedItems, isSelected, handleClick, selectOnly, selectAll, clear }
}
