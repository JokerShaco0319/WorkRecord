import { Icon } from '../../components/Ui'
/** 账号 / 硬件表单，以及全部项目共用的资产子类型目录 */
import { useEffect, useRef, useState, type ComponentProps, type CSSProperties, type FormEvent } from 'react'
import type { AssetItem, AssetSubtypeItem } from '@shared/api'
import { ASSET_ICONS } from '@shared/icons'
import Modal, { useSubmit } from '../../components/Modal'
import { errorMessage, useAppActions } from '../../navigation'
import { AssetIcon } from './AssetListView'

// 编辑时只在当前输入框内短暂显示，失焦或停止输入后恢复遮罩。
function PrivateInput(props: ComponentProps<'input'>) {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!shown) return
    const hide = () => setShown(false)
    const timer = window.setTimeout(hide, 15000)
    window.addEventListener('blur', hide)
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('blur', hide)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [shown, props.value])
  return <input {...props} autoComplete="off" type={shown ? 'text' : 'password'}
    onFocus={() => setShown(true)} onClick={() => setShown(true)}
    onBlur={() => setShown(false)} onChange={event => {
      setShown(true)
      props.onChange?.(event)
    }} />
}

const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*+-=?'
const PASSWORD_LENGTH = 24
const MAX_TYPE_NAME = 16

/** 24 位随机密码；丢弃超出整倍数的字节，避免取模偏差 */
export function generatePassword(): string {
  const limit = 256 - (256 % PASSWORD_ALPHABET.length)
  const byte = new Uint8Array(1)
  let password = ''
  while (password.length < PASSWORD_LENGTH) {
    crypto.getRandomValues(byte)
    if (byte[0] < limit) password += PASSWORD_ALPHABET[byte[0] % PASSWORD_ALPHABET.length]
  }
  return password
}

function IconPicker({ value, onChange }: { value: number; onChange: (index: number) => void }) {
  return (
    <div className="grid grid-cols-6 gap-1" role="radiogroup" aria-label="图标">
      {ASSET_ICONS.map((icon) => (
        <label key={icon.index} className="relative" title={icon.name}>
          <input
            type="radio"
            name="glyph"
            className="peer absolute opacity-0"
            aria-label={icon.name}
            checked={value === icon.index}
            onChange={() => onChange(icon.index)}
          />
          <span className="flex cursor-pointer justify-center rounded-md border border-line p-[7px] peer-checked:border-primary peer-checked:bg-accent-soft peer-checked:text-primary peer-focus-visible:ring-2 peer-focus-visible:ring-primary">
            <AssetIcon index={icon.index} />
          </span>
        </label>
      ))}
    </div>
  )
}

interface PropertyRow {
  key: number
  name: string
  value: string
}

