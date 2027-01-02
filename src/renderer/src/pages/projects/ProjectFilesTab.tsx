import { fileScope } from './workspace'
import { usePanel, SidePanel } from '../../components/SidePanel'
import FileInfoModal from '../../components/FileInfoModal'
import FilePreviewModal from './FilePreviewModal'
import { PageBar } from '../../components/PagedItems'
import { Icon, EmptyState } from '../../components/Ui'
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,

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
  const { dataVersion, notifyDataChanged, toast, openProjectRecord, confirm } = useAppActions()
  const position = positionOf(projectId)
  const saved = position.files
  const treeRef = useRef<HTMLElement>(null)
  const tableRef = useRef<HTMLDivElement>(null)
  const [collapsed, setCollapsed] = useState(() => new Set(saved?.collapsed))
  const [tree, setTree] = useState<ProjectFileTree | null>(null)
  const [loadError, setLoadError] = useState('')

  const [folderId, setFolderId] = useState<number | null>(saved?.folderId ?? null)
  const [page, setPage] = useState(saved?.page ?? 0)
  const focus = useRef(saved?.focusId)
  const [query, setQuery] = useState(saved?.query ?? '')
  const [recent, setRecent] = useState(saved?.recent ?? false)
  const [menu, setMenu] = useState<{ id: number; x: number; y: number } | null>(null)
  const [onlyFavorites, setOnlyFavorites] = useState(saved?.onlyFavorites ?? false)
  const [tag, setTag] = useState(saved?.tag ?? '')
  const [preview, setPreview] = useState<ProjectFileItem | null>(null)
  const [checked, setChecked] = useState<Set<number>>(() => new Set(saved?.checked))
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [overFolder, setOverFolder] = useState<number | null>(null)
  const [dropping, setDropping] = useState(false)
  const [rescanning, setRescanning] = useState(false)
  const panel = usePanel('fileTree')
  const [detail, setDetail] = useState<{ id: number; linking: boolean } | null>(null)
  const [recursive, setRecursive] = useState(saved?.recursive ?? false)
  const [all, setAll] = useState(saved?.all ?? false)
  type Place = { folderId: number | null; recent: boolean; all: boolean; onlyFavorites: boolean }
  const history = useRef<{ back: Place[]; forward: Place[] }>({ back: [], forward: [] })
  const place = { folderId, recent, all, onlyFavorites }
  const treeTop = useRef(saved?.treeTop ?? 0)
  useLayoutEffect(() => {
    if (treeRef.current) treeRef.current.scrollTop = treeTop.current
  }, [detail, panel.open, tree])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || (e.target as Element)?.closest?.('.app-sidebar') || document.querySelector('[aria-modal=true],[role=menu]') ||
        (e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable=true]')) return
      if (e.key === 'Escape' && detail) setDetail(null)
      else if (e.key === 'Escape' && !panel.wide && panel.open) panel.show(false)
      else if (e.key === 'F5' && !rescanning) rescan()
      else if (e.key === 'Backspace' && (current || all || recent)) selectFolder(current?.node.parentId ?? null)
      else if (e.altKey && e.key === 'ArrowLeft') travel('back')
      else if (e.altKey && e.key === 'ArrowRight') travel('forward')
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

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
    if (detail && !tree.files.some(item => item.id === detail.id)) setDetail(null)
    if (folderId !== null && !flattenFolders(tree.folders).some(folder => folder.id === folderId)) {
      setFolderId(null)
      setQuery('')
      setOnlyFavorites(false)
      setTag('')
      setChecked(new Set())
      return
    }
    position.files = {
      page, folderId, query, recent, all, recursive, onlyFavorites, tag, collapsed: [...collapsed],
      checked: [...checked], treeTop: treeTop.current, tableLeft: tableRef.current?.scrollLeft ?? 0
    }
  }, [tree, position, page, folderId, query, recent, all, recursive, onlyFavorites, tag, collapsed, checked])


  const folders = flattenFolders(tree?.folders ?? [])
  const folderById = new Map(folders.map((folder) => [folder.id, folder]))
  // 选中的目录可能已在磁盘上被删除
  const current = folderId === null ? null : (folderById.get(folderId) ?? null)

  const crumbs: FolderNode[] = []
  for (let node = current?.node; node; node = node.parentId ? folderById.get(node.parentId)?.node : undefined)
    crumbs.unshift(node)
  const flat = all || recent
  const tagNames = [...new Set((tree?.files ?? []).flatMap((file) => file.tags))].sort((a, b) =>
    a.localeCompare(b, 'zh-CN')
  )
  const activeTag = tagNames.includes(tag) ? tag : ''
  const keyword = query.trim().toLowerCase()
  const scope = current && recursive && keyword ? subtreeIds(current.node) : null
  const children = flat || activeTag || onlyFavorites ? [] : (current?.node.children ?? tree?.folders ?? [])
    .filter(folder => folder.name.toLowerCase().includes(keyword))
  const files = tree?.files ?? []
  const inScope = fileScope(folderId, flat, scope, (recursive && !!keyword) || !!activeTag || onlyFavorites)
  const visible = (recent ? recentFiles(files) : files).filter(
    (file) =>
      inScope(file.folderId) &&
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
      if (index >= 0) {
        setPage(Math.floor(index / PAGE_SIZE))
        requestAnimationFrame(() => tableRef.current?.querySelector<HTMLElement>('[data-file="' + id + '"]')?.focus())
      }
    } else if (page !== currentPage) setPage(currentPage)
  }, [tree, currentPage, page, folderId, all, recent, query])
  if (loadError) return <p className="form-error">{loadError}</p>
  if (!tree) return <p className="hint">正在加载…</p>
  const pager = <PageBar count={visible.length} size={PAGE_SIZE} page={currentPage}
    change={next => {
      setPage(next)
      tableRef.current?.scrollTo(0, 0)
    }} />
  // 保留跨页勾选；仅操作当前筛选范围内的已选行。
  const selected = visible.filter((file) => checked.has(file.id))
  const selectedIds = selected.map((file) => file.id)

  function travel(direction: 'back' | 'forward') {
    let next = history.current[direction].pop()
    while (next?.folderId && !folderById.has(next.folderId)) next = history.current[direction].pop()
    if (!next) return
    history.current[direction === 'back' ? 'forward' : 'back'].push(place)
    selectFolder(next.folderId, next, false)
  }

  function selectFolder(id: number | null, view: Partial<Place> = {}, remember = true): void {
    if (remember) {
      history.current.back.push(place)
      if (history.current.back.length > 100) history.current.back.shift()
      history.current.forward = []
    }
    setDetail(null)
    if (!panel.wide) panel.show(false)
    setPage(0)
    setRecent(!!view.recent)
    setAll(!!view.all)
    setOnlyFavorites(!!view.onlyFavorites)
    setTag('')
    setFolderId(id)
    setQuery('')
    setChecked(new Set())
    tableRef.current?.scrollTo(0, 0)
    setCollapsed(prev => {
      const next = new Set(prev)
      for (let parent = id && folderById.get(id)?.node.parentId; parent; parent = folderById.get(parent)?.node.parentId)
        next.delete(parent)
      return next
    })
  }

  function clearFilters(): void {
    setPage(0)
    setRecursive(false)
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
    if (!checked.has(file.id)) setChecked(new Set([file.id]))
    setDetail({ id: file.id, linking })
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
        event.stopPropagation()
        event.dataTransfer.dropEffect = isFileDrag(event.dataTransfer) ? 'copy' : 'move'
        setOverFolder(targetId)
      },
      onDragLeave(): void {
        setOverFolder((previous) => (previous === targetId ? null : previous))
      },
      onDrop(event: DragEvent): void {
        if (!accepts(event)) return
        event.preventDefault()
        event.stopPropagation()
        setDropping(false)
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
        className={`rounded-md px-1 py-1 text-left hover:bg-accent-soft ${
          active ? 'bg-accent-soft text-link' : ''
        } ${overFolder === folder.id ? 'dropping' : ''}`}
        aria-current={active ? 'true' : undefined}
        data-folder={folder.id}
        title={folderPath(folder.id)} onClick={() => selectFolder(folder.id)}
        onKeyDown={event => {
          if (event.key !== 'F2') return
          event.preventDefault()
          setDialog({ type: 'rename-folder', folder })
        }}
        {...folderDropHandlers(folder.id)}
      >
        <Icon name="projects" /> {folder.name}
      </button>
    )
  }

  function folderList(nodes: FolderNode[]) {
    return nodes.map(node => <div key={node.id}>
      <div className="folder-row">
        {node.children.length ? <button aria-label={'展开或收起 ' + node.name} aria-expanded={!collapsed.has(node.id)}
          onClick={() => setCollapsed(old => {
            const next = new Set(old)
            if (!next.delete(node.id)) next.add(node.id)
            return next
          })}><Icon name={collapsed.has(node.id) ? 'right' : 'down'} /></button> : <span />}
        {folderButton(node)}
      </div>
      {!collapsed.has(node.id) && !!node.children.length && <div className="ml-4">{folderList(node.children)}</div>}
    </div>)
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
          if ((event.target as Element).closest('button:not([data-preview-name]),input,a')) return
          event.currentTarget.focus()
          if (event.ctrlKey) toggleChecked(file.id, !checked.has(file.id))
          else setChecked(new Set([file.id]))
        }}
        onKeyDown={event => {
          if (event.target === event.currentTarget && ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
            event.preventDefault()
            const index = rows.indexOf(file)
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 :
              index + (event.key === 'ArrowUp' ? -1 : 1)
            const item = rows[next]
            if (item) {
              tableRef.current?.querySelector<HTMLElement>('[data-file="' + item.id + '"]')?.focus()
              if (!event.ctrlKey) setChecked(new Set([item.id]))
            }
            return
          }
          if (event.key === 'F2' && !file.missing) {
            event.preventDefault()
            setDialog({ type: 'rename-file', file })
            return
          }
          if (event.altKey && event.key === 'Enter') {
            event.preventDefault()
            showInfo(file)
            return
          }
          if (event.key === 'Enter' && (event.target === event.currentTarget ||
            (event.target as Element).closest('[data-preview-name]')) && !file.missing) {
            event.preventDefault()
            open(file)
          }
          if (event.key !== ' ' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
          if (event.target !== event.currentTarget && !(event.target as Element).closest('[data-preview-name]')) return
          event.preventDefault()

          if (!event.repeat) setPreview(file)
        }}
        onContextMenu={event => {
          event.preventDefault()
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
              data-preview-name="" title={file.name + " · 空格预览，Alt+Enter 详情"}
              onDoubleClick={() => {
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
            <button className="btn-link truncate text-xs max-w-52" title={folderPath(file.folderId)}
              onClick={() => { focus.current = file.id; selectFolder(file.folderId) }}>{folderPath(file.folderId)}</button>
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
      ['文件详情', () => showInfo(file)],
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
          {selected.length > 0 && <div className="flex items-center gap-2" data-action="bulk-bar">
            <small className="hint">已选 {selected.length} 项</small>
            {visible.length > PAGE_SIZE && <>
              <button className="btn-link text-sm" onClick={() => setChecked(new Set(visible.map(file => file.id)))}>
                全选筛选结果（{visible.length}）
              </button>
              <button className="btn-link text-sm" onClick={() => setChecked(new Set())}>取消全选</button>
            </>}
            <MoreActions text="批量操作" label="批量操作" items={bulkActions.map(action => [action.label, action.run])} />
          </div>}

        <button className="btn ml-auto" aria-expanded={panel.open && !detail}
          onClick={() => { panel.show(!!detail || !panel.open); setDetail(null) }}>目录</button>
      </div>

      <div className="workspace-split" ref={panel.root}>
        {detail ? <SidePanel panel={panel} title="文件详情" close={() => setDetail(null)}>
          <FileInfoModal inline key={detail.id + String(detail.linking)} projectId={projectId} fileId={detail.id}
            linking={detail.linking} onClose={() => setDetail(null)} />
        </SidePanel> : panel.open && <SidePanel panel={panel} title="项目目录">
        <nav
          aria-label="项目目录"
          ref={treeRef}
          onScroll={event => {
            treeTop.current = event.currentTarget.scrollTop
            if (position.files) position.files.treeTop = event.currentTarget.scrollTop
          }}
        >
          <div className="grid gap-1 border-b border-line pb-2 mb-1 text-left">
            <button className="btn-link text-left" onClick={() => selectFolder(null, { recent: true })}>最近文件</button>
            <button className="btn-link text-left" onClick={() => selectFolder(null, { all: true, onlyFavorites: true })}>我的收藏</button>
            <button className="btn-link text-left" onClick={() => selectFolder(null, { all: true })}>全部文件</button>
            <button className="btn-link text-left" onClick={() => selectFolder(null)}>根目录</button>
          </div>
          {folderList(tree.folders)}
        </nav></SidePanel>}

        <div
          className={`workspace-content order-first flex flex-col ${dropping ? 'dropping' : ''}`}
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
            <nav className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto whitespace-nowrap" aria-label="目录路径">
              <button title="后退" disabled={!history.current.back.length} onClick={() => travel('back')}><Icon name="left" /></button>
              <button title="前进" disabled={!history.current.forward.length} onClick={() => travel('forward')}><Icon name="right" /></button>
              <button title="上级目录" disabled={!current && !flat} onClick={() => selectFolder(current?.node.parentId ?? null)}><Icon name="up" /></button>
              <button className="btn-link" onClick={() => selectFolder(null)}>根目录</button>
              {flat && <span>/ {recent ? '最近文件' : onlyFavorites ? '我的收藏' : '全部文件'}</span>}
              {crumbs.map(node => <button key={node.id} className="btn-link max-w-40 shrink-0 truncate" title={node.name}
                onClick={() => selectFolder(node.id)}>/ {node.name}</button>)}
            </nav>
            <input
              type="search"
              className="input !w-[220px]"
              placeholder={recursive && !flat ? "搜索当前目录与子目录" : "搜索当前范围"}
              aria-label="搜索文件"
              value={query}
              onChange={event => { setPage(0); setQuery(event.target.value) }}
            />
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px]">
            {!flat && <label><input type="checkbox" checked={recursive} onChange={e => { setPage(0); setRecursive(e.target.checked) }} /> 搜索含子目录</label>}
            {current && <MoreActions text="目录操作" label="目录操作" items={[
              ['重命名目录', () => setDialog({ type: 'rename-folder', folder: current.node })],
              ['删除目录', () => deleteFolder(current)]
            ]} />}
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

          <div className="file-grid" ref={tableRef} data-project-scroll onScroll={e => {
            if (position.files) position.files.tableLeft = e.currentTarget.scrollLeft
          }}>
          {currentPage === 0 && children.map(node => <button key={node.id} title={node.name}
            onKeyDown={event => {
              if (event.key !== 'F2') return
              event.preventDefault()
              setDialog({ type: 'rename-folder', folder: node })
            }}
            className="block w-full truncate border-b border-line py-2 text-left hover:bg-accent-soft"
            {...folderDropHandlers(node.id)} onDoubleClick={() => selectFolder(node.id)}
            onClick={event => { if (!event.detail) selectFolder(node.id) }}>
            <Icon name="projects" /> {node.name}</button>)}
          {!children.length && visible.length === 0 ? (
            keyword || activeTag || onlyFavorites
              ? <EmptyState icon="search" title="没有匹配的文件">
                  <button className="btn-link" onClick={clearFilters}>清空筛选</button>
                </EmptyState>
              : <EmptyState icon="projects" title={recent ? '暂无最近文件' : '此处暂无文件'}>
                  拖入电脑上的文件，或<button className="btn-link" onClick={startImport}>导入文件</button>
                </EmptyState>
          ) : visible.length > 0 && (
            <div>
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
          </div>
          <small className="hint" title="方向键切换文件 · 空格预览 · Alt+Enter 详情 · F2 重命名 · F5 刷新">{children.length} 个目录 · {visible.length} 个文件 · 已选 {selected.length} 项
            （{(selected.reduce((sum, file) => sum + file.size, 0) / 1024).toFixed(1)} KiB） · 空格预览</small>
          {pager}
        </div>
      </div>

      {menu && target && <ActionMenu key={target.id} label="文件操作" x={menu.x} y={menu.y}
        close={() => setMenu(null)} items={actions(target)} />}
      {preview && <FilePreviewModal file={preview} close={() => setPreview(null)} open={() => open(preview)} />}
      {renderDialog()}
    </>
  )
}
