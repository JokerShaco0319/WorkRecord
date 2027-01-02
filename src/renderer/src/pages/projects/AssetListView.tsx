import { Icon, EmptyState } from '../../components/Ui'
/** 资产列表视图，以及列表、关系图共用的子类型标签与字段展示 */
import { useState, useEffect, type CSSProperties } from 'react'
import type { AssetItem } from '@shared/api'
import { ASSET_ICONS } from '@shared/icons'

export const ASSET_PAGE_SIZE = 8

/** 资产的可复制字段，空值不展示；下标即字段选中序号 */
export function assetFields(asset: AssetItem): [string, string][] {
  const fields: [string, string][] = [
    [asset.isHardware ? '型号 / 序列号' : '登录名', asset.ref],
    ...(asset.isHardware ? [] : [['密码', asset.secret ?? ''] as [string, string]]),
    [asset.isHardware ? '存放位置' : '服务地址', asset.extra],
    ...asset.properties
  ]
  return fields.filter(([, value]) => value)
}

/** 图标来自内置常量，可直接内联 SVG */
export function AssetIcon({ index }: { index: number }) {
  const icon = ASSET_ICONS.find((item) => item.index === index) ?? ASSET_ICONS[0]
  return (
    <span
      className="inline-flex shrink-0 [&>svg]:size-4"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: icon.svg }}
    />
  )
}

export function SubtypeTag({
  name,
  iconIndex,
  color
}: {
  name: string
  iconIndex: number
  color: string
}) {
  return (
    <span
      className="inline-flex max-w-full items-center gap-[5px] overflow-hidden rounded-[5px] bg-[color-mix(in_srgb,var(--tone)_10%,var(--surface))] px-2 py-px text-[13px] leading-[21px] font-semibold whitespace-nowrap text-[var(--tone)] dark:bg-[color-mix(in_srgb,var(--tone)_26%,var(--surface))] dark:text-[color-mix(in_srgb,var(--tone)_40%,white)]"
      style={{ '--tone': color } as CSSProperties}
    >
      <AssetIcon index={iconIndex} />
      <span className="min-w-0 truncate">{name}</span>
    </span>
  )
}

/** 单击选中字段，双击复制 */
export function AssetFieldList({
  asset,
  chosen,
  onSelect,
  onCopy
}: {
  asset: AssetItem
  /** 选中字段序号，-1 表示未选中 */
  chosen: number
  onSelect: (index: number) => void
  onCopy: (index: number) => void
}) {
  const [preview, setPreview] = useState<{ index: number; ready: boolean } | null>(null)
  useEffect(() => {
    if (!preview) return
    const hide = () => setPreview(null)
    if (chosen !== preview.index || !asset.visible) {
      hide()
      return
    }
    // 双击复制时不闪现明文。
    const timer = preview.ready
      ? window.setTimeout(hide, 15000)
      : window.setTimeout(() => setPreview({ ...preview, ready: true }), 300)
    window.addEventListener('blur', hide)
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('blur', hide)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [preview, chosen, asset.visible])
  const fields = assetFields(asset)
  if (fields.length === 0) return <small className="hint">暂无属性</small>
  return (
    <div>
      {fields.map(([name, value], index) => (
        <div
          key={index}
          className={`grid cursor-copy grid-cols-[minmax(90px,1fr)_2fr] items-center gap-1.5 rounded py-1 select-none [overflow-wrap:anywhere] hover:bg-accent-soft ${
            index === chosen ? 'bg-accent-soft ring-1 ring-primary/40 ring-inset' : ''
          }`}
          title={asset.visible ? '单击查看 15 秒，双击复制' : '已隐藏，双击复制'}
          data-field={index}
          role="button"
          tabIndex={0}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              if (!event.repeat) event.currentTarget.click()
            }
          }}
          onClick={() => {
            onSelect(index)
            if (asset.visible) setPreview({ index, ready: false })
          }}
          onDoubleClick={() => { setPreview(null); onCopy(index) }}
        >
          <small className="hint">{name}</small>
          <span>{asset.visible && preview?.ready && preview.index === index && chosen === index ? value : '••••••••'}</span>
        </div>
      ))}
    </div>
  )
}

