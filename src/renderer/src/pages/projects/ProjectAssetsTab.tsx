import { nodeAt } from './workspace'
import { MoreActions } from '../../components/ActionMenu'
import { Icon } from '../../components/Ui'
/** 项目资产管理：统一密码门禁、列表与关系图 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { AssetItem, AssetSubtypeItem, ProjectAssetBundle, SecurityStatus } from '@shared/api'
import { ConfirmModal, useSubmit } from '../../components/Modal'
import { errorMessage, useAppActions } from '../../navigation'
import { visitAsset, positionOf, useProjectScroll } from './projectBrowsing'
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
      <p className="my-3.5">所有项目使用统一密码。离开或切换项目时自动锁定资产。</p>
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
      <AssetWorkspace key={projectId}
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
  | { type: 'asset'; hardware: boolean; asset?: AssetItem; point?: { x: number; y: number } }
  | { type: 'delete'; asset: AssetItem }
  | { type: 'subtypes' }
  | { type: 'import' }

function pinnedFirst(items: AssetItem[]): AssetItem[] {
  return [...items].sort((a, b) => Number(b.pinned) - Number(a.pinned))
}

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
  const [compact, setCompact] = useState(false)
  function createAsset(hardware: boolean, point?: { x: number; y: number }) {
    if (mode === 'graph' && !point) {
      const stage = document.querySelector<HTMLElement>('[data-action=asset-stage]')
      const camera = positionOf(projectId).camera ?? { x: 0, y: 0, z: 1 }
      if (stage) point = nodeAt({ x: stage.clientWidth / 2, y: stage.clientHeight / 2 }, camera)
    }
    setDialog({ type: 'asset', hardware, point })
  }
  const [mode, setMode] = useState<ViewMode>(() => positionOf(projectId).mode ?? 'list')
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<KindFilter>('all')
  const [page, setPage] = useState(0)
  const [recentIds, setRecentIds] = useState(() => positionOf(projectId).recentAssetIds ?? [])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [activeField, setActiveField] = useState(-1)
  const [locateRequest, setLocateRequest] = useState<{ id: number } | null>(null)
  const [scrollId, setScrollId] = useState<number | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [clipNote, setClipNote] = useState('')
  const [deadline, setDeadline] = useState(0)
  const copyRequest = useRef(0)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!deadline) return
    function tick(): void {
      const seconds = Math.ceil((deadline - Date.now()) / 1000)
      setClipNote(seconds > 0 ? '已复制 · ' + seconds + ' 秒后尝试清除' : '复制内容已到期')
      if (seconds <= 0) setDeadline(0)
    }
    tick()
    const timer = window.setInterval(tick, 250)
    return () => window.clearInterval(timer)
  }, [deadline])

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

  useProjectScroll(projectId, 'assets', !!bundle && !loadError && mode === 'list')
  const assets = bundle?.assets ?? []
  const relations = bundle?.relations ?? []
  // 选中的子类型可能已被删除
  const activeKind = typeof kind === 'number' && !subtypes.some((s) => s.id === kind) ? 'all' : kind
  const keyword = query.trim().toLowerCase()
  const matched = pinnedFirst(assets).filter(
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
    positionOf(projectId).mode = next
    setMode(next)
    setActiveField(-1)
  }

  function select(assetId: number, fieldIndex = -1): void {
    setRecentIds(visitAsset(projectId, assetId))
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
    const index = pinnedFirst(list).findIndex((asset) => asset.id === assetId)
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
      const request = ++copyRequest.current
      setRecentIds(visitAsset(projectId, assetId))
      const started = Date.now()
      const { expirySeconds } = await window.api.security.copySecret(value)
      if (copyRequest.current !== request) return
      setDeadline(expirySeconds > 0 ? started + expirySeconds * 1000 : 0)
      if (!expirySeconds) setClipNote('已复制 · 不自动清除')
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
    if (key === 'n' && !event.shiftKey && target?.closest('.asset-workspace')) {
      event.preventDefault()
      createAsset(false)
      return
    }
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
    window.api.assets.moveNodes(projectId, moves).catch((error) => {
      toast.error(error)
      notifyDataChanged()
    })
  }

  async function togglePin(asset: AssetItem): Promise<void> {
    try {
      await window.api.assets.setPinned(projectId, asset.id, !asset.pinned)
      const next = assets.map(item => item.id === asset.id ? { ...item, pinned: !item.pinned } : item)
      setBundle(current => current && { ...current, assets: next })
      if (mode === 'list') {
        const ids = new Set(matched.map(item => item.id))
        const index = pinnedFirst(next.filter(item => ids.has(item.id))).findIndex(item => item.id === asset.id)
        setPage(Math.max(0, Math.floor(index / ASSET_PAGE_SIZE)))
        select(asset.id)
        setScrollId(asset.id)
      }
      notifyDataChanged()
    } catch (error) {
      toast.error(error)
    }
  }

  function onSaved(saved: AssetItem): void {
    const exists = assets.some((asset) => asset.id === saved.id)
    const next = exists
      ? assets.map((asset) => (asset.id === saved.id ? saved : asset))
      : [...assets, saved]
    setBundle((current) => current && { ...current, assets: next })
    setDialog(null)
    if (mode === 'graph') {
      resetFilters()
      select(saved.id)
    } else reveal(saved.id, next)
    notifyDataChanged()
  }

  if (loadError) return <p className="form-error">{loadError}</p>
  if (!bundle) return <p className="hint">正在加载…</p>

  const expiry = settings.clipboardExpirySeconds
  const expiryOptions = EXPIRY_OPTIONS.includes(expiry) ? EXPIRY_OPTIONS : [expiry, ...EXPIRY_OPTIONS]
  const recentAssets = recentIds.flatMap(id => {
    const asset = assets.find(item => item.id === id && item.projectId === projectId)
    return asset ? [{ id, label: (asset.isHardware ? '硬件' : '账号') + ' #' + id }] : []
  })
  const edit = (asset: AssetItem): void => {
    setRecentIds(visitAsset(projectId, asset.id))
    setDialog({ type: 'asset', hardware: asset.isHardware, asset })
  }
  const remove = (asset: AssetItem): void => setDialog({ type: 'delete', asset })

  return (
    <div className="asset-workspace">
      <div className="asset-actions">
        <div className="flex gap-1">
          {(['list', 'graph'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className="btn"
              data-action={`asset-view-${value}`}
              aria-pressed={mode === value}
              onClick={() => switchMode(value)}
            >
              {value === 'list' ? '列表' : '关系图'}
            </button>
          ))}
        </div>
        <button className="btn btn-primary" data-action="add-account" aria-label="新增账号" title="新增账号 (Ctrl+N)" onClick={() => createAsset(false)}>
          <Icon name="plus" />新增账号</button>
        <button className="btn" data-action="add-hardware" aria-label="新增硬件" title="新增硬件" onClick={() => createAsset(true)}>
          <Icon name="plus" />新增硬件</button>
        <MoreActions label="更多资产操作" items={[
          ['导入加密文档', () => setDialog({ type: 'import' })],
          ['资产子类型管理', () => setDialog({ type: 'subtypes' })],
          [compact ? '显示最近访问' : '收起最近访问', () => setCompact(!compact)],
          ...expiryOptions.map(seconds => ['剪贴板 · ' + (seconds ? seconds + ' 秒' : '不自动清除') + (seconds === expiry ? ' ✓' : ''),
            () => void updateSettings({ clipboardExpirySeconds: seconds }).catch(toast.error)] as [string, () => void])
        ]} />
        <button
          type="button"
          className="btn"
          data-action="lock-assets"
          onClick={() => void window.api.security.lock().catch(toast.error)}
        >
          <Icon name="lock" />锁定
        </button>
        <small className="hint tabular-nums" data-action="copy-countdown">
          {clipNote}
        </small>
      </div>

      <div className="asset-filters flex items-center gap-2">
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
          清空筛选
        </button>
      </div>

      {!compact && recentAssets.length > 0 && <div aria-label="最近访问的资产" className="my-2 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">最近访问</span>
        {recentAssets.map(item => <button key={item.id} className="btn btn-sm"
          onClick={() => reveal(item.id, assets)}>{item.label}</button>)}
        {!recentAssets.length && <span className="hint">选择资产后在此显示类型与编号，锁定时清空</span>}
        {!!recentAssets.length && <button className="btn-link" onClick={() => {
          delete positionOf(projectId).recentAssetIds
          setRecentIds([])
        }}>清空</button>}
      </div>}
      {mode === 'list' ? (
        <AssetListView
          filtered={!!keyword || activeKind !== 'all'}
          onReset={resetFilters}
          onPin={togglePin}
          assets={matched}
          page={page}
          activeId={activeId}
          activeField={activeField}
          onPageChange={(next) => {
            setPage(next)
            setActiveField(-1)
            document.querySelector('.asset-list')?.scrollTo(0, 0)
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
        <AssetGraphCanvas onCreate={createAsset}
          projectId={projectId}
          onPin={togglePin}
          clipNote={clipNote}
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
          point={dialog.point}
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
            await window.api.assets.remove(projectId, dialog.asset.id)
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
              positionOf(target).mode = 'list'
              navigate({ page: 'project-detail', projectId: target, tab: 'assets' })
            }
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  )
}
