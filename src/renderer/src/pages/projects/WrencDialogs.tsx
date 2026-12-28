/** `.wrenc` 加密文档的查看与导入；需在资产会话已解锁时使用 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import type {
  ProjectSummary,
  WrencBundle,
  WrencConflictAction,
  WrencImportResult
} from '@shared/api'
import Modal, { useSubmit } from '../../components/Modal'
import { errorMessage, useAppActions } from '../../navigation'

/** 会话锁定时关闭弹窗，丢弃已解密的内容 */
function useCloseOnLock(onClose: () => void): void {
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => window.api.security.onLocked(() => closeRef.current()), [])
}

/** 选择文件并解密；默认用统一密码，其他来源的文档需填写原密码 */
function EncryptedFileForm({
  submitLabel,
  onBundle
}: {
  submitLabel: string
  onBundle: (bundle: WrencBundle) => void
}) {
  const [file, setFile] = useState<File | null>(null)
  const [password, setPassword] = useState('')
  const { busy, error, run } = useSubmit()

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (!file) return
    void run(async () => {
      const result = await window.api.assets.inspectWrenc(
        window.api.files.pathOf(file),
        password || undefined
      )
      if (!result) return
      if (result.needsPassword) {
        throw new Error('该文档使用其他密码加密，请填写导出时的密码')
      }
      onBundle(result.bundle)
    })
  }

  return (
    <form className="grid gap-3" onSubmit={submit}>
      <input
        type="file"
        className="input"
        accept=".wrenc"
        aria-label="加密文档"
        required
        onChange={(event) => setFile(event.target.files?.[0] ?? null)}
      />
      <input
        type="password"
        className="input"
        autoComplete="off"
        aria-label="文档密码"
        placeholder="默认使用统一密码，也可填写原文档密码"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="submit" className="btn btn-primary" disabled={busy || !file}>
          {submitLabel}
        </button>
      </div>
    </form>
  )
}

export function WrencInspectDialog({ onClose }: { onClose: () => void }) {
  useCloseOnLock(onClose)
  const [bundle, setBundle] = useState<WrencBundle | null>(null)

  return (
    <Modal title={bundle ? '文档预览' : '查看加密文档'} onClose={onClose} width={560}>
      {bundle ? (
        <pre className="font-mono text-[13px] [overflow-wrap:anywhere] whitespace-pre-wrap">
          {JSON.stringify(bundle, null, 2)}
        </pre>
      ) : (
        <EncryptedFileForm submitLabel="读取" onBundle={setBundle} />
      )}
    </Modal>
  )
}

export function WrencImportDialog({
  defaultProjectId,
  onImported,
  onClose
}: {
  /** 省略时按文档中的项目名称匹配 */
  defaultProjectId?: number
  onImported?: (projectId: number, result: WrencImportResult) => void
  onClose: () => void
}) {
  useCloseOnLock(onClose)
  const [bundle, setBundle] = useState<WrencBundle | null>(null)
  const [busy, setBusy] = useState(false)

  return (
    <Modal title="导入加密文档" onClose={onClose} closable={!busy} width={560}>
      {bundle ? (
        <ImportPreview
          bundle={bundle}
          defaultProjectId={defaultProjectId}
          onBusyChange={setBusy}
          onImported={(projectId, result) => {
            onImported?.(projectId, result)
            onClose()
          }}
        />
      ) : (
        <EncryptedFileForm submitLabel="解密并预览" onBundle={setBundle} />
      )}
    </Modal>
  )
}

function ImportPreview({
  bundle,
  defaultProjectId,
  onBusyChange,
  onImported
}: {
  bundle: WrencBundle
  defaultProjectId?: number
  onBusyChange: (busy: boolean) => void
  onImported: (projectId: number, result: WrencImportResult) => void
}) {
  const { toast, notifyDataChanged } = useAppActions()
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null)
  const [target, setTarget] = useState<number | null>(null)
  /** 目标项目已有的资产名称，用于判断重复 */
  const [existing, setExisting] = useState<{ projectId: number; titles: Set<string> } | null>(null)
  const [actions, setActions] = useState<Record<number, WrencConflictAction>>({})
  const [loadError, setLoadError] = useState('')
  const { busy, error, run } = useSubmit()

  useEffect(() => onBusyChange(busy), [busy])

  useEffect(() => {
    let cancelled = false
    window.api.projects
      .list()
      .then((list) => {
        if (cancelled) return
        setProjects(list)
        const preferred =
          list.find((project) => project.id === defaultProjectId) ??
          list.find((project) => project.name === bundle.project) ??
          list[0]
        setTarget(preferred?.id ?? null)
      })
      .catch((cause) => {
        if (!cancelled) setLoadError(errorMessage(cause))
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (target === null) return
    let cancelled = false
    window.api.assets
      .listByProject(target)
      .then(({ assets }) => {
        if (cancelled) return
        setExisting({ projectId: target, titles: new Set(assets.map((asset) => asset.title)) })
        setLoadError('')
      })
      .catch((cause) => {
        if (!cancelled) setLoadError(errorMessage(cause))
      })
    return () => {
      cancelled = true
    }
  }, [target])

  if (projects?.length === 0) return <p className="hint">请先新建项目，再导入资产</p>

  const titles = existing && existing.projectId === target ? existing.titles : null
  const isDuplicate = (title: string): boolean => titles?.has(title.trim()) ?? false
  const duplicates = bundle.entries.filter((entry) => isDuplicate(entry.title)).length

  return (
    <div>
      <label className="field">
        <span>目标项目</span>
        <select
          className="input"
          disabled={busy}
          value={target ?? ''}
          onChange={(event) => {
            setTarget(Number(event.target.value))
            setActions({})
          }}
        >
          {projects?.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
      </label>
      <p className="hint my-3">同名资产视为重复。跳过时沿用目标条目，保留两份时自动改名。</p>
      <div className="max-h-[43vh] overflow-y-auto">
        {titles &&
          bundle.entries.map((entry) => (
            <div
              key={entry.id}
              className="flex items-center justify-between gap-2.5 border-b border-line py-2"
            >
              <span className="min-w-0">
                {entry.title}
                <br />
                <small className="hint">{entry.type}</small>
              </span>
              {isDuplicate(entry.title) ? (
                <select
                  className="input !w-auto shrink-0"
                  aria-label={`重复处理 ${entry.title}`}
                  value={actions[entry.id] ?? 'skip'}
                  onChange={(event) =>
                    setActions((current) => ({
                      ...current,
                      [entry.id]: event.target.value as WrencConflictAction
                    }))
                  }
                >
                  <option value="skip">跳过</option>
                  <option value="copy">保留两份</option>
                  <option value="replace">覆盖目标条目</option>
                </select>
              ) : (
                <span className="shrink-0">新增</span>
              )}
            </div>
          ))}
      </div>
      {(loadError || error) && (
        <p className="form-error mt-3" role="alert">
          {loadError || error}
        </p>
      )}
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <small className="hint">
          {titles
            ? `${bundle.entries.length} 项资产 · ${duplicates} 项重复 · ${bundle.relations.length} 条关系`
            : '正在检查重复资产…'}
        </small>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || !titles}
          onClick={() =>
            void run(async () => {
              const result = await window.api.assets.importWrenc(target!, bundle, actions)
              notifyDataChanged()
              toast.show(
                `新增 ${result.added} 项，覆盖 ${result.replaced} 项，跳过 ${result.skipped} 项`
              )
              onImported(target!, result)
            })
          }
        >
          确认导入
        </button>
      </div>
    </div>
  )
}
