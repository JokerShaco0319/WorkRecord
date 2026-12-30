import { useEffect, useState, type FormEvent } from 'react'
import type { LegacyDetection, MigrationProgress, MigrationResult } from '@shared/api'
import Modal, { useSubmit } from './Modal'

const MIN_PASSWORD_LENGTH = 8

/** 与主进程迁移引擎的阶段顺序一致 */
const STAGE_LABELS = [
  '项目与目录结构',
  '实体文件、标签与收藏',
  '历史日报记录与附件关联',
  '四象限待办与归档待办',
  '历史周报',
  '加密资产与关系拓扑',
  '偏好设置与校验收尾'
]

const RESULT_ITEMS: [keyof Omit<MigrationResult, 'warnings'>, string][] = [
  ['projects', '项目'],
  ['files', '文件'],
  ['records', '工作记录'],
  ['todos', '待办'],
  ['archivedTodos', '归档待办'],
  ['reports', '周报'],
  ['assets', '资产'],
  ['relations', '资产关系']
]

/** Windows 路径比较：忽略大小写、分隔符方向与末尾分隔符 */
function samePath(a: string, b: string): boolean {
  const normalize = (path: string): string =>
    path.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase()
  return normalize(a) === normalize(b)
}

interface Props {
  /** 启动时检测到的旧库；手动导入时为 null，由用户选择目录 */
  detection: LegacyDetection | null
  manual: boolean
  /** 已配置的实体文件目录；手动导入时默认沿用，避免现有文件失联 */
  currentFileRoot?: string | null
  onFinished: (outcome: 'migrated' | 'skipped' | 'cancelled') => void
}

