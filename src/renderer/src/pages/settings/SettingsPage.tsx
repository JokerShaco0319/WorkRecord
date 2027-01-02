import { switchTab } from '../../components/Ui'
/** 系统设置：数据目录、备份恢复、密码与安全、快捷键与常规 */
import { clearProjectPositions } from '../projects/projectBrowsing'
import { useEffect, useState, type FormEvent, type KeyboardEvent } from 'react'
import type { BackupEntry, BackupTrigger } from '@shared/api'
import { formatDateKey, formatTimeHm } from '@shared/date'
import type { UpdateSource } from '@shared/update'
import { PageHeader } from '../../components/AppShell'
import Modal, { useSubmit } from '../../components/Modal'
import { useUpdater } from '../../components/UpdateProvider'
import { errorMessage, useAppActions } from '../../navigation'
import { AssetUnlockGate } from '../projects/ProjectAssetsTab'
import { WrencImportDialog, WrencInspectDialog } from '../projects/WrencDialogs'

const TABS = ['数据目录', '备份恢复', '密码与安全', '快捷键与常规'] as const

const LOCK_OPTIONS: [number, string][] = [
  [30, '30 秒'],
  [60, '1 分钟'],
  [300, '5 分钟'],
  [900, '15 分钟'],
  [1800, '30 分钟'],
  [0, '关闭']
]

const CLIPBOARD_OPTIONS: [number, string][] = [5, 10, 20, 30, 60, 120].map((seconds) => [
  seconds,
  `${seconds} 秒`
])

const TRIGGER_LABELS: Record<BackupTrigger, string> = {
  manual: '手动备份',
  'pre-restore': '恢复前保护',
  'pre-upgrade': '升级前保护'
}

const DEFAULT_SHORTCUTS = { search: 'Ctrl+K', quick: 'Ctrl+Shift+Space' }

const MIN_PASSWORD_LENGTH = 8

/** 与原型一致：离开设置页后保留所在分组 */
let rememberedTab = 0

