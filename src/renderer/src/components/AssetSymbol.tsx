const icons = [
  { id: 'component', label: '通用组件', color: 'teal', path: 'M12 2 21 7v10l-9 5-9-5V7z M3 7l9 5 9-5 M12 12v10' },
  { id: 'app', label: '应用服务', color: 'teal', path: 'M3 4h18v16H3z M3 9h18 M6 6.5h1 M9 6.5h1 M10 12l-3 2.5 3 2.5 M14 12l3 2.5-3 2.5' },
  { id: 'server', label: '服务器', color: 'blue', path: 'M3 3h18v7H3z M3 14h18v7H3z M6 6.5h2 M6 17.5h2 M15 6.5h3 M15 17.5h3' },
  { id: 'database', label: '数据库', color: 'violet', path: 'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0 M4 6v12a8 3 0 0 0 16 0V6 M4 12a8 3 0 0 0 16 0' },
  { id: 'cache', label: '缓存', color: 'amber', path: 'M5 4h14v16H5z M13 7l-4 6h4l-2 4 5-6h-4z M2 8h3 M2 12h3 M2 16h3 M19 8h3 M19 12h3 M19 16h3' },
  { id: 'queue', label: '消息队列', color: 'amber', path: 'M3 5h12v9H8l-4 3v-3H3z M9 18h6l4 3v-3h2V9h-3 M6 9h6' },
  { id: 'gateway', label: '网关', color: 'blue', path: 'M7 3h10v18H7z M2 8h10m-3-3 3 3-3 3 M22 16H12m3-3-3 3 3 3' },
  { id: 'network', label: '交换机', color: 'blue', path: 'M2 11h20v9H2z M5 15h2 M10 15h2 M15 15h2 M8 7V4h8v3' },
  { id: 'cloud', label: '云服务', color: 'blue', path: 'M6 18a4.5 4.5 0 0 1-1-8.9 7 7 0 0 1 13.4-.7A4.8 4.8 0 0 1 18 18z' },
  { id: 'storage', label: '文件存储', color: 'violet', path: 'M3 7V4h6l2 3h10v13H3z M7 14h10 M7 17h6' },
  { id: 'container', label: '容器', color: 'teal', path: 'M2 6h20v12H2z M6 9v6 M10 9v6 M14 9v6 M18 9v6' },
  { id: 'terminal', label: '终端', color: 'teal', path: 'M2 4h20v16H2z M6 9l3 3-3 3 M12 15h5' },
  { id: 'key', label: '凭据', color: 'amber', path: 'M14 3a6 6 0 0 0-5.5 8.5L2 18v4h4v-3h3v-3l3-3A6 6 0 1 0 14 3z M16 7h.1' },
  { id: 'shield', label: '安全组件', color: 'violet', path: 'M12 2 21 6v5c0 5-4 8-9 11-5-3-9-6-9-11V6z M8 12l3 3 5-6' },
  { id: 'monitor', label: '监控', color: 'teal', path: 'M2 4h20v13H2z M8 21h8 M12 17v4 M4 11h4l2-4 3 7 2-4h5' },
  { id: 'client', label: '移动端', color: 'blue', path: 'M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2z M9 5h6 M11 19h2' }
] as const

const colors = {
  teal: 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-200',
  blue: 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200',
  violet: 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200',
  amber: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200'
}

function resolveIcon(id?: string) {
  return icons.find(icon => icon.id === id) ?? icons[0]
}

export function AssetSymbol({ id }: { id?: string }) {
  const icon = resolveIcon(id)
  return <span data-asset-symbol={icon.id} title={icon.label}
    className={`inline-grid h-8 w-8 shrink-0 place-items-center rounded-lg ${colors[icon.color]}`}>
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label={icon.label}>
      <path d={icon.path} />
    </svg>
  </span>
}

export function AssetIconPicker({ value, onChange }: { value?: string; onChange: (id: string) => void }) {
  const selected = resolveIcon(value)
  return <fieldset className="mt-3">
    <legend className="text-xs text-muted">组件图标</legend>
    <div className="mt-1 grid gap-1.5 [grid-template-columns:repeat(auto-fit,minmax(105px,1fr))]">
      {icons.map(icon => <button key={icon.id} type="button" aria-label={icon.label}
        aria-pressed={selected.id === icon.id} onClick={() => onChange(icon.id)}
        className="flex items-center gap-2 rounded-lg border border-line px-2 py-1 text-xs hover:bg-paper aria-pressed:border-accent aria-pressed:bg-accent-soft">
        <AssetSymbol id={icon.id} />{icon.label}
      </button>)}
    </div>
  </fieldset>
}
