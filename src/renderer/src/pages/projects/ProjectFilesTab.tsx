import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent
} from 'react'
import type { FolderNode, ProjectFileItem, ProjectFileTree } from '@shared/api'
import { errorMessage, useAppActions } from '../../navigation'
import { droppedPaths, isFileDrag } from '../workbench/fileDrop'
import {
  BatchRenameDialog,
  CreateFolderDialog,
  FileTagsDialog,
  RenameDialog,
  TagCatalogModal,
  TargetFolderDialog
} from './ProjectFileDialogs'

/** 应用内文件行拖拽专用类型，与电脑文件拖入互不干扰 */
const DRAG_TYPE = 'application/x-workrecord-file'
/** 单击文件名延迟打开详情，留出双击用默认程序打开的时间 */
const CLICK_DELAY_MS = 300

type Dialog =
  | { type: 'create-folder' }
  | { type: 'rename-folder'; folder: FolderNode }
  | { type: 'rename-file'; file: ProjectFileItem }
  | { type: 'batch-rename'; files: ProjectFileItem[] }
  | { type: 'move'; files: ProjectFileItem[] }
  | { type: 'tags'; files: ProjectFileItem[] }
  | { type: 'import'; paths?: string[] }
  | { type: 'catalog' }

interface FlatFolder {
  node: FolderNode
  id: number
  label: string
}

function flattenFolders(nodes: FolderNode[], prefix = ''): FlatFolder[] {
  return nodes.flatMap((node) => {
    const label = prefix + node.name
    return [{ node, id: node.id, label }, ...flattenFolders(node.children, `${label} / `)]
  })
}

/** 目录自身及全部子目录的 id */
function subtreeIds(node: FolderNode): Set<number> {
  return new Set([node.id, ...flattenFolders(node.children).map((folder) => folder.id)])
}

/** 解析拖拽携带的文件 id，数据无效时返回空集合 */
function parseDraggedIds(data: string): Set<number> {
  try {
    const value: unknown = JSON.parse(data)
    if (Array.isArray(value) && value.every((id): id is number => typeof id === 'number')) {
      return new Set(value)
    }
  } catch {
    // 非 JSON 数据直接忽略
  }
  return new Set()
}