export default function AssetListView({
  assets,
  page,
  activeId,
  activeField,
  onPageChange,
  onSelect,
  onCopy,
  filtered,
  onReset,
  onPin,
  onLocate,
  onEdit,
  onDelete
}: {
  /** 已按搜索与类型筛选 */
  assets: AssetItem[]
  /** 从 0 开始，超出范围时按末页展示 */
  page: number
  activeId: number | null
  activeField: number
  onPageChange: (page: number) => void
  /** fieldIndex 为 -1 表示只选中条目 */
  onSelect: (assetId: number, fieldIndex: number) => void
  onCopy: (assetId: number, fieldIndex: number) => void
  filtered: boolean
  onReset: () => void
  onPin: (asset: AssetItem) => void
  onLocate: (asset: AssetItem) => void
  onEdit: (asset: AssetItem) => void
  onDelete: (asset: AssetItem) => void
}) {
  const pages = Math.max(1, Math.ceil(assets.length / ASSET_PAGE_SIZE))
  const current = Math.min(page, pages - 1)
  const rows = assets.slice(current * ASSET_PAGE_SIZE, (current + 1) * ASSET_PAGE_SIZE)

  return (
    <section className="asset-list" data-project-scroll>
      {rows.length === 0 && <EmptyState icon="lock" title={filtered ? '没有匹配的资产' : '还没有资产'}>
        {filtered ? <button className="btn-link" onClick={onReset}>清空筛选</button>
          : '点击「新增账号」或「新增硬件」，也可以从「更多」导入加密文档。'}
      </EmptyState>}
      {rows.map((asset) => (
        <div
          key={asset.id}
          id={`asset-row-${asset.id}`}
          data-chosen={asset.id === activeId || undefined}
          className="grid cursor-pointer grid-cols-1 items-center gap-3.5 border-b border-line p-3 [overflow-wrap:anywhere] data-chosen:bg-accent-soft/60 data-chosen:shadow-[inset_3px_0_var(--primary)] min-[1050px]:grid-cols-[1fr_2fr_auto]"
          onClick={(event) => {
            if (!(event.target as Element).closest('[data-field],button')) onSelect(asset.id, -1)
          }}
        >
          <div className="min-w-0">
            <SubtypeTag name={asset.subtypeName} iconIndex={asset.iconIndex} color={asset.color} />
            <h2 className="mt-1 !text-sm">{asset.pinned && <span className="text-link"><Icon name="star" filled /> </span>}{asset.title}</h2>
          </div>
          <div className="min-w-0">
            <AssetFieldList
              asset={asset}
              chosen={asset.id === activeId ? activeField : -1}
              onSelect={(index) => onSelect(asset.id, index)}
              onCopy={(index) => onCopy(asset.id, index)}
            />
          </div>
          <div className="flex gap-0.5">
            <button type="button" className="btn-link" aria-pressed={asset.pinned} onClick={() => onPin(asset)}>
              {asset.pinned ? '取消置顶' : '置顶'}
            </button>
            <button type="button" className="btn-link" onClick={() => onLocate(asset)}>
              定位
            </button>
            <button type="button" className="btn-link" onClick={() => onEdit(asset)}>
              编辑
            </button>
            <button type="button" className="btn-link text-danger" onClick={() => onDelete(asset)}>
              删除
            </button>
          </div>
        </div>
      ))}
      {rows.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3.5">
        <small className="hint">共 {assets.length} 项</small>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            className="btn"
            disabled={current === 0}
            onClick={() => onPageChange(current - 1)}
          >
            上一页
          </button>
          <span>
            {current + 1} / {pages}
          </span>
          <button
            type="button"
            className="btn"
            disabled={current + 1 >= pages}
            onClick={() => onPageChange(current + 1)}
          >
            下一页
          </button>
        </div>
      </div>}
    </section>
  )
}
