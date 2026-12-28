import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AppSettings, BootstrapState, LegacyDetection } from '@shared/api'
import { PROJECT_STATUS_LABELS } from '@shared/icons'
import AppShell, { PageHeader, type ToastMessage } from './components/AppShell'
import FileInfoModal from './components/FileInfoModal'
import GlobalSearchModal from './components/GlobalSearchModal'
import MigrationWizardModal from './components/MigrationWizardModal'
import { ConfirmModal, useSubmit } from './components/Modal'
import ProjectFormModal from './components/ProjectFormModal'
import QuickCaptureModal from './components/QuickCaptureModal'
import RecordFormModal from './components/RecordFormModal'
import TodoFormModal from './components/TodoFormModal'
import UpdateProvider from './components/UpdateProvider'
import {
  AppActionsContext,
  applyTheme,
  errorMessage,
  matchesShortcut,
  type AppActions,
  type ConfirmOptions,
  type ProjectFormOptions,
  type RecordFormOptions,
  type RouteState,
  type TodoFormOptions,
  type ToastApi
} from './navigation'
import WorkbenchPage from './pages/workbench/WorkbenchPage'

/** 活跃事件上报间隔；需明显小于最短的自动锁定时长 */
const ACTIVITY_THROTTLE_MS = 5000
const TOAST_MS = 2400

interface ModalEntry {
  key: number
  render: (close: () => void) => ReactNode
}

export default function App() {
  return (
    <UpdateProvider>
      <Root />
    </UpdateProvider>
  )
}

function Root() {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [bootError, setBootError] = useState('')
  /** 启动时检测到、等待用户处理的旧版工作库 */
  const [legacy, setLegacy] = useState<LegacyDetection | null>(null)
  const [manualImport, setManualImport] = useState(false)
  const [route, setRoute] = useState<RouteState>({ page: 'workbench' })
  const [modals, setModals] = useState<ModalEntry[]>([])
  /** 写日报的带入内容只应用一次；不经 navigate，以免关掉打开中的弹窗 */
  const consumeCompose = useCallback((): void => {
    setRoute((current) => (current.page === 'workbench' ? { page: 'workbench' } : current))
  }, [])
  const [dataVersion, setDataVersion] = useState(0)
  const [lockVersion, setLockVersion] = useState(0)
  const [toast, setToast] = useState<ToastMessage | null>(null)
  const nextId = useRef(0)
  const toastTimer = useRef<number | undefined>(undefined)

  const toastApi = useMemo<ToastApi>(() => {
    function push(text: string, tone: ToastMessage['tone']): void {
      window.clearTimeout(toastTimer.current)
      setToast({ id: ++nextId.current, text, tone })
      toastTimer.current = window.setTimeout(
        () => setToast(null),
        tone === 'error' ? TOAST_MS * 2 : TOAST_MS
      )
    }
    return {
      show: (message) => push(message, 'info'),
      error: (error) => push(errorMessage(error), 'error')
    }
  }, [])

  const bootstrap = useCallback(async (): Promise<void> => {
    setBootError('')
    try {
      const state: BootstrapState = await window.api.bootstrap.init()
      applyTheme(state.settings.theme)
      setLegacy(state.legacyDetection)
      setSettings(state.settings)
    } catch (error) {
      setBootError(errorMessage(error))
    }
  }, [])

  useEffect(() => {
    void bootstrap()
  }, [bootstrap])

  const refreshSettings = useCallback(async (): Promise<void> => {
    const next = await window.api.settings.get()
    applyTheme(next.theme)
    setSettings(next)
  }, [])

  useEffect(
    () =>
      window.api.events.onDataChanged(() => {
        setDataVersion((version) => version + 1)
        // 恢复备份、迁移等会连同设置一起变化
        refreshSettings().catch(toastApi.error)
      }),
    [refreshSettings, toastApi]
  )

  useEffect(
    () => window.api.security.onLocked(() => setLockVersion((version) => version + 1)),
    []
  )

  useEffect(() => {
    let reported = 0
    function report(): void {
      const now = Date.now()
      if (now - reported < ACTIVITY_THROTTLE_MS) return
      reported = now
      window.api.security.touchActivity().catch(() => {})
    }
    const events = ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart']
    const options = { capture: true, passive: true }
    for (const name of events) window.addEventListener(name, report, options)
    return () => {
      for (const name of events) window.removeEventListener(name, report, options)
    }
  }, [])

  const openModal = useCallback((render: ModalEntry['render']): void => {
    const key = ++nextId.current
    setModals((current) => [...current, { key, render }])
  }, [])

  const closeModal = useCallback((key: number): void => {
    setModals((current) => current.filter((entry) => entry.key !== key))
  }, [])

  const commands = useMemo(
    () => ({
      navigate(next: RouteState): void {
        setModals([])
        setRoute(next)
      },
      async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
        const next = await window.api.settings.update(patch)
        applyTheme(next.theme)
        setSettings(next)
        return next
      },
      notifyDataChanged(): void {
        setDataVersion((version) => version + 1)
      },
      openGlobalSearch(): void {
        openModal((close) => <GlobalSearchModal onClose={close} />)
      },
      openQuickCapture(): void {
        openModal((close) => <QuickCaptureModal onClose={close} />)
      },
      openRecordForm(options?: RecordFormOptions): void {
        openModal((close) => <RecordFormModal {...options} onClose={close} />)
      },
      openTodoForm(options?: TodoFormOptions): void {
        openModal((close) => <TodoFormModal {...options} onClose={close} />)
      },
      openProjectForm(options?: ProjectFormOptions): void {
        openModal((close) => <ProjectFormModal {...options} onClose={close} />)
      },
      openFileInfo(target: { projectId: number; fileId: number }): void {
        openModal((close) => <FileInfoModal {...target} onClose={close} />)
      },
      openMigrationWizard(): void {
        setManualImport(true)
      },
      confirm(options: ConfirmOptions): void {
        openModal((close) => <ConfirmModal {...options} onClose={close} />)
      }
    }),
    [openModal]
  )

  const actions = useMemo<AppActions | null>(
    () =>
      settings && {
        ...commands,
        toast: toastApi,
        settings,
        refreshSettings,
        dataVersion,
        lockVersion
      },
    [commands, toastApi, settings, refreshSettings, dataVersion, lockVersion]
  )

  const ready = Boolean(settings?.fileRoot) && !legacy && !manualImport
  const shortcutSearch = settings?.shortcutSearch
  const shortcutCapture = settings?.shortcutQuickCapture

  useEffect(() => {
    if (!ready) return
    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented || event.repeat || event.isComposing) return
      const search = matchesShortcut(event, shortcutSearch!)
      if (!search && !matchesShortcut(event, shortcutCapture!)) return
      event.preventDefault()
      // 与原型一致：已有弹窗时不再叠加
      if (document.querySelector('[aria-modal="true"]')) return
      if (search) commands.openGlobalSearch()
      else commands.openQuickCapture()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [ready, shortcutSearch, shortcutCapture, commands])

  async function finishMigration(outcome: 'migrated' | 'skipped' | 'cancelled'): Promise<void> {
    setManualImport(false)
    if (outcome === 'cancelled') return
    setLegacy(null)
    setRoute({ page: 'workbench' })
    await bootstrap()
    setDataVersion((version) => version + 1)
  }

  if (bootError) {
    return (
      <div className="grid h-full place-content-center justify-items-center gap-3 p-6">
        <p className="form-error" role="alert">
          启动失败：{bootError}
        </p>
        <button type="button" className="btn" onClick={() => void bootstrap()}>
          重试
        </button>
      </div>
    )
  }

  if (!actions) {
    return <div className="grid h-full place-items-center text-muted">正在加载…</div>
  }

  if (legacy) {
    return (
      <MigrationWizardModal
        detection={legacy}
        manual={false}
        onFinished={(outcome) => void finishMigration(outcome)}
      />
    )
  }

  return (
    <AppActionsContext.Provider value={actions}>
      {actions.settings.fileRoot ? (
        <AppShell route={route} toast={toast}>
          <Page route={route} onComposeConsumed={consumeCompose} />
        </AppShell>
      ) : (
        <SetupScreen onImport={actions.openMigrationWizard} onReady={actions.refreshSettings} />
      )}
      {modals.map((entry) => (
        <div key={entry.key}>{entry.render(() => closeModal(entry.key))}</div>
      ))}
      {manualImport && (
        <MigrationWizardModal
          detection={null}
          manual
          onFinished={(outcome) => void finishMigration(outcome)}
        />
      )}
    </AppActionsContext.Provider>
  )
}