export default function ProjectFilesTab({ projectId }: { projectId: number }) {
  const { dataVersion, notifyDataChanged, toast, openFileInfo, confirm } = useAppActions()
  const [tree, setTree] = useState<ProjectFileTree | null>(null)
  const [loadError, setLoadError] = useState('')
  /** null 表示「全部文件」 */
  const [folderId, setFolderId] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const [onlyFavorites, setOnlyFavorites] = useState(false)
  const [tag, setTag] = useState('')
  const [checked, setChecked] = useState<Set<number>>(new Set())
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [overFolder, setOverFolder] = useState<number | null>(null)
  const [dropping, setDropping] = useState(false)
  const [rescanning, setRescanning] = useState(false)
  const clickTimer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(clickTimer.current), [])

  useEffect(() => {
    let cancelled = false
    window.api.files
      .listTree(projectId)
      .then((next) => {
        if (cancelled) return
        setTree(next)
        setLoadError('')
      })
      .catch((cause) => {
        if (!cancelled) setLoadError(errorMessage(cause))
      })
    return () => {
      cancelled = true
    }
  }, [projectId, dataVersion])

  if (loadError) return <p className="form-error">{loadError}</p>
  if (!tree) return <p className="hint">正在加载…</p>

  const folders = flattenFolders(tree.folders)
  const folderById = new Map(folders.map((folder) => [folder.id, folder]))
  // 选中的目录可能已在磁盘上被删除
  const current = folderId === null ? null : (folderById.get(folderId) ?? null)

  const scope = current ? subtreeIds(current.node) : null
  const tagNames = [...new Set(tree.files.flatMap((file) => file.tags))].sort((a, b) =>
    a.localeCompare(b, 'zh-CN')
  )
  const activeTag = tagNames.includes(tag) ? tag : ''
  const keyword = query.trim().toLowerCase()
  const visible = tree.files.filter(
    (file) =>
      (!scope || scope.has(file.folderId)) &&
      (!onlyFavorites || file.favorite) &&
      (!activeTag || file.tags.includes(activeTag)) &&
      file.name.toLowerCase().includes(keyword)
  )
  // 批量操作只作用于当前可见的已选行
  const selected = visible.filter((file) => checked.has(file.id))
  const selectedIds = selected.map((file) => file.id)

  function selectFolder(id: number | null): void {
    setFolderId(id)
    setQuery('')
    setChecked(new Set())
  }

  function clearFilters(): void {
    setOnlyFavorites(false)
    setTag('')
    setQuery('')
  }

  function toggleChecked(id: number, value: boolean): void {
    setChecked((previous) => {
      const next = new Set(previous)
      if (value) next.add(id)
      else next.delete(id)
      return next
    })
  }

  async function guard(task: () => Promise<unknown>): Promise<void> {
    try {
      await task()
    } catch (cause) {
      toast.error(cause)
    }
  }

  function open(file: ProjectFileItem): void {
    void guard(() => window.api.files.open(file.id))
  }

  function showInfo(file: ProjectFileItem, linking = false): void {
    openFileInfo({ projectId, fileId: file.id, linking })
  }

  function handleNameClick(event: ReactMouseEvent, file: ProjectFileItem): void {
    window.clearTimeout(clickTimer.current)
    // detail 为 0 是键盘触发，为 2 是双击的第二次点击
    if (event.detail === 0) showInfo(file)
    else if (event.detail === 1) {
      clickTimer.current = window.setTimeout(() => showInfo(file), CLICK_DELAY_MS)
    }
  }

  function toggleFavorite(file: ProjectFileItem): void {
    void guard(async () => {
      await window.api.files.toggleFavorite(file.id)
      notifyDataChanged()
    })
  }

  async function move(files: ProjectFileItem[], targetId: number): Promise<void> {
    const moving = files.filter((file) => file.folderId !== targetId)
    if (moving.length === 0) return
    await window.api.files.moveFiles(
      moving.map((file) => file.id),
      targetId
    )
    selectFolder(targetId)
    notifyDataChanged()
    toast.show(`已移动 ${moving.length} 个文件`)
  }

  /** paths 省略时弹出系统文件选择框 */
  async function importInto(targetId: number, paths?: string[]): Promise<void> {
    const imported = paths
      ? await window.api.files.importPaths(projectId, targetId, paths)
      : await window.api.files.chooseAndImport(projectId, targetId)
    if (imported.length === 0) return
    selectFolder(targetId)
    notifyDataChanged()
    toast.show(`已导入 ${imported.length} 个文件`)
  }

  function startImport(): void {
    if (current) void guard(() => importInto(current.id))
    else setDialog({ type: 'import' })
  }

  function dropFromSystem(paths: string[], targetId: number | null): void {
    if (paths.length === 0) return
    if (targetId === null) setDialog({ type: 'import', paths })
    else void guard(() => importInto(targetId, paths))
  }

  function rescan(): void {
    setRescanning(true)
    void guard(async () => {
      await window.api.files.rescan(projectId)
      notifyDataChanged()
      toast.show('索引已刷新')
    }).finally(() => setRescanning(false))
  }

  function deleteFiles(files: ProjectFileItem[]): void {
    const target = files.length === 1 ? `「${files[0].name}」` : ` ${files.length} 个文件`
    confirm({
      title: '删除文件',
      message: `删除${target}？文件移入回收站，相关工作记录保留，文件关联同步解除。`,
      confirmLabel: '确认删除',
      danger: true,
      onConfirm: async () => {
        try {
          await window.api.files.deleteFiles(files.map((file) => file.id))
          setChecked((previous) => {
            const next = new Set(previous)
            for (const file of files) next.delete(file.id)
            return next
          })
          toast.show('文件已删除')
        } finally {
          // 逐个删除，中途失败时也要刷新
          notifyDataChanged()
        }
      }
    })
  }

  function deleteFolder(folder: FlatFolder): void {
    const ids = subtreeIds(folder.node)
    const fileCount = tree!.files.filter((file) => ids.has(file.folderId)).length
    confirm({
      title: '删除目录',
      message: `删除「${folder.label}」及其下属内容，共 ${ids.size - 1} 个子目录、${fileCount} 个文件？内容移入回收站，相关工作记录保留，文件关联同步解除。`,
      confirmLabel: '确认删除',
      danger: true,
      onConfirm: async () => {
        await window.api.files.deleteFolder(folder.id)
        selectFolder(folder.node.parentId)
        notifyDataChanged()
        toast.show('目录已删除')
      }
    })
  }

  function handleRowDragStart(event: DragEvent, file: ProjectFileItem): void {
    window.clearTimeout(clickTimer.current)
    const ids = checked.has(file.id) ? selectedIds : [file.id]
    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ids))
    event.dataTransfer.effectAllowed = 'move'
  }

  function folderDropHandlers(targetId: number) {
    const accepts = (event: DragEvent): boolean =>
      event.dataTransfer.types.includes(DRAG_TYPE) || isFileDrag(event.dataTransfer)
    return {
      onDragOver(event: DragEvent): void {
        if (!accepts(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = isFileDrag(event.dataTransfer) ? 'copy' : 'move'
        setOverFolder(targetId)
      },
      onDragLeave(): void {
        setOverFolder((previous) => (previous === targetId ? null : previous))
      },
      onDrop(event: DragEvent): void {
        if (!accepts(event)) return
        event.preventDefault()
        setOverFolder(null)
        if (isFileDrag(event.dataTransfer)) {
          dropFromSystem(droppedPaths(event.dataTransfer), targetId)
          return
        }
        const ids = parseDraggedIds(event.dataTransfer.getData(DRAG_TYPE))
        const files = tree!.files.filter((file) => ids.has(file.id))
        void guard(() => move(files, targetId))
      }
    }
  }

  function folderButton(folder: FolderNode) {
    const active = current?.id === folder.id
    return (
      <button
        type="button"
        className={`rounded-md px-2.5 py-1 text-left break-all hover:bg-accent-soft ${
          active ? 'bg-accent-soft text-link' : ''
        } ${overFolder === folder.id ? 'dropping' : ''}`}
        aria-current={active ? 'true' : undefined}
        data-folder={folder.id}
        onClick={(event) => {
          // 按钮位于 <summary> 内，需阻止默认行为，点目录名只选中不折叠
          event.preventDefault()
          selectFolder(folder.id)
        }}
        {...folderDropHandlers(folder.id)}
      >
        {folder.name}
      </button>
    )
  }

  function folderList(nodes: FolderNode[]) {
    return nodes.map((node) =>
      node.children.length > 0 ? (
        <details key={node.id} open>
          <summary className="my-0.5">{folderButton(node)}</summary>
          <div className="ml-1.5 border-l border-line pl-2.5">{folderList(node.children)}</div>
        </details>
      ) : (
        <div key={node.id} className="my-0.5 pl-3.5">
          {folderButton(node)}
        </div>
      )
    )
  }

  function folderPath(id: number): string {
    return folderById.get(id)?.label ?? ''
  }

  function fileRow(file: ProjectFileItem) {
    return (
      <tr
        key={file.id}
        draggable
        data-file={file.id}
        onDragStart={(event) => handleRowDragStart(event, file)}
        onDragEnd={() => setOverFolder(null)}
      >
        <td className="w-8 align-top">
          <input
            type="checkbox"
            aria-label={`选择 ${file.name}`}
            checked={checked.has(file.id)}
            onChange={(event) => toggleChecked(file.id, event.target.checked)}
          />
        </td>
        <td className="min-w-[130px] align-top">
          <div className="flex items-start gap-1.5">
            <button
              type="button"
              className={file.favorite ? 'text-warning' : 'text-muted'}
              title={file.favorite ? '取消收藏' : '收藏'}
              aria-label={`${file.favorite ? '取消收藏' : '收藏'} ${file.name}`}
              aria-pressed={file.favorite}
              onClick={() => toggleFavorite(file)}
            >
              {file.favorite ? '★' : '☆'}
            </button>
            <button
              type="button"
              className="btn-link min-w-0 text-left break-all"
              title="单击查看详情，双击用默认程序打开"
              onClick={(event) => handleNameClick(event, file)}
              onDoubleClick={() => {
                window.clearTimeout(clickTimer.current)
                if (!file.missing) open(file)
              }}
            >
              {file.name}
            </button>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1 pl-5">
            {file.missing && <span className="tag !text-danger">文件缺失</span>}
            {file.tags.map((name) => (
              <span key={name} className="tag">
                {name}
              </span>
            ))}
            <small className="hint">{folderPath(file.folderId)}</small>
          </div>
        </td>
        <td className="align-top">
          <button
            type="button"
            className="btn-link whitespace-nowrap"
            onClick={() => showInfo(file, true)}
          >
            {file.recordCount} 条关联
          </button>
        </td>
        <td className="align-top">
          <div className="flex flex-wrap gap-x-1 text-[13px]">
            <button
              type="button"
              className="btn-link"
              disabled={file.missing}
              onClick={() => open(file)}
            >
              打开
            </button>
            <button
              type="button"
              className="btn-link"
              disabled={file.missing}
              onClick={() => void guard(() => window.api.files.reveal(file.id))}
            >
              定位
            </button>
            <button
              type="button"
              className="btn-link"
              onClick={() => setDialog({ type: 'tags', files: [file] })}
            >
              标签
            </button>
            <button
              type="button"
              className="btn-link"
              onClick={() => setDialog({ type: 'rename-file', file })}
            >
              重命名
            </button>
            <button
              type="button"
              className="btn-link"
              onClick={() => setDialog({ type: 'move', files: [file] })}
            >
              移动
            </button>
            <button type="button" className="btn-link" onClick={() => deleteFiles([file])}>
              删除
            </button>
          </div>
        </td>
      </tr>
    )
  }

  function renderDialog() {
    if (!dialog) return null
    const close = (): void => setDialog(null)

    switch (dialog.type) {
      case 'create-folder':
        return (
          <CreateFolderDialog
            folders={folders}
            initialParentId={current?.id ?? null}
            onClose={close}
            onCreate={async (parentId, name) => {
              const created = await window.api.files.createFolder(projectId, parentId, name)
              selectFolder(created.id)
              notifyDataChanged()
              toast.show('目录已创建')
            }}
          />
        )
      case 'rename-folder':
        return (
          <RenameDialog
            title="重命名目录"
            initialName={dialog.folder.name}
            onClose={close}
            onRename={async (name) => {
              await window.api.files.renameFolder(dialog.folder.id, name)
              notifyDataChanged()
              toast.show('目录已重命名')
            }}
          />
        )
      case 'rename-file':
        return (
          <RenameDialog
            title="重命名文件"
            initialName={dialog.file.name}
            onClose={close}
            onRename={async (name) => {
              await window.api.files.renameFile(dialog.file.id, name)
              setQuery('')
              notifyDataChanged()
              toast.show('文件已重命名')
            }}
          />
        )
      case 'batch-rename':
        return (
          <BatchRenameDialog
            files={dialog.files}
            onClose={close}
            onRename={async (prefix) => {
              await window.api.files.batchRename(
                dialog.files.map((file) => file.id),
                prefix
              )
              setQuery('')
              notifyDataChanged()
              toast.show(`已重命名 ${dialog.files.length} 个文件`)
            }}
          />
        )
      case 'move':
        return (
          <TargetFolderDialog
            title={`移动 ${dialog.files.length} 个文件`}
            confirmLabel="移动"
            folders={folders}
            initialFolderId={current?.id ?? dialog.files[0]?.folderId ?? null}
            onClose={close}
            onConfirm={(targetId) => move(dialog.files, targetId)}
          />
        )
      case 'tags':
        return (
          <FileTagsDialog
            files={dialog.files}
            onClose={close}
            onSave={async (tags, mode) => {
              await window.api.files.setTags(
                dialog.files.map((file) => file.id),
                tags,
                mode
              )
              setTag('')
              notifyDataChanged()
              toast.show('标签已更新')
            }}
          />
        )
      case 'import':
        return (
          <TargetFolderDialog
            title={dialog.paths ? `导入 ${dialog.paths.length} 个文件` : '导入文件'}
            confirmLabel={dialog.paths ? '导入' : '选择文件'}
            folders={folders}
            initialFolderId={null}
            onClose={close}
            onConfirm={(targetId) => importInto(targetId, dialog.paths)}
          />
        )
      case 'catalog':
        return (
          <TagCatalogModal
            onClose={close}
            onRenamed={(previous, next) =>
              setTag((value) => (value === previous ? next : value))
            }
          />
        )
    }
  }

  const bulkActions = [
    { label: '批量移动', run: () => setDialog({ type: 'move', files: selected }) },
    { label: '批量重命名', run: () => setDialog({ type: 'batch-rename', files: selected }) },
    { label: '批量删除', run: () => deleteFiles(selected) },
    { label: '批量标签', run: () => setDialog({ type: 'tags', files: selected }) }
  ]

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-primary" onClick={startImport}>
          导入文件
        </button>
        <button type="button" className="btn" onClick={() => setDialog({ type: 'create-folder' })}>
          ＋ 新建目录
        </button>
        <button type="button" className="btn" onClick={() => setDialog({ type: 'catalog' })}>
          标签管理
        </button>
        <button type="button" className="btn" disabled={rescanning} onClick={rescan}>
          刷新索引
        </button>
        <small className="hint">将文件拖到左侧目录移动 · 支持从电脑拖入文件</small>
      </div>

      <section className="file-browser card mt-4 grid grid-cols-1 gap-5 min-[760px]:grid-cols-[clamp(150px,15vw,300px)_minmax(0,1fr)]">
        <nav
          className="max-h-[max(220px,calc(100dvh-260px))] min-w-0 overflow-auto border-line max-[759px]:border-b max-[759px]:pb-3 min-[760px]:border-r min-[760px]:pr-3"
          aria-label="项目目录"
        >
          <button
            type="button"
            className={`mb-1 w-full rounded-md px-2.5 py-1 text-left hover:bg-accent-soft ${
              current ? '' : 'bg-accent-soft text-link'
            }`}
            aria-current={current ? undefined : 'true'}
            onClick={() => selectFolder(null)}
          >
            全部文件
          </button>
          {folderList(tree.folders)}
        </nav>

        <div
          className={`min-w-0 self-stretch rounded-md ${dropping ? 'dropping' : ''}`}
          data-action="file-panel"
          onDragOver={(event) => {
            if (!isFileDrag(event.dataTransfer)) return
            event.preventDefault()
            event.dataTransfer.dropEffect = 'copy'
            setDropping(true)
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setDropping(false)
            }
          }}
          onDrop={(event) => {
            if (!isFileDrag(event.dataTransfer)) return
            event.preventDefault()
            setDropping(false)
            dropFromSystem(droppedPaths(event.dataTransfer), current?.id ?? null)
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="min-w-0 break-all">{current?.label ?? '全部文件'}</h3>
            <input
              type="search"
              className="input !w-[220px]"
              placeholder="搜索当前范围"
              aria-label="搜索文件"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>

          {current && (
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setDialog({ type: 'rename-folder', folder: current.node })}
              >
                重命名目录
              </button>
              <button type="button" className="btn btn-sm" onClick={() => deleteFolder(current)}>
                删除目录
              </button>
            </div>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px]">
            <button
              type="button"
              className={`btn btn-sm ${onlyFavorites ? 'btn-primary' : ''}`}
              aria-pressed={onlyFavorites}
              onClick={() => setOnlyFavorites((value) => !value)}
            >
              {onlyFavorites ? '★' : '☆'} 仅收藏
            </button>
            <select
              className="input !w-auto !py-1"
              aria-label="按标签筛选"
              value={activeTag}
              onChange={(event) => setTag(event.target.value)}
            >
              <option value="">全部标签</option>
              {tagNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-sm" onClick={clearFilters}>
              清空筛选
            </button>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2" data-action="bulk-bar">
            <small className="hint">已选 {selected.length} 项</small>
            {bulkActions.map((action) => (
              <button
                key={action.label}
                type="button"
                className="btn btn-sm"
                disabled={selected.length === 0}
                onClick={action.run}
              >
                {action.label}
              </button>
            ))}
          </div>

          {visible.length === 0 ? (
            <p className="hint mt-4 py-4">暂无文件</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label="全选"
                        checked={selected.length === visible.length}
                        ref={(element) => {
                          if (!element) return
                          element.indeterminate =
                            selected.length > 0 && selected.length < visible.length
                        }}
                        onChange={(event) =>
                          setChecked(
                            new Set(event.target.checked ? visible.map((file) => file.id) : [])
                          )
                        }
                      />
                    </th>
                    <th>文件与位置</th>
                    <th>工作记录</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>{visible.map(fileRow)}</tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {renderDialog()}
    </>
  )
}
