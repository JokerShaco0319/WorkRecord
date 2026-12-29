import type { ReactNode } from 'react'
import { useAppActions, type RouteState } from '../navigation'
import { useUpdater } from './UpdateProvider'

const NAV_ITEMS = [
  { page: 'workbench', icon: '◷', label: '工作台' },
  { page: 'projects', icon: '▤', label: '项目管理' },
  { page: 'reports', icon: '▦', label: '工作报告' },
  { page: 'settings', icon: '⚙', label: '系统设置' }
] as const

export interface ToastMessage {
  id: number
  text: string
  tone: 'info' | 'error'
}

interface Props {
  route: RouteState
  toast: ToastMessage | null
  children: ReactNode
}

export default function AppShell({ route, toast, children }: Props) {
  const { navigate, settings, updateSettings, openGlobalSearch, openQuickCapture, toast: notify } =
    useAppActions()
  const { currentVersion, result, checkNow } = useUpdater()
  const activePage = route.page === 'project-detail' ? 'projects' : route.page
  const dark = settings.theme === 'dark'

  return (
    <div className="app-shell">
      <aside className="app-sidebar">
        <strong className="app-brand">
          <i>W</i>orkRecord
        </strong>

        <button
          type="button"
          className="side-btn side-shortcut"
          data-action="open-search"
          onClick={openGlobalSearch}
        >
          ⌕　全局搜索
          <small>{settings.shortcutSearch}</small>
        </button>
        <button
          type="button"
          className="side-btn side-shortcut"
          data-action="open-quick-capture"
          onClick={openQuickCapture}
        >
          ＋　快捷记录
          <small>{settings.shortcutQuickCapture}</small>
        </button>

        <nav className="side-nav" aria-label="主导航">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.page}
              type="button"
              className="side-btn"
              data-action={`nav-${item.page}`}
              aria-current={activePage === item.page ? 'page' : undefined}
              onClick={() => navigate({ page: item.page })}
            >
              {item.icon}　{item.label}
            </button>
          ))}
        </nav>

        <footer className="side-footer">
          {result?.hasUpdate && (
            <button
              type="button"
              className="side-btn"
              data-action="show-update"
              onClick={() => void checkNow(true)}
            >
              <span className="text-[#7fd1ae]">●</span> 新版本 v{result.latestVersion}
            </button>
          )}
          <button
            type="button"
            className="side-btn"
            data-action="toggle-theme"
            onClick={() => void updateSettings({ theme: dark ? 'light' : 'dark' }).catch(notify.error)}
          >
            {dark ? '☀　浅色模式' : '☾　深色模式'}
          </button>
          <span className="side-version">个人工作库 · {currentVersion || '0.5.2'}</span>
        </footer>
      </aside>

      <main className="app-main">
        <div className="app-page">{children}</div>
      </main>

      <div role="status" aria-live="polite">
        {toast && (
          <div key={toast.id} className="toast" data-tone={toast.tone}>
            {toast.text}
          </div>
        )}
      </div>
    </div>
  )
}

/** 页面标题行：左侧标题，右侧辅助信息 */
export function PageHeader({ title, hint }: { title: ReactNode; hint?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5">
      <h1>{title}</h1>
      {hint && <span className="hint">{hint}</span>}
    </div>
  )
}
