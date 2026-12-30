import FilePreviewModal from './FilePreviewModal'
import { PageBar } from '../../components/PagedItems'
import { Icon, EmptyState } from '../../components/Ui'
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent
} from 'react'
import type { FolderNode, ProjectFileItem, ProjectFileTree } from '@shared/api'
import { ActionMenu, MoreActions } from '../../components/ActionMenu'
import { recentFiles } from './recentFiles'
import { errorMessage, useAppActions } from '../../navigation'
import { positionOf, useProjectScroll } from './projectBrowsing'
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
const PAGE_SIZE = 100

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
  const { dataVersion, notifyDataChanged, toast, openFileInfo, openProjectRecord, confirm } = useAppActions()
  const position = positionOf(projectId)
  const saved = position.files
  const treeRef = useRef<HTMLElement>(null)
  const tableRef = useRef<HTMLDivElement>(null)
  const [collapsed, setCollapsed] = useState(() => new Set(saved?.collapsed))
  const [tree, setTree] = useState<ProjectFileTree | null>(null)
  const [loadError, setLoadError] = useState('')
  /** null 表示「全部文件」 */
  const [folderId, setFolderId] = useState<number | null>(saved?.folderId ?? null)
  const [page, setPage] = useState(saved?.page ?? 0)
  const focus = useRef(saved?.focusId)
  const [query, setQuery] = useState(saved?.query ?? '')
  const [recent, setRecent] = useState(saved?.recent ?? false)
  const [menu, setMenu] = useState<{ id: number; x: number; y: number } | null>(null)
  const [onlyFavorites, setOnlyFavorites] = useState(saved?.onlyFavorites ?? false)
  const [tag, setTag] = useState(saved?.tag ?? '')
  const [preview, setPreview] = useState<ProjectFileItem | null>(null)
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

  const ready = !!tree && !loadError
  useProjectScroll(projectId, 'files', ready)
  useLayoutEffect(() => {
    if (!ready) return
    const nav = treeRef.current
    const table = tableRef.current
    if (nav) nav.scrollTop = position.files?.treeTop ?? 0
    if (table) table.scrollLeft = position.files?.tableLeft ?? 0
  }, [ready, position])

  useLayoutEffect(() => {
    if (!tree) return
    if (folderId !== null && !flattenFolders(tree.folders).some(folder => folder.id === folderId)) {
      setFolderId(null)
      setQuery('')
      setOnlyFavorites(false)
      setTag('')
      setChecked(new Set())
      return
    }
    position.files = {
      page, folderId, query, recent, onlyFavorites, tag, collapsed: [...collapsed],
      treeTop: treeRef.current?.scrollTop ?? 0, tableLeft: tableRef.current?.scrollLeft ?? 0
    }
  }, [tree, position, page, folderId, query, recent, onlyFavorites, tag, collapsed])


  const folders = flattenFolders(tree?.folders ?? [])
  const folderById = new Map(folders.map((folder) => [folder.id, folder]))
  // 选中的目录可能已在磁盘上被删除
  const current = folderId === null ? null : (folderById.get(folderId) ?? null)

  const scope = current ? subtreeIds(current.node) : null
  const tagNames = [...new Set((tree?.files ?? []).flatMap((file) => file.tags))].sort((a, b) =>
    a.localeCompare(b, 'zh-CN')
  )
  const activeTag = tagNames.includes(tag) ? tag : ''
  const keyword = query.trim().toLowerCase()
  const files = tree?.files ?? []
  const visible = (recent ? recentFiles(files) : files).filter(
    (file) =>
      (!scope || scope.has(file.folderId)) &&
      (!onlyFavorites || file.favorite) &&
      (!activeTag || file.tags.includes(activeTag)) &&
      file.name.toLowerCase().includes(keyword)
  )
  const currentPage = Math.max(0, Math.min(page, Math.ceil(visible.length / PAGE_SIZE) - 1))
  const rows = visible.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE)
  useLayoutEffect(() => {
    if (!tree) return
    const id = focus.current
    if (id !== undefined) {
      focus.current = undefined
      const index = visible.findIndex(file => file.id === id)
      if (index >= 0) setPage(Math.floor(index / PAGE_SIZE))
    } else if (page !== currentPage) setPage(currentPage)
  }, [tree, currentPage, page])
  if (loadError) return <p className="form-error">{loadError}</p>
  if (!tree) return <p className="hint">正在加载…</p>
  const pager = <PageBar count={visible.length} size={PAGE_SIZE} page={currentPage}
    change={next => {
      setPage(next)
      tableRef.current?.scrollIntoView({ block: 'start' })
    }} />
  // 保留跨页勾选；仅操作当前筛选范围内的已选行。
  const selected = visible.filter((file) => checked.has(file.id))
  const selectedIds = selected.map((file) => file.id)

  function selectFolder(id: number | null): void {
    setPage(0)
    setRecent(false)
    setFolderId(id)
    setQuery('')
    setChecked(new Set())
  }

  function clearFilters(): void {
    setPage(0)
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
    void guard(async () => {
      await window.api.files.open(file.id)
      notifyDataChanged()
    })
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
        <details key={node.id} open={!collapsed.has(node.id)}
          onToggle={event => {
            if (event.target !== event.currentTarget) return
            const open = event.currentTarget.open
            setCollapsed(current => {
              if (current.has(node.id) !== open) return current
              const next = new Set(current)
              if (open) next.delete(node.id)
              else next.add(node.id)
              return next
            })
          }}>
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
        tabIndex={0}
        aria-keyshortcuts="Space"
        className="focus:bg-accent-soft"
        onClick={event => {
          if (!(event.target as Element).closest('button,input,a')) event.currentTarget.focus()
        }}
        onKeyDown={event => {
          if (event.key !== ' ' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
          if (event.target !== event.currentTarget && !(event.target as Element).closest('[data-preview-name]')) return
          event.preventDefault()
          window.clearTimeout(clickTimer.current)
          if (!event.repeat) setPreview(file)
        }}
        onContextMenu={event => {
          event.preventDefault()
          window.clearTimeout(clickTimer.current)
          setMenu({ id: file.id, x: event.clientX, y: event.clientY })
        }}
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
              <Icon name="star" filled={file.favorite} />
            </button>
            <button
              type="button"
              className="btn-link min-w-0 text-left break-all"
              data-preview-name="" title="空格预览，单击查看详情，双击用默认程序打开"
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
            onClick={() => showInfo(file)}
          >
            {file.recordCount} 条关联
          </button>
        </td>
        <td className="align-top">
          <div className="flex flex-wrap gap-x-1 text-[13px]">
            <button type="button" className="btn-link" disabled={file.missing} onClick={() => open(file)}>打开</button>
            <button type="button" className="btn-link" onClick={() => showInfo(file, true)}>关联</button>
            <button type="button" className="btn-link" aria-haspopup="menu" aria-expanded={menu?.id === file.id}
              aria-label={'更多操作 ' + file.name} onClick={event => {
                if (menu?.id === file.id) return setMenu(null)
                const box = event.currentTarget.getBoundingClientRect()
                setMenu({ id: file.id, x: box.right - 176, y: box.bottom })
              }}><Icon name="more" /> 更多</button>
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

  const target = menu && visible.find(file => file.id === menu.id)
  function actions(file: ProjectFileItem): [string, () => void][] {
    const ids = checked.has(file.id) ? selectedIds : [file.id]
    const items: [string, () => void][] = [
      ['预览（空格）', () => setPreview(file)],
      ['写日报' + (ids.length > 1 ? '（' + ids.length + ' 项）' : ''), () => openProjectRecord(projectId, ids)],
      ['关联已有记录', () => showInfo(file, true)],
      ['关联记录时间线', () => showInfo(file)]
    ]
    if (!file.missing) items.push(
      ['打开', () => open(file)],
      ['定位', () => void guard(() => window.api.files.reveal(file.id))],
      ['重命名', () => setDialog({ type: 'rename-file', file })],
      ['移动', () => setDialog({ type: 'move', files: [file] })]
    )
    items.push(['标签', () => setDialog({ type: 'tags', files: [file] })],
      ['删除', () => deleteFiles([file])])
    return items
  }

  const bulkActions = [
    { label: '用所选文件写日报', run: () => openProjectRecord(projectId, selectedIds) },
    { label: '批量移动', run: () => setDialog({ type: 'move', files: selected }) },
    { label: '批量重命名', run: () => setDialog({ type: 'batch-rename', files: selected }) },
    { label: '批量删除', run: () => deleteFiles(selected) },
    { label: '批量标签', run: () => setDialog({ type: 'tags', files: selected }) }
  ]

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-primary" onClick={startImport}>
          <Icon name="upload" />导入文件
        </button>
        <button type="button" className="btn" onClick={() => setDialog({ type: 'create-folder' })}>
          <Icon name="plus" /> 新建目录
        </button>
        <MoreActions label="更多文件操作" items={[
          ['文件标签管理', () => setDialog({ type: 'catalog' })],
          ...(rescanning ? [] : [['刷新索引', rescan] as [string, () => void]])
        ]} />
        {rescanning && <small className="hint" role="status">正在刷新索引…</small>}
        <small className="hint">将文件拖到左侧目录移动 · 支持从电脑拖入文件</small>
      </div>

      <section className="file-browser card mt-4 grid grid-cols-1 gap-5 min-[760px]:grid-cols-[clamp(150px,15vw,300px)_minmax(0,1fr)]">
        <nav
          className="max-h-[max(220px,calc(100dvh-260px))] min-w-0 overflow-auto border-line max-[759px]:border-b max-[759px]:pb-3 min-[760px]:border-r min-[760px]:pr-3"
          aria-label="项目目录"
          ref={treeRef}
          onScroll={event => {
            if (position.files) position.files.treeTop = event.currentTarget.scrollTop
          }}
        >
          <button
            type="button"
            className={`mb-1 w-full rounded-md px-2.5 py-1 text-left hover:bg-accent-soft ${
              current || recent ? '' : 'bg-accent-soft text-link'
            }`}
            aria-current={current || recent ? undefined : 'true'}
            onClick={() => selectFolder(null)}
          >
            全部文件
          </button>
          <button type="button" aria-current={recent ? 'true' : undefined}
            className={'mb-2 w-full rounded-md px-2.5 py-1 text-left hover:bg-accent-soft ' +
              (recent ? 'bg-accent-soft text-link' : '')}
            onClick={() => { selectFolder(null); clearFilters(); setRecent(true) }}>
            最近文件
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
            <h3 className="min-w-0 break-all">{recent ? '最近文件' : current?.label ?? '全部文件'}</h3>
            <input
              type="search"
              className="input !w-[220px]"
              placeholder="搜索当前范围"
              aria-label="搜索文件"
              value={query}
              onChange={event => { setPage(0); setQuery(event.target.value) }}
            />
          </div>

          <p className="hint mt-2">点击文件行后按空格预览 · 双击文件名打开</p>
          {recent && <p className="hint mt-2">本项目最近预览、打开、导入、关联或更新的 20 个可用文件</p>}
          {current && (
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setDialog({ type: 'rename-folder', folder: current.node })}
              >
                重命名目录
              </button>
              <button type="button" className="btn btn-sm btn-danger" onClick={() => deleteFolder(current)}>
                删除目录
              </button>
            </div>
          )}

          <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px]">
            <button
              type="button"
              className="btn btn-sm"
              aria-pressed={onlyFavorites}
              onClick={() => { setPage(0); setOnlyFavorites(value => !value) }}
            >
              <Icon name="star" filled={onlyFavorites} /> 仅收藏
            </button>
            <select
              className="input !w-auto !py-1"
              aria-label="按标签筛选"
              value={activeTag}
              onChange={event => { setPage(0); setTag(event.target.value) }}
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

          {selected.length > 0 && <div className="mt-2 flex flex-wrap items-center gap-2" data-action="bulk-bar">
            <small className="hint">已选 {selected.length} 项</small>
            {visible.length > PAGE_SIZE && <>
              <button className="btn-link text-sm" onClick={() => setChecked(new Set(visible.map(file => file.id)))}>
                全选筛选结果（{visible.length}）
              </button>
              <button className="btn-link text-sm" onClick={() => setChecked(new Set())}>取消全选</button>
            </>}
            {bulkActions.map((action) => (
              <button
                key={action.label}
                type="button"
                className={action.label === '批量删除' ? 'btn btn-sm btn-danger' : 'btn btn-sm'}
                onClick={action.run}
              >
                {action.label}
              </button>
            ))}
          </div>}

          {pager}
          {visible.length === 0 ? (
            keyword || activeTag || onlyFavorites
              ? <EmptyState icon="search" title="没有匹配的文件">
                  <button className="btn-link" onClick={clearFilters}>清空筛选</button>
                </EmptyState>
              : <EmptyState icon="projects" title={recent ? '暂无最近文件' : '此处暂无文件'}>
                  拖入电脑上的文件，或<button className="btn-link" onClick={startImport}>导入文件</button>
                </EmptyState>
          ) : (
            <div className="mt-3 overflow-x-auto" ref={tableRef}
              onScroll={event => {
                if (position.files) position.files.tableLeft = event.currentTarget.scrollLeft
              }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label="全选当前页" title="全选当前页"
                        checked={rows.every(file => checked.has(file.id))}
                        ref={element => {
                          if (element) element.indeterminate = rows.some(file => checked.has(file.id)) &&
                            !rows.every(file => checked.has(file.id))
                        }}
                        onChange={event => {
                          const next = new Set(checked)
                          for (const file of rows) {
                            if (event.target.checked) next.add(file.id)
                            else next.delete(file.id)
                          }
                          setChecked(next)
                        }}
                      />
                    </th>
                    <th>文件与位置</th>
                    <th>工作记录</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>{rows.map(fileRow)}</tbody>
              </table>
            </div>
          )}
          {pager}
        </div>
      </section>

      {menu && target && <ActionMenu key={target.id} label="文件操作" x={menu.x} y={menu.y}
        close={() => setMenu(null)} items={actions(target)} />}
      {preview && <FilePreviewModal file={preview} close={() => setPreview(null)} open={() => open(preview)} />}
      {renderDialog()}
    </>
  )
}