export default function MigrationWizardModal({
  detection: initial,
  manual,
  currentFileRoot,
  onFinished
}: Props) {
  const [detection, setDetection] = useState(initial)
  const [fileMode, setFileMode] = useState<'copy' | 'reuse'>('copy')
  const [copyRoot, setCopyRoot] = useState(currentFileRoot ?? '')
  const [skipAssets, setSkipAssets] = useState(false)
  const [legacyPassword, setLegacyPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  /** 新库是否已设置过主密码（手动导入时可能已设置） */
  const [configured, setConfigured] = useState(false)
  const [confirmSkip, setConfirmSkip] = useState(false)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<MigrationProgress | null>(null)
  const [result, setResult] = useState<MigrationResult | null>(null)
  const { busy, error, setError, run } = useSubmit()

  useEffect(() => window.api.migration.onProgress(setProgress), [])

  useEffect(() => {
    window.api.security
      .status()
      .then((status) => setConfigured(status.configured))
      .catch(() => {})
  }, [])

  const reuseBlocked = Boolean(
    currentFileRoot && detection && !samePath(currentFileRoot, detection.projectsDir)
  )
  const needsPassword = Boolean(detection?.hasEncryptedAssets) && !skipAssets
  const needsNewPassword =
    needsPassword &&
    !configured &&
    legacyPassword.length > 0 &&
    legacyPassword.length < MIN_PASSWORD_LENGTH

  function chooseLegacy(): void {
    void run(async () => {
      const path = await window.api.migration.chooseLegacyDir()
      if (!path) return
      const found = await window.api.migration.detectLegacy(path)
      if (!found) throw new Error('所选目录不是旧版 WorkRecord 工作库')
      setDetection(found)
      // 当前目录就是旧库 projects/ 时只能复用（复制会与旧库嵌套）
      const reuseCurrent =
        currentFileRoot && found.projectCount > 0 && samePath(currentFileRoot, found.projectsDir)
      setFileMode(reuseCurrent ? 'reuse' : 'copy')
      setSkipAssets(false)
    })
  }

  function chooseRoot(): void {
    void run(async () => {
      const path = await window.api.settings.chooseFileRoot()
      if (path) setCopyRoot(path)
    })
  }

  function start(event: FormEvent): void {
    event.preventDefault()
    if (!detection) return
    const fileRoot = fileMode === 'reuse' ? detection.projectsDir : copyRoot
    if (!fileRoot) return setError('请选择新的实体文件存储目录')
    if (needsPassword && !legacyPassword) {
      return setError('请输入旧版主密码，或勾选「暂不迁移旧加密资产」')
    }
    if (needsNewPassword) {
      if (newPassword.length < MIN_PASSWORD_LENGTH) {
        return setError(`新主密码至少 ${MIN_PASSWORD_LENGTH} 位`)
      }
      if (newPassword !== confirmPassword) return setError('两次输入的新主密码不一致')
    }

    void run(async () => {
      setProgress(null)
      setRunning(true)
      try {
        const useNewPassword = needsPassword && (needsNewPassword || configured) && newPassword
        setResult(
          await window.api.migration.start({
            legacyPath: detection.path,
            fileRoot,
            fileMode,
            skipAssets: detection.hasEncryptedAssets && skipAssets,
            legacyPassword: needsPassword ? legacyPassword : undefined,
            newPassword: useNewPassword ? newPassword : undefined
          })
        )
      } finally {
        setRunning(false)
      }
    })
  }

  function skip(): void {
    void run(async () => {
      await window.api.migration.skip()
      onFinished('skipped')
    })
  }

  if (result) {
    return (
      <Modal title="迁移完成" onClose={() => onFinished('migrated')} closable={false} width={600}>
        <p className="hint">旧版目录保持原样，未做任何修改。</p>
        <dl className="mt-3 grid grid-cols-4 gap-2.5">
          {RESULT_ITEMS.map(([key, label]) => (
            <div key={key} className="rounded-lg border border-line bg-surface-2 px-3 py-2">
              <dt className="hint">{label}</dt>
              <dd className="text-xl font-bold">{result[key]}</dd>
            </div>
          ))}
        </dl>
        {result.warnings.length > 0 && (
          <section className="mt-4">
            <h3 className="text-warning">需要留意 · {result.warnings.length}</h3>
            <ul className="mt-1 max-h-[24vh] list-disc overflow-y-auto pl-5 text-[13px]">
              {result.warnings.map((warning, index) => (
                <li key={index}>{warning}</li>
              ))}
            </ul>
          </section>
        )}
        <div className="modal-actions">
          <button
            type="button"
            className="btn btn-primary"
            autoFocus
            onClick={() => onFinished('migrated')}
          >
            进入工作台
          </button>
        </div>
      </Modal>
    )
  }

  if (running) {
    const stage = progress?.stage ?? 0
    const percent = progress?.percent ?? 0
    return (
      <Modal title="正在迁移旧版工作库" onClose={() => {}} closable={false} width={560}>
        <div className="flex justify-between gap-3">
          <span>{progress ? progress.stageLabel : '正在预检与校验密码…'}</span>
          <span className="hint">{percent}%</span>
        </div>
        <progress className="mt-1 w-full" max={100} value={percent} aria-label="迁移进度" />
        <p className="hint h-5 truncate">{progress?.detail}</p>
        <ol className="mt-3">
          {STAGE_LABELS.map((label, index) => {
            const number = index + 1
            const done = number < stage || percent >= 100
            const current = !done && number === stage
            return (
              <li
                key={label}
                className={`flex gap-2.5 py-1 ${
                  current ? 'font-bold text-link' : done ? '' : 'text-muted'
                }`}
              >
                <span className={`w-4 text-center ${done ? 'text-success' : ''}`}>
                  {done ? '✓' : current ? '●' : number}
                </span>
                {label}
              </li>
            )
          })}
        </ol>
        <p className="hint mt-3">迁移过程中请不要退出应用。</p>
      </Modal>
    )
  }

  const dismiss = (): void => onFinished('cancelled')

  return (
    <Modal
      title={manual ? '导入旧版工作库' : '升级到 WorkRecord 0.5.22'}
      onClose={dismiss}
      closable={manual}
      width={600}
      dataAction="migration-wizard"
    >
      <ul className="list-disc space-y-1 pl-5">
        <li>项目、工作记录、待办、报告与资产改由内置 SQLite 数据库统一管理，与实体文件分开存放。</li>
        <li>实体文件目录只保存纯净的项目文件树，不再写入任何软件元数据文件。</li>
        <li>新增工作台统一视图、项目日历、月报、增强资产画布与 .wrenc 加密包。</li>
        <li>
          <strong>旧版目录全程只读</strong>，绝不修改或删除其中的原文件。
        </li>
      </ul>

      <form className="mt-4 grid gap-3.5" onSubmit={start}>
        {detection ? (
          <div className="rounded-lg border border-line bg-surface-2 px-3 py-2">
            <p>
              <span className="hint">旧工作库　</span>
              {detection.path}
            </p>
            <p className="hint">
              {detection.projectCount} 个项目
              {detection.hasDaily && ' · 包含日报记录'}
              {detection.hasTodo && ' · 包含待办'}
              {detection.hasEncryptedAssets && ' · 包含加密资产'}
            </p>
          </div>
        ) : null}
        {manual && (
          <div>
            <button type="button" className="btn" disabled={busy} onClick={chooseLegacy}>
              {detection ? '更换旧版目录' : '选择旧版工作库目录'}
            </button>
          </div>
        )}

        {detection && (
          <fieldset className="grid min-w-0 gap-2">
            <legend className="mb-1.5 font-bold">实体文件存储目录</legend>
            <label className="flex items-start gap-2">
              <input
                type="radio"
                name="fileMode"
                className="mt-1.5"
                checked={fileMode === 'copy'}
                onChange={() => setFileMode('copy')}
              />
              <span>
                复制到指定新文件目录
                <small className="hint block">项目文件复制一份到新位置，旧库保持完整可回退</small>
              </span>
            </label>
            {fileMode === 'copy' && (
              <div className="flex gap-2 pl-6">
                <input
                  className="input"
                  readOnly
                  value={copyRoot}
                  placeholder="尚未选择目录（不能与旧库互相嵌套）"
                  aria-label="新文件目录"
                />
                <button type="button" className="btn" disabled={busy} onClick={chooseRoot}>
                  选择目录
                </button>
              </div>
            )}
            <label className="flex items-start gap-2">
              <input
                type="radio"
                name="fileMode"
                className="mt-1.5"
                disabled={detection.projectCount === 0 || reuseBlocked}
                checked={fileMode === 'reuse'}
                onChange={() => setFileMode('reuse')}
              />
              <span className="min-w-0">
                直接复用旧库 projects/ 作为文件目录
                <small className="hint block">不复制文件，新版之后的文件操作会作用在该目录</small>
                {reuseBlocked && (
                  <small className="hint block">
                    当前已配置其他文件目录，需复制到当前目录以保留现有文件
                  </small>
                )}
                {fileMode === 'reuse' && <small className="block">{detection.projectsDir}</small>}
              </span>
            </label>
          </fieldset>
        )}

        {detection?.hasEncryptedAssets && (
          <fieldset className="grid min-w-0 gap-2.5">
            <legend className="mb-1.5 font-bold">加密资产</legend>
            {!skipAssets && (
              <label className="field">
                <span>旧版主密码</span>
                <input
                  type="password"
                  className="input"
                  autoComplete="off"
                  value={legacyPassword}
                  onChange={(event) => setLegacyPassword(event.target.value)}
                />
              </label>
            )}
            {needsNewPassword && (
              <div className="grid grid-cols-2 gap-3">
                <label className="field">
                  <span>新主密码（至少 8 位）</span>
                  <input
                    type="password"
                    className="input"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>确认新主密码</span>
                  <input
                    type="password"
                    className="input"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                  />
                </label>
              </div>
            )}
            {configured && !skipAssets && (
              <label className="field">
                <span>当前新版主密码（与旧密码相同时可留空）</span>
                <input
                  type="password"
                  className="input"
                  autoComplete="off"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                />
              </label>
            )}
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={skipAssets}
                onChange={(event) => setSkipAssets(event.target.checked)}
              />
              暂不迁移旧加密资产（原文件仍保留在旧目录）
            </label>
          </fieldset>
        )}

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}

        {confirmSkip && (
          <p className="hint">
            跳过后以空白数据开始；之后仍可在「系统设置 - 数据目录」中导入旧版工作库。
          </p>
        )}
        <div className="modal-actions">
          {manual ? (
            <button type="button" className="btn mr-auto" disabled={busy} onClick={dismiss}>
              取消
            </button>
          ) : (
            <button
              type="button"
              className="btn mr-auto"
              disabled={busy}
              onClick={() => (confirmSkip ? skip() : setConfirmSkip(true))}
            >
              {confirmSkip ? '确认跳过' : '跳过迁移，全新开始'}
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy || !detection}>
            {error && detection ? '重试迁移' : '开始迁移'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
