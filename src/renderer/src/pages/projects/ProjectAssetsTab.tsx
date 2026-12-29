/** 项目资产管理：统一密码门禁、列表与关系图 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { AssetItem, AssetSubtypeItem, ProjectAssetBundle, SecurityStatus } from '@shared/api'
import { ConfirmModal, useSubmit } from '../../components/Modal'
import { errorMessage, useAppActions } from '../../navigation'
import AssetFormModal, { SubtypeCatalogModal } from './AssetFormModal'
import AssetGraphCanvas, { type NodeMove } from './AssetGraphCanvas'
import AssetListView, { ASSET_PAGE_SIZE, assetFields } from './AssetListView'
import { WrencImportDialog } from './WrencDialogs'

const EXPIRY_OPTIONS = [5, 10, 20, 30, 60, 120]
const MIN_PASSWORD_LENGTH = 8

/**
 * 统一密码门禁：仅在已解锁时渲染 children。
 * 锁定（手动或空闲超时）时 children 整体卸载，明文状态与弹窗随之丢弃。
 */
export function AssetUnlockGate({
  children,
  panelClassName
}: {
  children: ReactNode
  panelClassName?: string
}) {
  const { dataVersion, toast } = useAppActions()
  const [status, setStatus] = useState<SecurityStatus | null>(null)
  const [loadError, setLoadError] = useState('')
  /** 锁定事件使进行中的状态查询作废 */
  const generation = useRef(0)

  function refresh(): void {
    const requested = ++generation.current
    window.api.security
      .status()
      .then((next) => {
        if (requested !== generation.current) return
        setStatus(next)
        setLoadError('')
      })
      .catch((cause) => {
        if (requested === generation.current) setLoadError(errorMessage(cause))
      })
  }

  useEffect(
    () =>
      window.api.security.onLocked(() => {
        generation.current++
        setStatus({ configured: true, unlocked: false })
        toast.show('资产管理已锁定')
      }),
    [toast]
  )

  // 恢复备份、迁移等会改变密码配置
  useEffect(refresh, [dataVersion])

  if (loadError) return <p className="form-error">{loadError}</p>
  if (!status) return <p className="hint">正在加载…</p>
  if (status.unlocked) return <>{children}</>
  return <UnlockPanel className={panelClassName} configured={status.configured} onUnlocked={refresh} />
}

function UnlockPanel({
  className = 'card mx-auto my-11 max-w-[540px]',
  configured,
  onUnlocked
}: {
  className?: string
  configured: boolean
  onUnlocked: () => void
}) {
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const { busy, error, run } = useSubmit()

  function submit(event: FormEvent): void {
    event.preventDefault()
    void run(async () => {
      if (configured) {
        if (!(await window.api.security.unlock(password))) throw new Error('密码不正确，请重试')
      } else {
        if (password !== repeat) throw new Error('两次输入不一致')
        await window.api.security.setup(password)
      }
      onUnlocked()
    })
  }

  return (
    <section className={className} data-action="asset-gate">
      <h2>{configured ? '解锁资产管理' : '设置统一密码'}</h2>
      <p className="my-3.5">本次会话内所有项目共用一次解锁。</p>
      <form className="grid gap-3" onSubmit={submit}>
        <input
          type="password"
          className="input"
          autoFocus
          required
          minLength={MIN_PASSWORD_LENGTH}
          autoComplete="off"
          aria-label="统一密码"
          placeholder={`统一密码（至少 ${MIN_PASSWORD_LENGTH} 位）`}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        {!configured && (
          <input
            type="password"
            className="input"
            required
            autoComplete="off"
            aria-label="再次输入密码"
            placeholder="再次输入密码"
            value={repeat}
            onChange={(event) => setRepeat(event.target.value)}
          />
        )}
        <div>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {configured ? '解锁' : '设置并进入'}
          </button>
        </div>
      </form>
      {error && (
        <p className="form-error mt-3" role="alert">
          {error}
        </p>
      )}
      <small className="hint mt-3.5 block">
        导出的文档以当前统一密码加密，请保留该密码。忘记密码将无法读取资产数据。
      </small>
    </section>
  )
}