export default function AssetFormModal({
  projectId,
  hardware,
  point,
  asset,
  subtypes,
  takenTitles,
  onSaved,
  onClose
}: {
  projectId: number
  hardware: boolean
  point?: { x: number; y: number }
  /** 传入则为编辑 */
  asset?: AssetItem
  subtypes: AssetSubtypeItem[]
  /** 项目内其他资产已使用的名称 */
  takenTitles: string[]
  onSaved: (asset: AssetItem) => void
  onClose: () => void
}) {
  const presets = subtypes.filter((item) => item.isHardware === hardware)
  const [title, setTitle] = useState(asset?.title ?? '')
  const [typeName, setTypeName] = useState(asset?.subtypeName ?? presets[0]?.name ?? '')
  const [iconIndex, setIconIndex] = useState(asset?.iconIndex ?? presets[0]?.iconIndex ?? 0)
  const [ref, setRef] = useState(asset?.ref ?? '')
  const [extra, setExtra] = useState(asset?.extra ?? '')
  const [secret, setSecret] = useState(asset?.secret ?? '')
  const [generated, setGenerated] = useState(false)
  const [visible, setVisible] = useState(asset?.visible ?? false)
  const [properties, setProperties] = useState<PropertyRow[]>(() =>
    (asset?.properties ?? []).map(([name, value], key) => ({ key, name, value }))
  )
  /** 新增属性行的序号，也用于让新行自动获得焦点 */
  const nextKey = useRef(properties.length)
  const [focusKey, setFocusKey] = useState(-1)
  const { busy, error, run } = useSubmit()
  const kind = hardware ? '硬件' : '账号'

  function addProperty(): void {
    const key = nextKey.current++
    setProperties((rows) => [...rows, { key, name: '', value: '' }])
    setFocusKey(key)
  }

  function editProperty(key: number, patch: Partial<PropertyRow>): void {
    setProperties((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)))
  }

  function submit(event: FormEvent): void {
    event.preventDefault()
    void run(async () => {
      const name = title.trim()
      if (!name || takenTitles.includes(name)) throw new Error('请填写项目内唯一的资产名称')

      const pairs: [string, string][] = []
      for (const row of properties) {
        const key = row.name.trim()
        const value = row.value.trim()
        if (!key && !value) continue
        if (!key || !value) throw new Error('请填写属性名和属性值')
        if (pairs.some(([existing]) => existing === key)) throw new Error('属性名重复，请修改')
        pairs.push([key, value])
      }

      const subtypeName = typeName.trim()
      if (!subtypeName || [...subtypeName].length > MAX_TYPE_NAME) {
        throw new Error(`子类型名称请填写 1 至 ${MAX_TYPE_NAME} 个字符`)
      }

      const saved = await window.api.assets.save(projectId, {
        ...point,
        id: asset?.id ?? null,
        isHardware: hardware,
        subtypeName,
        iconIndex,
        title: name,
        ref,
        extra,
        secret: hardware ? null : secret,
        properties: pairs,
        visible
      })
      onSaved(saved)
    })
  }

  return (
    <Modal title={`${asset ? '编辑' : '新增'}${kind}`} onClose={onClose} closable={!busy}>
      <form className="grid gap-3.5" onSubmit={submit}>
        <label className="field">
          <span>资产名称</span>
          <input
            className="input"
            autoFocus
            required
            maxLength={60}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>

        <fieldset className="grid grid-cols-2 gap-1.5">
          <legend className="hint mb-2">资产子类型</legend>
          {presets.map((item) => (
            <label key={item.id} className="flex cursor-pointer items-center gap-1.5">
              <input
                type="radio"
                name="subtype"
                checked={typeName === item.name}
                onChange={() => {
                  setTypeName(item.name)
                  setIconIndex(item.iconIndex)
                }}
              />
              <span
                className="inline-flex max-w-full items-center gap-[5px] overflow-hidden rounded-[5px] bg-[color-mix(in_srgb,var(--tone)_10%,var(--surface))] px-2 py-px text-[13px] leading-[21px] font-semibold whitespace-nowrap text-[var(--tone)] dark:bg-[color-mix(in_srgb,var(--tone)_26%,var(--surface))] dark:text-[color-mix(in_srgb,var(--tone)_40%,white)]"
                style={{ '--tone': item.color } as CSSProperties}
              >
                <AssetIcon index={item.iconIndex} />
                <span className="truncate">{item.name}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <label className="field">
          <span>自定义子类型名称</span>
          <input
            className="input"
            required
            maxLength={MAX_TYPE_NAME}
            value={typeName}
            onChange={(event) => setTypeName(event.target.value)}
          />
        </label>
        <small className="hint">Lucide 图标 · 新名称会保存为可复用的子类型</small>
        <IconPicker value={iconIndex} onChange={setIconIndex} />

        <label className="field">
          <span>{hardware ? '型号 / 序列号' : '登录名'}</span>
          <PrivateInput
            className="input"
            autoComplete="off"
            maxLength={180}
            value={ref}
            onChange={(event) => setRef(event.target.value)}
          />
        </label>
        <label className="field">
          <span>{hardware ? '存放位置' : '服务地址'}</span>
          <PrivateInput
            className="input"
            autoComplete="off"
            maxLength={180}
            value={extra}
            onChange={(event) => setExtra(event.target.value)}
          />
        </label>

        {!hardware && (
          <>
            <label className="field">
              <span>密码</span>
              <input
                type="password"
                className="input"
                autoComplete="new-password"
                value={secret}
                onChange={(event) => {
                  setSecret(event.target.value)
                  setGenerated(false)
                }}
              />
            </label>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setSecret(generatePassword())
                  setGenerated(true)
                }}
              >
                随机生成密码
              </button>
              {generated && (
                <small className="hint">已生成 {PASSWORD_LENGTH} 位随机密码，保存后生效</small>
              )}
            </div>
          </>
        )}

        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={visible}
            onChange={(event) => setVisible(event.target.checked)}
          />
          允许单击查看此条目的字段（15 秒后隐藏）
        </label>

        <div className="flex items-center justify-between gap-2.5">
          <b>自定义属性</b>
          <button type="button" className="btn" onClick={addProperty}>
            <Icon name="plus" /> 添加属性
          </button>
        </div>
        {properties.map((row) => (
          <div key={row.key} className="grid grid-cols-[1fr_1.5fr_auto] gap-1.5">
            <input
              className="input"
              placeholder="属性名"
              aria-label="属性名"
              maxLength={36}
              autoFocus={row.key === focusKey}
              value={row.name}
              onChange={(event) => editProperty(row.key, { name: event.target.value })}
            />
            <PrivateInput
              className="input"
              placeholder="属性值"
              aria-label="属性值"
              maxLength={180}
              value={row.value}
              onChange={(event) => editProperty(row.key, { value: event.target.value })}
            />
            <button
              type="button"
              className="btn-link"
              onClick={() => setProperties((rows) => rows.filter((item) => item.key !== row.key))}
            >
              移除
            </button>
          </div>
        ))}

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            保存
          </button>
        </div>
      </form>
    </Modal>
  )
}

type CatalogDialog =
  | { type: 'edit'; item?: AssetSubtypeItem }
  | { type: 'delete'; item: AssetSubtypeItem }

