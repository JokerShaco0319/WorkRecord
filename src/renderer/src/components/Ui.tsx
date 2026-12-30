import type { KeyboardEvent, ReactNode } from 'react'

const paths = {
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l3 2',
  workbench: 'M3 4h18v16H3z M3 10h18 M10 10v10',
  projects: 'M3 6a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v10H3z M3 11h18',
  reports: 'M5 3h10l4 4v14H5z M14 3v5h5 M9 12h6 M9 16h4',
  settings: 'M4 6h6m4 0h6M4 12h10m4 0h2M4 18h2m4 0h10 M14 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M18 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M10 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  plus: 'M5 12h14 M12 5v14',
  minus: 'M5 12h14',
  close: 'M6 6l12 12 M18 6 6 18',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  down: 'M5 9l7 7 7-7',
  up: 'M5 15l7-7 7 7',
  link: 'M6 18 18 6 M7 6h11v11',
  moon: 'M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  more: 'M5 12h.1 M12 12h.1 M19 12h.1',
  star: 'M12 3l3 6 6.5 1-4.8 4.6 1.2 6.5L12 18l-5.9 3.1 1.2-6.5L2.5 10 9 9Z',
  filter: 'M3 5h18l-7 8v5l-4 2v-7z',
  upload: 'M12 16V3M6 9l6-6 6 6M4 15v5h16v-5',
  check: 'M4 12l5 5L20 6',
  alert: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v6m0 3v.1',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3M12 14v3'
}

type IconName = keyof typeof paths
export function Icon({ name, filled = false }: { name: IconName; filled?: boolean }) {
  return <svg className="ui-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"
    fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeLinecap="round"
    strokeLinejoin="round" strokeWidth={name === 'more' ? 3.6 : 1.8}>
    <path d={paths[name]} />
  </svg>
}

export function EmptyState({ icon, title, children }: {
  icon: IconName
  title: string
  children: ReactNode
}) {
  return <div className="empty-state">
    <Icon name={icon} />
    <div><strong>{title}</strong><div className="hint mt-1">{children}</div></div>
  </div>
}

export function switchTab(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return
  const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
  const index = tabs.indexOf(event.target as HTMLButtonElement)
  if (index < 0) return
  let next: number
  switch (event.key) {
    case 'Home': next = 0; break
    case 'End': next = tabs.length - 1; break
    case 'ArrowLeft': next = (index + tabs.length - 1) % tabs.length; break
    case 'ArrowRight': next = (index + 1) % tabs.length; break
    default: return
  }
  event.preventDefault()
  tabs[next].focus()
  tabs[next].click()
}