export default function ProjectAssetsTab({
  projectId,
  focusRequest
}: {
  projectId: number
  /** 每次跳转是一个新对象；携带 assetId 时解锁后定位到该资产 */
  focusRequest?: { assetId?: number }
}) {
  const [focusId, setFocusId] = useState<number | null>(null)

  useEffect(() => {
    if (focusRequest?.assetId !== undefined) setFocusId(focusRequest.assetId)
  }, [focusRequest])

  return (
    <AssetUnlockGate>
      <AssetWorkspace
        projectId={projectId}
        focusId={focusId}
        onFocused={() => setFocusId(null)}
      />
    </AssetUnlockGate>
  )
}

type ViewMode = 'list' | 'graph'
type KindFilter = 'all' | 'account' | 'hardware' | number

type Dialog =
  | { type: 'asset'; hardware: boolean; asset?: AssetItem }
  | { type: 'delete'; asset: AssetItem }
  | { type: 'subtypes' }
  | { type: 'import' }

/** 与原型一致：视图选择在切换项目与标签页后保留 */
let rememberedMode: ViewMode = 'list'

function AssetWorkspace({
  projectId,
  focusId,
  onFocused
}: {
  projectId: number
  focusId: number | null
  onFocused: () => void
}) {
  const { dataVersion, notifyDataChanged, settings, updateSettings, toast, navigate } =
    useAppActions()
  const [bundle, setBundle] = useState<ProjectAssetBundle | null>(null)
  const [subtypes, setSubtypes] = useState<AssetSubtypeItem[]>([])
  const [loadError, setLoadError] = useState('')
  const [mode, setMode] = useState<ViewMode>(rememberedMode)
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<KindFilter>('all')
  const [page, setPage] = useState(0)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [activeField, setActiveField] = useState(-1)
  const [locateRequest, setLocateRequest] = useState<{ id: number } | null>(null)
  const [scrollId, setScrollId] = useState<number | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [clipNote, setClipNote] = useState('')
  const clipTimer = useRef<number | undefined>(undefined)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => () => window.clearTimeout(clipTimer.current), [])

  useEffect(() => {
    let cancelled = false
    Promise.all([window.api.assets.listByProject(projectId), window.api.catalog.listSubtypes()])
      .then(([nextBundle, nextSubtypes]) => {
        if (cancelled) return
        setBundle(nextBundle)
        setSubtypes(nextSubtypes)
        setLoadError('')
      })
      .catch((cause) => {
        if (!cancelled) setLoadError(errorMessage(cause))
      })
    return () => {
      cancelled = true
    }
  }, [projectId, dataVersion])

  const assets = bundle?.assets ?? []
  const relations = bundle?.relations ?? []
  // 选中的子类型可能已被删除
  const activeKind = typeof kind === 'number' && !subtypes.some((s) => s.id === kind) ? 'all' : kind
  const keyword = query.trim().toLowerCase()
  const matched = assets.filter(
    (asset) =>
      (activeKind === 'all' ||
        (activeKind === 'account' && !asset.isHardware) ||
        (activeKind === 'hardware' && asset.isHardware) ||
        activeKind === asset.subtypeId) &&
      asset.title.toLowerCase().includes(keyword)
  )
  const selectedAsset = assets.find((asset) => asset.id === selectedId)
  // 关系图底部面板总有一个当前资产；列表需用户明确选中
  const activeId = selectedAsset?.id ?? (mode === 'graph' ? (assets[0]?.id ?? null) : null)

  function switchMode(next: ViewMode): void {
    rememberedMode = next
    setMode(next)
    setActiveField(-1)
  }

  function select(assetId: number, fieldIndex = -1): void {
    setSelectedId(assetId)
    setActiveField(fieldIndex)
  }

  function resetFilters(): void {
    setQuery('')
    setKind('all')
    setPage(0)
    setActiveField(-1)
  }

  /** 清除筛选并让指定资产进入可见区域 */
  function reveal(assetId: number, list: AssetItem[]): void {
    const index = list.findIndex((asset) => asset.id === assetId)
    if (index < 0) return
    resetFilters()
    select(assetId)
    setPage(Math.floor(index / ASSET_PAGE_SIZE))
    if (mode === 'graph') setLocateRequest({ id: assetId })
    else setScrollId(assetId)
  }

  // 全局搜索跳转
  useEffect(() => {
    if (focusId === null || !bundle) return
    reveal(focusId, bundle.assets)
    onFocused()
  }, [focusId, bundle])

  useEffect(() => {
    if (scrollId === null) return
    document.getElementById(`asset-row-${scrollId}`)?.scrollIntoView({ block: 'nearest' })
    setScrollId(null)
  }, [scrollId])

  async function copyField(assetId: number, fieldIndex: number): Promise<void> {
    const asset = assets.find((item) => item.id === assetId)
    const value = asset && assetFields(asset)[fieldIndex]?.[1]
    if (!value) {
      toast.show('该字段为空')
      return
    }
    try {
      const { expirySeconds } = await window.api.security.copySecret(value)
      const note = expirySeconds > 0 ? `复制成功 · ${expirySeconds} 秒后尝试清除` : '复制成功'
      window.clearTimeout(clipTimer.current)
      setClipNote(note)
      toast.show(note)
      if (expirySeconds > 0) {
        clipTimer.current = window.setTimeout(
          () => setClipNote('复制内容已到期'),
          expirySeconds * 1000
        )
      }
    } catch (error) {
      toast.error(error)
    }
  }

  const shortcut = useRef<(event: KeyboardEvent) => void>(() => {})
  shortcut.current = (event) => {
    const target = event.target as Element | null
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.repeat) return
    if (target?.closest?.('input,textarea,select,[contenteditable="true"]')) return
    if (document.querySelector('[aria-modal="true"]')) return
    const key = event.key.toLowerCase()
    if (key !== 'b' && key !== 'c') return
    if (event.shiftKey && (key !== 'c' || activeField < 0)) return
    // 页面上有划选文字时保留系统复制
    if (key === 'c' && !event.shiftKey && window.getSelection()?.toString()) return
    const asset = assets.find((item) => item.id === activeId)
    if (!asset || (mode === 'list' && !document.getElementById(`asset-row-${asset.id}`))) return
    event.preventDefault()
    event.stopImmediatePropagation()

    const name =
      key === 'b'
        ? asset.isHardware
          ? '型号 / 序列号'
          : '登录名'
        : asset.isHardware
          ? '存放位置'
          : '密码'
    const index = assetFields(asset).findIndex(([label]) => label === name)
    void copyField(asset.id, event.shiftKey ? activeField : index)
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => shortcut.current(event)
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  function moveNodes(moves: NodeMove[]): void {
    const points = new Map(moves.map((move) => [move.id, move]))
    setBundle(
      (current) =>
        current && {
          ...current,
          assets: current.assets.map((asset) => {
            const point = points.get(asset.id)
            return point ? { ...asset, x: point.x, y: point.y } : asset
          })
        }
    )
    window.api.assets.moveNodes(moves).catch((error) => {
      toast.error(error)
      notifyDataChanged()
    })
  }

  function onSaved(saved: AssetItem): void {
    const exists = assets.some((asset) => asset.id === saved.id)
    const next = exists
      ? assets.map((asset) => (asset.id === saved.id ? saved : asset))
      : [...assets, saved]
    setBundle((current) => current && { ...current, assets: next })
    setDialog(null)
    reveal(saved.id, next)
    notifyDataChanged()
  }

  if (loadError) return <p className="form-error">{loadError}</p>
  if (!bundle) return <p className="hint">正在加载…</p>

  const expiry = settings.clipboardExpirySeconds
  const expiryOptions = EXPIRY_OPTIONS.includes(expiry) ? EXPIRY_OPTIONS : [expiry, ...EXPIRY_OPTIONS]
  const edit = (asset: AssetItem): void =>
    setDialog({ type: 'asset', hardware: asset.isHardware, asset })
  const remove = (asset: AssetItem): void => setDialog({ type: 'delete', asset })

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex gap-2.5">
          {(['list', 'graph'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={`btn ${mode === value ? '!bg-accent-soft !text-link' : ''}`}
              data-action={`asset-view-${value}`}
              aria-pressed={mode === value}
              onClick={() => switchMode(value)}
            >
              {value === 'list' ? '列表' : '关系图'}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2.5">
          <button type="button" className="btn" onClick={() => setDialog({ type: 'import' })}>
            导入加密文档
          </button>
          <button type="button" className="btn" onClick={() => setDialog({ type: 'subtypes' })}>
            子类型管理
          </button>
          <button
            type="button"
            className="btn btn-primary"
            data-action="add-account"
            onClick={() => setDialog({ type: 'asset', hardware: false })}
          >
            ＋ 新增账号
          </button>
          <button
            type="button"
            className="btn"
            data-action="add-hardware"
            onClick={() => setDialog({ type: 'asset', hardware: true })}
          >
            ＋ 新增硬件
          </button>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <small className="hint">
          双击字段或选中后 Ctrl+Shift+C · Ctrl+B 登录名 / 型号 · Ctrl+C 密码 / 位置
        </small>
        <label className="flex items-center gap-1.5 text-[13px]">
          剪贴板过期
          <select
            className="input !w-auto !py-1"
            aria-label="剪贴板过期"
            value={expiry}
            onChange={(event) =>
              void updateSettings({ clipboardExpirySeconds: Number(event.target.value) }).catch(
                toast.error
              )
            }
          >
            {expiryOptions.map((seconds) => (
              <option key={seconds} value={seconds}>
                {seconds > 0 ? `${seconds} 秒` : '不自动清除'}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="btn"
          data-action="lock-assets"
          onClick={() => void window.api.security.lock().catch(toast.error)}
        >
          锁定
        </button>
        <small className="hint" role="status">
          {clipNote}
        </small>
      </div>

      <div className="my-3 flex flex-wrap items-center gap-2">
        <input
          ref={searchRef}
          type="search"
          className="input !w-[210px]"
          aria-label="搜索资产名称"
          placeholder="搜索资产名称"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setPage(0)
            setActiveField(-1)
          }}
        />
        <select
          className="input !w-auto"
          aria-label="资产子类型"
          value={activeKind}
          onChange={(event) => {
            const value = event.target.value
            setKind(
              value === 'all' || value === 'account' || value === 'hardware'
                ? value
                : Number(value)
            )
            setPage(0)
            setActiveField(-1)
          }}
        >
          <option value="all">全部类型</option>
          <option value="account">全部账号</option>
          <option value="hardware">全部硬件</option>
          {subtypes.map((subtype) => (
            <option key={subtype.id} value={subtype.id}>
              {subtype.name}
            </option>
          ))}
        </select>
        <button type="button" className="btn-link" onClick={resetFilters}>
          重置
        </button>
      </div>

      {mode === 'list' ? (
        <AssetListView
          assets={matched}
          page={page}
          activeId={activeId}
          activeField={activeField}
          onPageChange={(next) => {
            setPage(next)
            setActiveField(-1)
            searchRef.current?.scrollIntoView({ block: 'nearest' })
          }}
          onSelect={select}
          onCopy={(id, index) => void copyField(id, index)}
          onLocate={(asset) => {
            select(asset.id)
            switchMode('graph')
            setLocateRequest({ id: asset.id })
          }}
          onEdit={edit}
          onDelete={remove}
        />
      ) : (
        <AssetGraphCanvas
          projectId={projectId}
          assets={assets}
          relations={relations}
          matchedIds={matched.map((asset) => asset.id)}
          filterKey={`${keyword}|${activeKind}`}
          filtering={keyword !== '' || activeKind !== 'all'}
          activeId={activeId}
          activeField={activeField}
          locateRequest={locateRequest}
          onLocated={() => setLocateRequest(null)}
          onActivate={select}
          onSelectField={select}
          onCopyField={(id, index) => void copyField(id, index)}
          onEdit={edit}
          onDelete={remove}
          onMoveNodes={moveNodes}
        />
      )}

      {dialog?.type === 'asset' && (
        <AssetFormModal
          projectId={projectId}
          hardware={dialog.hardware}
          asset={dialog.asset}
          subtypes={subtypes}
          takenTitles={assets
            .filter((asset) => asset.id !== dialog.asset?.id)
            .map((asset) => asset.title)}
          onSaved={onSaved}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === 'delete' && (
        <ConfirmModal
          title="删除资产"
          message={`删除「${dialog.asset.title}」及其 ${
            relations.filter(
              (r) => r.sourceId === dialog.asset.id || r.targetId === dialog.asset.id
            ).length
          } 条关联关系？`}
          confirmLabel="确认删除"
          danger
          onConfirm={async () => {
            await window.api.assets.remove(dialog.asset.id)
            setSelectedId(null)
            setActiveField(-1)
            notifyDataChanged()
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === 'subtypes' && <SubtypeCatalogModal onClose={() => setDialog(null)} />}
      {dialog?.type === 'import' && (
        <WrencImportDialog
          defaultProjectId={projectId}
          onImported={(target) => {
            if (target === projectId) {
              resetFilters()
              switchMode('list')
            } else {
              rememberedMode = 'list'
              navigate({ page: 'project-detail', projectId: target, tab: 'assets' })
            }
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  )
}