export function SubtypeCatalogModal({ onClose }: { onClose: () => void }) {
  const { dataVersion, notifyDataChanged } = useAppActions()
  const [items, setItems] = useState<AssetSubtypeItem[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [dialog, setDialog] = useState<CatalogDialog | null>(null)

  useEffect(() => {
    let cancelled = false
    window.api.catalog
      .listSubtypes()
      .then((next) => {
        if (!cancelled) setItems(next)
      })
      .catch((cause) => {
        if (!cancelled) setLoadError(errorMessage(cause))
      })
    return () => {
      cancelled = true
    }
  }, [dataVersion])

  return (
    <Modal title="资产子类型管理" onClose={onClose}>
      <div className="flex items-center justify-between gap-2.5">
        <small className="hint">工作库内所有项目共用</small>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setDialog({ type: 'edit' })}
        >
          <Icon name="plus" /> 新增
        </button>
      </div>
      {loadError && <p className="form-error mt-3">{loadError}</p>}
      <div className="mt-2">
        {items?.map((item) => (
          <div
            key={item.id}
            className="flex items-center justify-between gap-2.5 border-b border-line py-2.5"
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <AssetIcon index={item.iconIndex} />
              {item.name} · {item.isHardware ? '硬件' : '账号'}
              <small className="hint">{item.assetCount} 项资产</small>
            </span>
            <span className="flex shrink-0 gap-0.5">
              <button
                type="button"
                className="btn-link"
                onClick={() => setDialog({ type: 'edit', item })}
              >
                编辑
              </button>
              <button
                type="button"
                className="btn-link text-danger"
                onClick={() => setDialog({ type: 'delete', item })}
              >
                删除
              </button>
            </span>
          </div>
        ))}
      </div>
      {dialog?.type === 'edit' && (
        <SubtypeFormDialog
          item={dialog.item}
          onSaved={notifyDataChanged}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === 'delete' && items && (
        <SubtypeDeleteDialog
          item={dialog.item}
          replacements={items.filter(
            (item) => item.id !== dialog.item.id && item.isHardware === dialog.item.isHardware
          )}
          onDeleted={notifyDataChanged}
          onClose={() => setDialog(null)}
        />
      )}
    </Modal>
  )
}

function SubtypeFormDialog({
  item,
  onSaved,
  onClose
}: {
  item?: AssetSubtypeItem
  onSaved: () => void
  onClose: () => void
}) {
  const [name, setName] = useState(item?.name ?? '')
  const [hardware, setHardware] = useState(item?.isHardware ?? false)
  const [iconIndex, setIconIndex] = useState(item?.iconIndex ?? 0)
  const { busy, error, run } = useSubmit()

  function submit(event: FormEvent): void {
    event.preventDefault()
    void run(async () => {
      await window.api.catalog.saveSubtype({
        id: item?.id ?? null,
        name,
        isHardware: hardware,
        iconIndex,
        color: item?.color ?? (hardware ? '#166b5a' : '#4a58b1')
      })
      onSaved()
      onClose()
    })
  }

  return (
    <Modal title={`${item ? '编辑' : '新增'}子类型`} onClose={onClose} closable={!busy} width={440}>
      <form className="grid gap-3.5" onSubmit={submit}>
        <label className="field">
          <span>名称</span>
          <input
            className="input"
            autoFocus
            required
            maxLength={MAX_TYPE_NAME}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="field">
          <span>类别</span>
          <select
            className="input"
            disabled={Boolean(item)}
            value={hardware ? 1 : 0}
            onChange={(event) => setHardware(event.target.value === '1')}
          >
            <option value={0}>账号</option>
            <option value={1}>硬件</option>
          </select>
        </label>
        <IconPicker value={iconIndex} onChange={setIconIndex} />
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            保存
          </button>
        </div>
      </form>
    </Modal>
  )
}

function SubtypeDeleteDialog({
  item,
  replacements,
  onDeleted,
  onClose
}: {
  item: AssetSubtypeItem
  replacements: AssetSubtypeItem[]
  onDeleted: () => void
  onClose: () => void
}) {
  const [replacementId, setReplacementId] = useState(replacements[0]?.id)
  const { busy, error, run } = useSubmit()

  if (replacementId === undefined) {
    return (
      <Modal title="保留子类型" onClose={onClose} width={440}>
        <p>每种资产类别至少需要一个子类型。</p>
      </Modal>
    )
  }

  return (
    <Modal title={`删除「${item.name}」`} onClose={onClose} closable={!busy} width={440}>
      <label className="field">
        <span>将使用此类型的资产改为</span>
        <select
          className="input"
          value={replacementId}
          onChange={(event) => setReplacementId(Number(event.target.value))}
        >
          {replacements.map((option) => (
            <option key={option.id} value={option.id}>
              {option.name}
            </option>
          ))}
        </select>
      </label>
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
          className="btn btn-danger"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await window.api.catalog.deleteSubtype(item.id, replacementId)
              onDeleted()
              onClose()
            })
          }
        >
          确认删除
        </button>
      </div>
    </Modal>
  )
}
