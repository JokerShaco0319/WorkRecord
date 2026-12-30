import { Icon } from '../../components/Ui'
/** 文件管理页的弹窗：通用表单壳层、目录/命名/移动/标签表单与跨项目标签目录 */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import type { FileTagItem, ProjectFileItem } from '@shared/api'
import Modal, { useSubmit } from '../../components/Modal'
import { useAppActions } from '../../navigation'

export interface FolderOption {
  id: number
  /** 从项目根开始的完整路径，以 / 分隔展示 */
  label: string
}

function FormDialog({
  title,
  confirmLabel = '保存',
  onSubmit,
  onClose,
  children
}: {
  title: string
  confirmLabel?: string
  /** 成功后自动关闭；抛错时在弹窗内展示 */
  onSubmit: () => Promise<unknown>
  onClose: () => void
  children: ReactNode
}) {
  const { busy, error, run } = useSubmit()

  function submit(event: FormEvent): void {
    event.preventDefault()
    void run(async () => {
      await onSubmit()
      onClose()
    })
  }

  return (
    <Modal title={title} onClose={onClose} closable={!busy} width={480}>
      <form className="grid gap-3.5" onSubmit={submit}>
        {children}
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
            {confirmLabel}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function FolderSelect({
  label,
  folders,
  value,
  onChange,
  rootLabel
}: {
  label: string
  folders: FolderOption[]
  value: number | null
  onChange: (id: number | null) => void
  /** 传入时提供「项目根目录」选项（值为 null） */
  rootLabel?: string
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <select
        className="input"
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value ? Number(event.target.value) : null)}
      >
        {rootLabel && <option value="">{rootLabel}</option>}
        {folders.map((folder) => (
          <option key={folder.id} value={folder.id}>
            {folder.label}
          </option>
        ))}
      </select>
    </label>
  )
}

export function CreateFolderDialog({
  folders,
  initialParentId,
  onCreate,
  onClose
}: {
  folders: FolderOption[]
  initialParentId: number | null
  onCreate: (parentId: number | null, name: string) => Promise<unknown>
  onClose: () => void
}) {
  const [parentId, setParentId] = useState(initialParentId)
  const [name, setName] = useState('')

  return (
    <FormDialog title="新建目录" onClose={onClose} onSubmit={() => onCreate(parentId, name)}>
      <FolderSelect
        label="上级目录"
        folders={folders}
        value={parentId}
        onChange={setParentId}
        rootLabel="项目根目录"
      />
      <label className="field">
        <span>目录名称</span>
        <input
          className="input"
          autoFocus
          required
          maxLength={60}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
    </FormDialog>
  )
}

export function RenameDialog({
  title,
  initialName,
  onRename,
  onClose
}: {
  title: string
  initialName: string
  onRename: (name: string) => Promise<unknown>
  onClose: () => void
}) {
  const [name, setName] = useState(initialName)

  return (
    <FormDialog title={title} onClose={onClose} onSubmit={() => onRename(name)}>
      <label className="field">
        <span>新名称</span>
        <input
          className="input"
          autoFocus
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
    </FormDialog>
  )
}

/** 移动与「全部文件」视图下的导入都只需选择一个目录 */
export function TargetFolderDialog({
  title,
  confirmLabel,
  folders,
  initialFolderId,
  onConfirm,
  onClose
}: {
  title: string
  confirmLabel: string
  folders: FolderOption[]
  initialFolderId: number | null
  onConfirm: (folderId: number) => Promise<unknown>
  onClose: () => void
}) {
  const [folderId, setFolderId] = useState<number | null>(
    initialFolderId ?? folders[0]?.id ?? null
  )

  return (
    <FormDialog
      title={title}
      confirmLabel={confirmLabel}
      onClose={onClose}
      onSubmit={async () => {
        if (folderId === null) throw new Error('请先新建目录')
        await onConfirm(folderId)
      }}
    >
      <FolderSelect label="目标目录" folders={folders} value={folderId} onChange={setFolderId} />
    </FormDialog>
  )
}

/** 与主进程 extname 一致：以点开头且无其他点的名称视为没有扩展名 */
function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot) : ''
}

export function BatchRenameDialog({
  files,
  onRename,
  onClose
}: {
  /** 按编号顺序排列 */
  files: ProjectFileItem[]
  onRename: (prefix: string) => Promise<unknown>
  onClose: () => void
}) {
  const [prefix, setPrefix] = useState('')
  const head = prefix.trimStart()

  return (
    <FormDialog
      title={`批量重命名 ${files.length} 个文件`}
      onClose={onClose}
      onSubmit={() => onRename(prefix)}
    >
      <label className="field">
        <span>名称前缀</span>
        <input
          className="input"
          autoFocus
          required
          value={prefix}
          onChange={(event) => setPrefix(event.target.value)}
        />
      </label>
      <small className="hint">按当前顺序编号为 01、02…，保留扩展名。</small>
      {head && (
        <ul className="max-h-[30vh] overflow-y-auto text-[13px]" data-action="rename-preview">
          {files.map((file, index) => (
            <li key={file.id} className="border-b border-line py-1">
              <span className="text-muted">{file.name} <Icon name="right" /> </span>
              {head}
              {String(index + 1).padStart(2, '0')}
              {extensionOf(file.name)}
            </li>
          ))}
        </ul>
      )}
    </FormDialog>
  )
}