/** 首次使用：选择实体文件存储目录 */
function SetupScreen({
  onImport,
  onReady
}: {
  onImport: () => void
  onReady: () => Promise<void>
}) {
  const [path, setPath] = useState('')
  const { busy, error, run } = useSubmit()

  return (
    <div className="grid h-full place-items-center overflow-auto p-6">
      <section className="card w-full max-w-[540px]">
        <h1>选择文件存储目录</h1>
        <p className="hint mt-2">
          项目文件按「目录 / 项目名 / 子目录 /
          文件」存放在这里。工作记录、待办与资产保存在应用自身的数据库中，不会写入该目录。
        </p>
        <div className="mt-4 flex gap-2">
          <input
            className="input"
            readOnly
            value={path}
            placeholder="尚未选择目录"
            aria-label="文件存储目录"
          />
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const chosen = await window.api.settings.chooseFileRoot()
                if (chosen) setPath(chosen)
              })
            }
          >
            选择目录
          </button>
        </div>
        {error && (
          <p className="form-error mt-2" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="btn-link mr-auto" disabled={busy} onClick={onImport}>
            导入旧版工作库
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !path}
            onClick={() =>
              void run(async () => {
                await window.api.settings.changeFileRoot(path, 'switch-only')
                await onReady()
              })
            }
          >
            开始使用
          </button>
        </div>
      </section>
    </div>
  )
}

const PROJECT_TAB_LABELS = {
  overview: '项目概览',
  records: '工作记录',
  assets: '资产管理',
  files: '文件管理',
  settings: '项目设置'
} as const

/** 尚为占位的页面在后续任务接入 */
function Page({
  route,
  onComposeConsumed
}: {
  route: RouteState
  onComposeConsumed: () => void
}) {
  switch (route.page) {
    case 'workbench':
      return <WorkbenchPage compose={route.compose} onComposeConsumed={onComposeConsumed} />
    case 'projects':
      return (
        <Placeholder title="项目管理">
          项目卡片列表（{PROJECT_STATUS_LABELS.join(' / ')}）
        </Placeholder>
      )
    case 'project-detail':
      return (
        <Placeholder title={PROJECT_TAB_LABELS[route.tab]}>
          项目 #{route.projectId}
        </Placeholder>
      )
    case 'reports':
      return <Placeholder title="工作报告">周报与月报</Placeholder>
    case 'settings':
      return <Placeholder title="系统设置">数据目录、备份恢复、密码与安全、快捷键与常规</Placeholder>
  }
}

function Placeholder({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <PageHeader title={title} />
      <section className="card mt-5">
        <p className="hint">{children}</p>
        <p className="hint">页面内容将在后续版本步骤中接入。</p>
      </section>
    </>
  )
}