export default function SettingsPage() {
  const [tab, setTab] = useState(rememberedTab)

  return (
    <>
      <PageHeader title="系统设置" />
      <div className="settings-tabs" role="tablist" onKeyDown={switchTab} aria-label="设置分组">
        {TABS.map((label, index) => (
          <button
            key={label}
            type="button"
            role="tab"
            tabIndex={tab === index ? 0 : -1}
            aria-selected={tab === index}
            data-action={`settings-tab-${index}`}
            className="settings-tab"
            onClick={() => {
              rememberedTab = index
              setTab(index)
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div key={tab} className="settings-list" role="tabpanel" aria-label={TABS[tab]}>
        {tab === 0 && <DataTab />}
        {tab === 1 && <BackupTab />}
        {tab === 2 && <SecurityTab />}
        {tab === 3 && <GeneralTab />}
      </div>
    </>
  )
}

// ---------------------------------------------------------------- 数据目录

type RootMode = 'switch-only' | 'move-files'

function DataTab() {
  const { settings, refreshSettings, notifyDataChanged, openMigrationWizard, toast } =
    useAppActions()
  const [dbPath, setDbPath] = useState('')
  const [newRoot, setNewRoot] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    window.api.bootstrap
      .init()
      .then((state) => {
        if (!cancelled) setDbPath(state.dbPath)
      })
      .catch(toast.error)
    return () => {
      cancelled = true
    }
  }, [toast])

  async function chooseRoot(): Promise<void> {
    try {
      const chosen = await window.api.settings.chooseFileRoot()
      if (!chosen) return
      if (chosen === settings.fileRoot) toast.show('所选目录即当前目录')
      else setNewRoot(chosen)
    } catch (error) {
      toast.error(error)
    }
  }

  return (
    <>
      <section className="setting-row">
        <div>
          <h2>工作数据库</h2>
          <p className="hint">保存工作记录、待办、资产和报告。</p>
          <code className="setting-path">{dbPath}</code>
        </div>
        <div className="setting-actions">
          <button
            type="button"
            className="btn"
            onClick={() => void window.api.settings.openDbFolder().catch(toast.error)}
          >
            打开所在目录
          </button>
        </div>
      </section>
      <section className="setting-row">
        <div>
          <h2>实体文件目录</h2>
          <p className="hint">项目文件按项目名称和子目录存放。</p>
          <code className="setting-path">{settings.fileRoot ?? '未设置'}</code>
        </div>
        <div className="setting-actions">
          <button type="button" className="btn" onClick={() => void chooseRoot()}>
            选择目录
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => void window.api.settings.openFileRoot().catch(toast.error)}
          >
            打开文件目录
          </button>
        </div>
      </section>
      <section className="setting-row">
        <div>
          <h2>旧版数据</h2>
          <p className="hint">导入 0.4.x 工作库中的项目、记录、待办与资产，原目录保持不变。</p>
        </div>
        <div className="setting-actions">
          <button
            type="button"
            className="btn"
            data-action="import-legacy"
            onClick={openMigrationWizard}
          >
            导入旧版 0.4.x 工作库
          </button>
        </div>
      </section>

      {newRoot && (
        <ChangeRootDialog
          newRoot={newRoot}
          onClose={() => setNewRoot(null)}
          onChanged={async () => {
            await refreshSettings()
            notifyDataChanged()
            toast.show('实体文件目录已切换')
          }}
        />
      )}
    </>
  )
}

function ChangeRootDialog({
  newRoot,
  onClose,
  onChanged
}: {
  newRoot: string
  onClose: () => void
  onChanged: () => Promise<void>
}) {
  const [mode, setMode] = useState<RootMode>('switch-only')
  const { busy, error, run } = useSubmit()
  const options: [RootMode, string, string][] = [
    ['switch-only', '仅切换路径并重新扫描', '不移动任何文件，按新目录中的实际内容重新扫描'],
    ['move-files', '迁移现有项目文件到新目录', '复制项目文件到新目录并校验，原目录中的文件保留不删']
  ]

  return (
    <Modal title="切换实体文件目录" onClose={onClose} closable={!busy}>
      <p className="[overflow-wrap:anywhere]">{newRoot}</p>
      <div className="mt-3 grid gap-2">
        {options.map(([value, label, description]) => (
          <label key={value} className="flex items-start gap-2">
            <input
              type="radio"
              name="root-mode"
              className="mt-1.5"
              disabled={busy}
              checked={mode === value}
              onChange={() => setMode(value)}
            />
            <span>
              {label}
              <small className="hint block">{description}</small>
            </span>
          </label>
        ))}
      </div>
      {error && (
        <p className="form-error mt-3" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await window.api.settings.changeFileRoot(newRoot, mode)
              await onChanged()
              onClose()
            })
          }
        >
          {busy ? '正在切换…' : '确认切换'}
        </button>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------- 备份恢复

function formatStamp(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const seconds = String(date.getSeconds()).padStart(2, '0')
  return `${formatDateKey(date)} ${formatTimeHm(date)}:${seconds}`
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function BackupTab() {
  const { settings, updateSettings, dataVersion, notifyDataChanged, confirm, toast } =
    useAppActions()
  const [backups, setBackups] = useState<BackupEntry[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [time, setTime] = useState(settings.backupReminderTime)
  const { busy, run } = useSubmit()

  useEffect(() => setTime(settings.backupReminderTime), [settings.backupReminderTime])

  async function reload(): Promise<void> {
    try {
      setBackups(await window.api.backups.list())
      setLoadError('')
    } catch (error) {
      setLoadError(errorMessage(error))
    }
  }

  useEffect(() => {
    void reload()
  }, [dataVersion])

  function create(): void {
    void run(async () => {
      try {
        await window.api.backups.create()
        toast.show('备份已创建')
        await reload()
      } catch (error) {
        toast.error(error)
      }
    })
  }

  function restore(entry: BackupEntry): void {
    confirm({
      title: '恢复备份',
      message: `恢复到 ${formatStamp(entry.createdAt)} 的备份？当前数据库会先自动备份，再替换为该快照。`,
      confirmLabel: '恢复',
      danger: true,
      onConfirm: async () => {
        const { restoredRecords } = await window.api.backups.restore(entry.fileName)
        clearProjectPositions()
        notifyDataChanged()
        toast.show(`已恢复备份，共 ${restoredRecords} 条工作记录`)
      }
    })
  }

  return (
    <section>
      <div className="setting-row">
        <h2>备份提醒</h2>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={settings.backupReminderEnabled}
              onChange={(event) =>
                void updateSettings({ backupReminderEnabled: event.target.checked }).catch(
                  toast.error
                )
              }
            />
            每天提醒备份
          </label>
          <input
            type="time"
            className="input !w-auto"
            aria-label="备份提醒时间"
            disabled={!settings.backupReminderEnabled}
            value={time}
            onChange={(event) => {
              const value = event.target.value
              setTime(value)
              // 分段输入未完成时值为空，不提交
              if (value) void updateSettings({ backupReminderTime: value }).catch(toast.error)
            }}
            onBlur={() => !time && setTime(settings.backupReminderTime)}
          />
        </div>
      </div>
      <div className="setting-row">
        <h2>备份历史</h2>
        <button
          type="button"
          className="btn btn-primary"
          data-action="backup-create"
          disabled={busy}
          onClick={create}
        >
          立即备份
        </button>
      </div>

      {loadError && <p className="form-error mt-3">{loadError}</p>}
      {!backups && !loadError && <p className="hint mt-3">正在加载…</p>}
      {backups?.length === 0 && <p className="hint mt-3">尚无备份，建议在迁移或恢复数据前先创建备份。</p>}
      {backups && backups.length > 0 && (
        <ul className="mt-3">
          {backups.map((entry) => (
            <li
              key={entry.fileName}
              className="flex flex-wrap items-center justify-between gap-2.5 border-t border-line py-2.5"
              data-action="backup-entry"
            >
              <div className="min-w-0">
                <span className="mr-2">{formatStamp(entry.createdAt)}</span>
                <span className="tag">{TRIGGER_LABELS[entry.trigger] ?? entry.trigger}</span>
                <small className="hint block">
                  {entry.projectCount} 个项目 · {entry.recordCount} 条记录 · {formatSize(entry.size)}
                </small>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => restore(entry)}>
                恢复
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

// ---------------------------------------------------------------- 密码与安全

/** 当前值不在预设中时一并列出，避免下拉框显示错误的选项 */
function NumberSelect({
  hint,
  label,
  value,
  options,
  onChange
}: {
  hint?: string
  label: string
  value: number
  options: [number, string][]
  onChange: (value: number) => void
}) {
  const all: [number, string][] = options.some(([option]) => option === value)
    ? options
    : [[value, value ? `${value} 秒` : '关闭'], ...options]
  return (
    <label className="setting-row">
      <span>{label}{hint && <small className="hint block">{hint}</small>}</span>
      <select
        className="input !w-auto"
        aria-label={label}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      >
        {all.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
    </label>
  )
}

function SecurityTab() {
  const { settings, updateSettings, toast } = useAppActions()

  return (
    <>
      <NumberSelect
        label="无操作自动锁定"
        value={settings.lockSeconds}
        options={LOCK_OPTIONS}
        onChange={(lockSeconds) => void updateSettings({ lockSeconds }).catch(toast.error)}
      />
      <NumberSelect
        label="剪贴板过期"
        hint="仅清除未被替换的内容。修改时间对下次复制生效。"
        value={settings.clipboardExpirySeconds}
        options={CLIPBOARD_OPTIONS}
        onChange={(clipboardExpirySeconds) =>
          void updateSettings({ clipboardExpirySeconds }).catch(toast.error)
        }
      />
      <AssetUnlockGate panelClassName="settings-unlock">
        <SecurityActions />
      </AssetUnlockGate>
    </>
  )
}

/** 仅在已解锁时挂载；锁定时连同打开中的弹窗一起卸载 */
function SecurityActions() {
  const { toast } = useAppActions()
  const [dialog, setDialog] = useState<'password' | 'inspect' | 'import' | null>(null)
  const close = (): void => setDialog(null)

  return (
    <>
      <section className="setting-row">
        <div>
          <h2>统一密码</h2>
          <p className="hint">工作库已解锁。离开或切换项目时自动锁定资产。</p>
        </div>
        <div className="setting-actions">
          <button type="button" className="btn" onClick={() => setDialog('password')}>
            修改统一密码
          </button>
          <button
            type="button"
            className="btn"
            data-action="lock-assets"
            onClick={() => void window.api.security.lock().catch(toast.error)}
          >
            立即锁定
          </button>
        </div>
      </section>
      <section className="setting-row">
        <div>
          <h2>加密文档</h2>
          <p className="hint">查看文档内容，或将资产导入指定项目。</p>
        </div>
        <div className="setting-actions">
          <button type="button" className="btn" onClick={() => setDialog('inspect')}>
            查看加密文档
          </button>
          <button type="button" className="btn" onClick={() => setDialog('import')}>
            导入加密文档
          </button>
        </div>
      </section>
      {dialog === 'password' && <ChangePasswordDialog onClose={close} />}
      {dialog === 'inspect' && <WrencInspectDialog onClose={close} />}
      {dialog === 'import' && <WrencImportDialog onClose={close} />}
    </>
  )
}

function ChangePasswordDialog({ onClose }: { onClose: () => void }) {
  const { toast } = useAppActions()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  const { busy, error, run } = useSubmit()

  function submit(event: FormEvent): void {
    event.preventDefault()
    void run(async () => {
      if (next.length < MIN_PASSWORD_LENGTH) {
        throw new Error(`新密码至少 ${MIN_PASSWORD_LENGTH} 位`)
      }
      if (next !== repeat) throw new Error('两次新密码不一致')
      await window.api.security.changePassword(current, next)
      toast.show('统一密码已修改')
      onClose()
    })
  }

  return (
    <Modal title="修改统一密码" onClose={onClose} closable={!busy} width={440}>
      <form className="grid gap-3" onSubmit={submit}>
        <p className="hint">此前导出的加密文档仍使用原密码。</p>
        <input
          type="password"
          className="input"
          required
          autoFocus
          autoComplete="off"
          aria-label="当前密码"
          placeholder="当前密码"
          value={current}
          onChange={(event) => setCurrent(event.target.value)}
        />
        <input
          type="password"
          className="input"
          required
          minLength={MIN_PASSWORD_LENGTH}
          autoComplete="new-password"
          aria-label="新密码"
          placeholder={`新密码（至少 ${MIN_PASSWORD_LENGTH} 位）`}
          value={next}
          onChange={(event) => setNext(event.target.value)}
        />
        <input
          type="password"
          className="input"
          required
          autoComplete="new-password"
          aria-label="确认新密码"
          placeholder="确认新密码"
          value={repeat}
          onChange={(event) => setRepeat(event.target.value)}
        />
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            确认修改
          </button>
        </div>
      </form>
    </Modal>
  )
}

// ---------------------------------------------------------------- 快捷键与常规

/** 只接受带 Ctrl / Alt / Meta 的字母、数字或空格组合；其他按键返回空串 */
function comboOf(event: KeyboardEvent): string {
  if (!(event.ctrlKey || event.altKey || event.metaKey)) return ''
  let key = ''
  if (event.code === 'Space') key = 'Space'
  else if (/^[a-z0-9]$/i.test(event.key)) key = event.key.toUpperCase()
  // Shift + 数字或非拉丁布局时按物理键识别
  else key = /^(?:Key|Digit)([A-Z0-9])$/.exec(event.code)?.[1] ?? ''
  if (!key) return ''
  return [
    event.ctrlKey && 'Ctrl',
    event.altKey && 'Alt',
    event.metaKey && 'Meta',
    event.shiftKey && 'Shift',
    key
  ]
    .filter(Boolean)
    .join('+')
}

function ShortcutForm() {
  const { settings, updateSettings, toast } = useAppActions()
  const [keys, setKeys] = useState({
    search: settings.shortcutSearch,
    quick: settings.shortcutQuickCapture
  })
  const { busy, error, setError, run } = useSubmit()

  useEffect(
    () => setKeys({ search: settings.shortcutSearch, quick: settings.shortcutQuickCapture }),
    [settings.shortcutSearch, settings.shortcutQuickCapture]
  )

  function record(field: 'search' | 'quick', event: KeyboardEvent): void {
    if (event.key === 'Tab') return
    // 阻止录制中的组合键触发应用内快捷键
    event.preventDefault()
    event.stopPropagation()
    const combo = comboOf(event)
    if (!combo) return
    setError('')
    setKeys((current) => ({ ...current, [field]: combo }))
  }

  function submit(event: FormEvent): void {
    event.preventDefault()
    void run(async () => {
      if (keys.search.toLowerCase() === keys.quick.toLowerCase()) {
        throw new Error('两个操作不能使用同一个快捷键')
      }
      await updateSettings({ shortcutSearch: keys.search, shortcutQuickCapture: keys.quick })
      toast.show('快捷键已更新')
    })
  }

  return (
    <form className="shortcut-list" onSubmit={submit}>
      <h2>快捷键</h2>
      <p className="hint">点击输入框后按下组合键（Ctrl / Alt / Meta，可加 Shift，配字母、数字或空格）。</p>
      {(
        [
          ['search', '全局搜索'],
          ['quick', '快捷记录']
        ] as const
      ).map(([field, label]) => (
        <label key={field} className="setting-row">
          <span>{label}</span>
          <input
            className="input font-mono !w-[220px]"
            readOnly
            data-action={`shortcut-${field}`}
            value={keys[field]}
            onKeyDown={(event) => record(field, event)}
          />
        </label>
      ))}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="setting-actions py-3">
        {(keys.search !== settings.shortcutSearch || keys.quick !== settings.shortcutQuickCapture) &&
          <button type="button" className="btn" disabled={busy} onClick={() => {
            setError('')
            setKeys({ search: settings.shortcutSearch, quick: settings.shortcutQuickCapture })
          }}>取消更改</button>}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          保存快捷键
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            setError('')
            setKeys(DEFAULT_SHORTCUTS)
          }}
        >
          恢复默认值
        </button>
      </div>
    </form>
  )
}

function GeneralTab() {
  const { settings, updateSettings, toast } = useAppActions()
  const updater = useUpdater()

  const save = (patch: Parameters<typeof updateSettings>[0]): void =>
    void updateSettings(patch).catch(toast.error)

  const updateStatus = updater.checking
    ? '正在检查…'
    : updater.result?.hasUpdate
      ? `发现新版本 v${updater.result.latestVersion}`
      : updater.result?.error
        ? updater.result.error
        : updater.result
          ? '已是最新版本'
          : ''

  return (
    <>
      <ShortcutForm />

      <section>
        <h2>常规</h2>
        <label className="setting-row">
          <span>次日自动归档已完成待办
            <small className="hint block">启用后，自动归档今天以前完成的待办。手动恢复或缺少完成日期的待办保留在象限中。</small>
          </span>
          <input type="checkbox" data-action="auto-archive-todos" checked={settings.autoArchiveTodos}
            onChange={(event) => save({ autoArchiveTodos: event.target.checked })} />
        </label>
        <div className="setting-row">
          <span>主题</span>
          <div className="setting-actions">
            {(
              [
                ['light', '亮色'],
                ['dark', '深色']
              ] as const
            ).map(([theme, label]) => (
              <button
                key={theme}
                type="button"
                className={`btn btn-sm ${settings.theme === theme ? '!bg-accent-soft !text-link' : ''}`}
                aria-pressed={settings.theme === theme}
                data-action={`settings-theme-${theme}`}
                onClick={() => save({ theme })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <label className="setting-row">
          <span>开机自动启动<small className="hint block">启动后直接进入托盘</small></span>
          <input
            type="checkbox"
            checked={settings.launchAtLogin}
            onChange={(event) => save({ launchAtLogin: event.target.checked })}
          />
        </label>
        <div className="setting-row">
          <span>开始菜单</span>
          <button
            type="button"
            className="btn"
            data-action="create-shortcut"
            onClick={() =>
              void window.api.shortcut
                .createStartMenu()
                .then(() => toast.show('已创建开始菜单快捷方式'))
                .catch(toast.error)
            }
          >
            创建开始菜单快捷方式
          </button>
        </div>
      </section>

      <section>
        <h2>软件更新</h2>
        <div className="setting-row">
          <div>
            <span>当前版本 v{updater.currentVersion || '—'}</span>
            <small className="hint block" role="status">
              {updateStatus}
            </small>
          </div>
          <button
            type="button"
            className="btn"
            data-action="update-check"
            disabled={updater.checking}
            onClick={() => void updater.checkNow(true)}
          >
            {updater.checking ? '检查中…' : '检查更新'}
          </button>
        </div>
        <label className="setting-row">
          <span>启动时自动检查更新<small className="hint block">只读取公开的版本清单，不会上传本地数据。</small></span>
          <input
            type="checkbox"
            checked={settings.updateCheckEnabled}
            onChange={(event) => save({ updateCheckEnabled: event.target.checked })}
          />
        </label>
        <label className="setting-row">
          更新源
          <select
            className="input !w-auto"
            value={settings.updateSource}
            onChange={(event) => save({ updateSource: event.target.value as UpdateSource })}
          >
            <option value="auto">自动</option>
            <option value="gitcode">GitCode</option>
            <option value="github">GitHub</option>
          </select>
        </label>
      </section>
    </>
  )
}