/** 单个文件为整体替换标签，多个文件为追加 */
export function FileTagsDialog({
  files,
  onSave,
  onClose
}: {
  files: ProjectFileItem[]
  onSave: (tags: string[], mode: 'replace' | 'append') => Promise<unknown>
  onClose: () => void
}) {
  const { toast } = useAppActions()
  const multiple = files.length > 1
  const [value, setValue] = useState(multiple ? '' : (files[0]?.tags.join('，') ?? ''))
  const [catalog, setCatalog] = useState<FileTagItem[]>([])

  useEffect(() => {
    let cancelled = false
    window.api.catalog
      .listFileTags()
      .then((list) => {
        if (!cancelled) setCatalog(list)
      })
      .catch(toast.error)
    return () => {
      cancelled = true
    }
  }, [toast])

  const parsed = value
    .split(/[,，]/)
    .map((tag) => tag.trim())
    .filter(Boolean)

  return (
    <FormDialog
      title={multiple ? `批量添加标签 · ${files.length} 个文件` : '编辑文件标签'}
      onClose={onClose}
      onSubmit={async () => {
        if (multiple && parsed.length === 0) throw new Error('请输入标签')
        await onSave(parsed, multiple ? 'append' : 'replace')
      }}
    >
      <label className="field">
        <span>标签，用逗号分隔</span>
        <input
          className="input"
          autoFocus
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      </label>
      {catalog.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {catalog.map((tag) => (
            <button
              key={tag.id}
              type="button"
              className="btn btn-sm"
              disabled={parsed.includes(tag.name)}
              onClick={() => setValue([...parsed, tag.name].join('，'))}
            >
              {tag.name}
            </button>
          ))}
        </div>
      )}
      <small className="hint">
        {multiple ? '保留原有标签并追加新标签' : '清空后保存可移除所有标签'}
      </small>
    </FormDialog>
  )
}

export function TagCatalogModal({
  onRenamed,
  onClose
}: {
  onRenamed: (previous: string, next: string) => void
  onClose: () => void
}) {
  const { dataVersion, notifyDataChanged, toast, confirm } = useAppActions()
  const [tags, setTags] = useState<FileTagItem[] | null>(null)
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<{ id: number; previous: string; name: string } | null>(null)
  const { busy, error, run } = useSubmit()

  useEffect(() => {
    let cancelled = false
    window.api.catalog
      .listFileTags()
      .then((list) => {
        if (!cancelled) setTags(list)
      })
      .catch(toast.error)
    return () => {
      cancelled = true
    }
  }, [dataVersion, toast])

  function add(event: FormEvent): void {
    event.preventDefault()
    void run(async () => {
      await window.api.catalog.saveFileTag(null, name.trim())
      setName('')
      notifyDataChanged()
      toast.show('标签已新增')
    })
  }

  function rename(event: FormEvent): void {
    event.preventDefault()
    if (!editing) return
    void run(async () => {
      const saved = await window.api.catalog.saveFileTag(editing.id, editing.name.trim())
      onRenamed(editing.previous, saved.name)
      setEditing(null)
      notifyDataChanged()
      toast.show('标签已保存')
    })
  }

  function remove(tag: FileTagItem): void {
    confirm({
      title: `删除标签「${tag.name}」`,
      message: '从工作库和所有文件移除此标签，保留文件。',
      confirmLabel: '确认删除',
      danger: true,
      onConfirm: async () => {
        await window.api.catalog.deleteFileTag(tag.id)
        notifyDataChanged()
        toast.show('标签已删除')
      }
    })
  }

  return (
    <Modal title="文件标签管理" onClose={onClose} width={480}>
      <p className="hint">工作库内所有项目共用</p>
      <form className="mt-3 flex gap-2" onSubmit={add}>
        <input
          className="input"
          required
          maxLength={16}
          placeholder="新标签名称"
          aria-label="新标签名称"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <button type="submit" className="btn btn-primary" disabled={busy}>
          <Icon name="plus" /> 新增
        </button>
      </form>
      {error && (
        <p className="form-error mt-2" role="alert">
          {error}
        </p>
      )}
      <div className="mt-3">
        {tags?.map((tag) =>
          editing?.id === tag.id ? (
            <form
              key={tag.id}
              className="flex items-center gap-2 border-b border-line py-2"
              onSubmit={rename}
            >
              <input
                className="input"
                autoFocus
                required
                maxLength={16}
                aria-label="标签名称"
                value={editing.name}
                onChange={(event) => setEditing({ ...editing, name: event.target.value })}
              />
              <button type="submit" className="btn btn-sm" disabled={busy}>
                保存
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setEditing(null)}>
                取消
              </button>
            </form>
          ) : (
            <div
              key={tag.id}
              className="flex items-center justify-between gap-2 border-b border-line py-2"
              data-tag={tag.name}
            >
              <span className="min-w-0">
                {tag.name}
                <small className="hint ml-2">{tag.fileCount} 个文件</small>
              </span>
              <span className="flex shrink-0 gap-1 text-[13px]">
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => setEditing({ id: tag.id, previous: tag.name, name: tag.name })}
                >
                  编辑
                </button>
                <button type="button" className="btn-link text-danger" onClick={() => remove(tag)}>
                  删除
                </button>
              </span>
            </div>
          )
        )}
        {tags?.length === 0 && <p className="hint">暂无标签</p>}
      </div>
    </Modal>
  )
}
