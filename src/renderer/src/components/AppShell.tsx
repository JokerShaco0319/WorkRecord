import { Icon } from './Ui'
import { useEffect, type ReactNode } from 'react'
import { useAppActions, type RouteState } from '../navigation'
import { useUpdater } from './UpdateProvider'

const NAV_ITEMS = [
  { page: 'workbench', label: '工作台' },
  { page: 'projects', label: '项目管理' },
  { page: 'reports', label: '工作报告' },
  { page: 'settings', label: '系统设置' }
] as const

export interface ToastMessage {
  id: number
  text: string
  undo?: () => Promise<void>
  tone: 'info' | 'error'
}

interface Props {
  route: RouteState
  dismissToast: () => void
  toast: ToastMessage | null
  children: ReactNode
}

export default function AppShell({ route, toast, dismissToast, children }: Props) {
  const { navigate, settings, updateSettings, openGlobalSearch, openQuickCapture, toast: notify } =
    useAppActions()
  const { currentVersion, result, checkNow } = useUpdater()
  const activePage = route.page === 'project-detail' ? 'projects' : route.page
  useEffect(() => {
    function focusRegion(event: KeyboardEvent) {
      if (event.key !== 'F6' || event.altKey || event.ctrlKey || event.metaKey || event.isComposing ||
          event.defaultPrevented || document.querySelector('[aria-modal="true"], [role="menu"], [data-action="graph-lock"]')) return
      const regions = ['.app-sidebar', '.app-main', '.toast']
        .map(selector => document.querySelector<HTMLElement>(selector))
        .filter((element): element is HTMLElement => !!element)
      const index = regions.findIndex(region => region.contains(document.activeElement))
      const start = index < 0 && event.shiftKey ? 0 : index
      const next = regions[(start + (event.shiftKey ? regions.length - 1 : 1)) % regions.length]
      if (!next) return
      event.preventDefault()
      const target = next.tagName === 'MAIN' ? next : next.querySelector<HTMLElement>('button:not(:disabled)')
      target?.focus()
    }
    window.addEventListener('keydown', focusRegion)
    return () => window.removeEventListener('keydown', focusRegion)
  }, [])

  const dark = settings.theme === 'dark'

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content" onClick={event => {
        event.preventDefault()
        document.getElementById('main-content')?.focus()
      }}>跳到主内容（F6 切换区域）</a>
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
          <Icon name={route.searchTarget ? 'left' : 'search'} />{route.searchTarget ? '返回搜索' : '全局搜索'}
          <small>{settings.shortcutSearch}</small>
        </button>
        <button
          type="button"
          className="side-btn side-shortcut"
          data-action="open-quick-capture"
          onClick={openQuickCapture}
        >
          <Icon name="plus" />快捷记录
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
              <Icon name={item.page} />{item.label}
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
              <Icon name="upload" /> 新版本 v{result.latestVersion}
            </button>
          )}
          <button
            type="button"
            className="side-btn"
            data-action="toggle-theme"
            onClick={() => void updateSettings({ theme: dark ? 'light' : 'dark' }).catch(notify.error)}
          >
            <Icon name={dark ? 'sun' : 'moon'} />{dark ? '浅色模式' : '深色模式'}
          </button>
          <span className="side-version">个人工作库 · {currentVersion || '0.5.22'}</span>
        </footer>
      </aside>

      <div className="app-content">
        <main className="app-main" id="main-content" tabIndex={-1}>
          <div className="app-page">{children}</div>
        </main>
        <div role="status" aria-live="polite" className="status-area" aria-label="操作提示">
          {toast && (
            <div key={toast.id} className="toast" data-tone={toast.tone}>
              <Icon name={toast.tone === 'error' ? 'alert' : 'check'} />
              <span>{toast.text}</span>
              {toast.undo && (
                <button className="font-bold underline" type="button" title="F6 切换到提示栏"
                  onClick={event => {
                    event.currentTarget.disabled = true
                    void toast.undo?.().catch(notify.error)
                  }}>撤销</button>
              )}
              <button type="button" onClick={dismissToast} aria-label="关闭提示"><Icon name="close" /></button>
            </div>
          )}
        </div>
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
