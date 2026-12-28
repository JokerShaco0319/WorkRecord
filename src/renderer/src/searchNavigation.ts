import { useEffect, useRef } from 'react'
import type { SearchHit } from '@shared/api'

export type RowHit = Extract<SearchHit, {kind:'entry' | 'todo'}>

export function resultKey(hit: SearchHit): string {
  switch (hit.kind) {
    case 'entry': return JSON.stringify([hit.kind, hit.date, hit.id ?? [hit.line, hit.raw]])
    case 'todo': return JSON.stringify([hit.kind, hit.quadrant, hit.line, hit.raw])
    case 'weekly': return JSON.stringify([hit.kind, hit.week, hit.line, hit.text])
    case 'project-file': return JSON.stringify([hit.kind, hit.identity])
  }
}

export function matchesRow(target: RowHit | undefined, row: {id?:string; raw:string; line:number}) {
  if (!target) return false
  if (target.kind === 'entry' && target.id) return target.id === row.id
  return target.line === row.line && target.raw === row.raw
}

export function useSearchHighlight(selected: boolean) {
  const ref = useRef<HTMLLIElement>(null)
  useEffect(() => {
    const row = ref.current
    if (!selected || !row) return
    row.scrollIntoView({block:'center'})
    row.classList.add('search-highlight')
    const timer = window.setTimeout(() => row.classList.remove('search-highlight'), 2600)
    return () => { window.clearTimeout(timer); row.classList.remove('search-highlight') }
  }, [selected])
  return ref
}
