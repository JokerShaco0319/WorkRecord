import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type {
  ArchiveEntry,
  ProjectDetail as ProjectDetailData,
  ProjectFileInfo,
  ProjectFolderInfo,
  ProjectItemRef
} from '@shared/api'
import type { ProjectStatus } from '@shared/md/project'
import { colorHex, metaKey, type FileColor } from '@shared/fileMeta'
import { FILE_DRAG_TYPE, hasFileDrag, readFileDrag } from '../fileDrag'
import useItemSelection, { itemKey } from '../hooks/useItemSelection'
import ProjectTimeline from './ProjectTimeline'
import type { TimelineEntry } from '@shared/api'
import AssetsPanel from './AssetsPanel'
import { useFileClipboard } from './FileClipboardProvider'
import FileActionBar from './FileActionBar'
import FileFilterBar from './FileFilterBar'
import FileMetaDialog from './FileMetaDialog'
import {
  ArchiveIcon,
  ChevronLeftIcon,
  FileIcon,
  FolderIcon,
  MoreIcon,
  PencilIcon,
  PinFilledIcon,
  PinIcon,
  StarFilledIcon,
  StarIcon,
  TagIcon,
  TrashIcon
} from './icons'
import PopupMenu, { type PopupMenuItem } from './PopupMenu'
import QuickAccess from './QuickAccess'

import type { ProjectVisit } from '../projectSession'

interface Props {
  visit: ProjectVisit
  name: string
  onBack: () => void
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function formatModified(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${month}-${day}`
}

function parentOf(value: string): string {
  return value.includes('/') ? value.slice(0, value.lastIndexOf('/')) : ''
}

function baseName(value: string): string {
  return value.includes('/') ? value.slice(value.lastIndexOf('/') + 1) : value
}

export default function ProjectDetail({ name, onBack, visit }: Props) {
  const [detail, setDetail] = useState<ProjectDetailData | null>(null)
  const [category, setCategory] = useState(visit.category)
  const [mode, setMode] = useState(visit.mode)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [newCategory, setNewCategory] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const [renamingFile, setRenamingFile] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [path, setPath] = useState(visit.path)
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null)
  const [folderRenameValue, setFolderRenameValue] = useState('')
  const [archived, setArchived] = useState<ArchiveEntry[]>([])
  const [archivedLoading, setArchivedLoading] = useState(false)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const [filterText, setFilterText] = useState(visit.filterText)
  const [filterColor, setFilterColor] = useState<FileColor | null>(visit.filterColor)
  const [busy, setBusy] = useState(false)
  const [menu, setMenu] = useState<{ anchor: HTMLElement; items: PopupMenuItem[] } | null>(null)
  const [metaTarget, setMetaTarget] = useState<ProjectFileInfo[] | null>(null)
  const [entries, setEntries] = useState<TimelineEntry[]>([])
  const [source, setSource] = useState(visit.source)
  const scroller = useRef<HTMLDivElement>(null)
  const [timelineReady, setTimelineReady] = useState(false)
  const scrollKey = JSON.stringify([mode, mode === 'files' ? [category, path] : source?.id])
  const ready = mode === 'timeline' ? timelineReady : detail !== null
  useLayoutEffect(() => {
    Object.assign(visit, { mode, category, path, filterText, filterColor, source })
  }, [visit, mode, category, path, filterText, filterColor, source])
  useLayoutEffect(() => {
    if (ready && scroller.current) scroller.current.scrollTop = visit.scroll.get(scrollKey) ?? 0
  }, [visit, ready, scrollKey])
  const references = new Map<string, string>()
  for (const entry of entries) {
    for (const attachment of entry.attachments) {
      if (!attachment.missing && attachment.project === name) {
        references.set(attachment.category + '/' + attachment.path, attachment.id)
      }
    }
  }
  const clipboard = useFileClipboard()

  const load = useCallback(async () => {
    try {
      const next = await window.api.projects.read(name)
      setDetail(next)
      setCategory((prev) => (prev && next.categories.includes(prev) ? prev : next.categories[0] ?? null))
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [name])

  useEffect(() => {
    let live = true
    let generation = 0
    const refresh = async () => {
      const current = ++generation
      try {
        const rows = await window.api.timeline.read(name)
        if (live && current === generation) { setEntries(rows); setTimelineReady(true) }
      } catch (e) { if (live) setError(String(e)) }
    }
    const update = () => { void load(); void refresh() }
    const unsubscribe = window.api.timeline.onChanged(update)
    update()
    return () => { live = false; unsubscribe() }
  }, [load, name])

  const loadArchived = useCallback(async () => {
    setArchivedLoading(true)
    try {
      setArchived(await window.api.files.listArchived(name))
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setArchivedLoading(false)
    }
  }, [name])

  useEffect(() => {
    if (mode === 'archived') void loadArchived()
  }, [mode, loadArchived])

  async function run(action: Promise<ProjectDetailData | null>): Promise<void> {
    try {
      const next = await action
      if (next) setDetail(next)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function changeStatus(status: ProjectStatus): Promise<void> {
    try {
      setDetail(await window.api.projects.setStatus(name, status))
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  function startRename(file: ProjectFileInfo): void {
    setRenamingFile(file.path)
    setRenameValue(file.name)
  }

  async function submitRename(file: ProjectFileInfo): Promise<void> {
    const target = renameValue.trim()
    setRenamingFile(null)
    if (!target || target === file.name) return

    try {
      setDetail(await window.api.files.rename(name, file.category, file.path, target))
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function restoreArchivedItem(entry: ArchiveEntry): Promise<void> {
    try {
      setArchived(await window.api.files.restoreArchived(name, entry.id))
      await load()
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function trashArchivedItem(entry: ArchiveEntry): Promise<void> {
    try {
      setArchived(await window.api.files.trashArchived(name, entry.id))
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function submitCategory(): Promise<void> {
    const value = newCategory.trim()
    if (!value) return
    try {
      const next = await window.api.projects.addCategory(name, value)
      setDetail(next)
      setCategory(value)
      setPath('')
      setNewCategory('')
      setAdding(false)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function submitFolder(): Promise<void> {
    const value = folderName.trim()
    if (!value || !category) return

    try {
      setDetail(await window.api.files.createFolder(name, category, path, value))
      setFolderName('')
      setCreatingFolder(false)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  function startFolderRename(folder: string): void {
    setRenamingFolder(folder)
    setFolderRenameValue(baseName(folder))
  }

  async function submitFolderRename(folder: string): Promise<void> {
    if (!category) return

    const target = folderRenameValue.trim()
    setRenamingFolder(null)
    if (!target || target === baseName(folder)) return

    try {
      setDetail(await window.api.files.renameFolder(name, category, folder, target))

      // 当前所在目录可能就在被重命名的目录里
      if (path === folder || path.startsWith(`${folder}/`)) {
        const parent = parentOf(folder)
        const rest = path.slice(folder.length)
        setPath(parent ? `${parent}/${target}${rest}` : `${target}${rest}`)
      }
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function handleDrop(event: React.DragEvent): Promise<void> {
    event.preventDefault()
    setDragOver(false)
    if (mode !== 'files' || !category) return
    if (hasFileDrag(event.dataTransfer)) return

    const sourcePaths: string[] = []
    for (const file of Array.from(event.dataTransfer.files)) {
      try {
        const filePath = window.api.files.pathOf(file)
        if (filePath) sourcePaths.push(filePath)
      } catch {
        // 非本地文件忽略
      }
    }
    if (sourcePaths.length === 0) return

    await run(window.api.files.importPaths(name, category, path, sourcePaths))
  }

  const categories = detail?.categories ?? []
  const categoryFiles = detail?.files.filter((file) => file.category === category) ?? []
  const categoryFolders =
    detail?.folders.filter((folder) => folder.category === category).map((folder) => folder.path) ??
    []

  const filterNeedle = filterText.trim().replace(/^#/, '').toLowerCase()
  const visibleFolders = categoryFolders.filter((folder) => parentOf(folder) === path)
  const visibleFiles = categoryFiles
    .filter((file) => parentOf(file.path) === path)
    .filter((file) => {
      if (filterColor && file.color !== filterColor) return false
      if (!filterNeedle) return true
      return (
        file.name.toLowerCase().includes(filterNeedle) ||
        file.tags.some((tag) => tag.toLowerCase().includes(filterNeedle))
      )
    })
  const breadcrumbs = path
    ? path.split('/').map((label, index, all) => ({
        name: label,
        path: all.slice(0, index + 1).join('/')
      }))
    : []

  const visibleItems: ProjectItemRef[] = category
    ? [
        ...visibleFolders.map((folder) => ({
          kind: 'folder' as const,
          category,
          path: folder
        })),
        ...visibleFiles.map((file) => ({
          kind: 'file' as const,
          category: file.category,
          path: file.path
        }))
      ]
    : []

  const selection = useItemSelection(visibleItems)
  const {
    selectedItems,
    isSelected,
    handleClick,
    selectOnly,
    selectAll,
    clear: clearSelection
  } = selection
  const allVisibleSelected =
    visibleItems.length > 0 && selectedItems.length === visibleItems.length

  const fileByKey = new Map(
    (detail?.files ?? []).map((file) => [
      itemKey({ kind: 'file', category: file.category, path: file.path }),
      file
    ])
  )
  const folderByKey = new Map(
    (detail?.folders ?? []).map((folder) => [
      itemKey({ kind: 'folder', category: folder.category, path: folder.path }),
      folder
    ])
  )
  const selectedFiles = selectedItems
    .filter((item) => item.kind === 'file')
    .map((item) => fileByKey.get(itemKey(item)))
    .filter((file): file is ProjectFileInfo => Boolean(file))

  useEffect(() => {
    clearSelection()
    setDropTarget(null)
  }, [category, path, mode, clearSelection])

  useEffect(() => {
    setFilterText('')
    setFilterColor(null)
  }, [category])

  useEffect(() => {
    clearSelection()
  }, [filterText, filterColor, clearSelection])

  async function openFile(file: ProjectFileInfo): Promise<void> {
    try {
      setDetail(await window.api.files.open(name, file.category, file.path))
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  function openQuickFile(file: ProjectFileInfo): void {
    setCategory(file.category)
    setPath(parentOf(file.path))
    void openFile(file)
  }

  function openQuickFolder(folder: ProjectFolderInfo): void {
    setCategory(folder.category)
    setPath(folder.path)
  }

  async function runItems(
    action: (items: ProjectItemRef[]) => Promise<ProjectDetailData>,
    items: ProjectItemRef[] = selectedItems
  ): Promise<void> {
    if (items.length === 0) return
    setBusy(true)
    try {
      setDetail(await action(items))
      clearSelection()
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  function handleArchive(): void {
    void runItems((items) => window.api.files.archiveMany(name, items))
  }

  function handleDelete(): void {
    void runItems((items) => window.api.files.trashMany(name, items))
  }

  function handleMoveToCategory(toCategory: string): void {
    void runItems((items) => window.api.files.moveMany(name, items, toCategory, ''))
  }

  function handleRenameSelected(): void {
    if (selectedItems.length !== 1) return
    const item = selectedItems[0]
    if (item.kind === 'file') {
      const file = fileByKey.get(itemKey(item))
      if (file) startRename(file)
    } else {
      startFolderRename(item.path)
    }
  }

  async function handlePaste(): Promise<void> {
    const state = clipboard.state
    if (!state || !category) return

    setBusy(true)
    try {
      setDetail(
        await window.api.files.transfer(
          state.sourceProject,
          state.items,
          name,
          category,
          path,
          state.mode
        )
      )
      clearSelection()
      if (state.mode === 'cut') clipboard.clear()
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function applyMeta(patch: {
    addTags?: string[]
    removeTags?: string[]
    color?: FileColor | null
  }): Promise<void> {
    if (!metaTarget) return
    setBusy(true)
    try {
      setDetail(
        await window.api.files.updateMeta(
          name,
          metaTarget.map((file) => ({ category: file.category, path: file.path })),
          patch
        )
      )
      setMetaTarget(null)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function toggleFavorite(file: ProjectFileInfo): Promise<void> {
    try {
      setDetail(
        await window.api.files.updateMeta(
          name,
          [{ category: file.category, path: file.path }],
          { favorite: !file.favorite }
        )
      )
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function togglePin(folder: ProjectFolderInfo): Promise<void> {
    try {
      setDetail(
        await window.api.files.togglePinned(name, {
          category: folder.category,
          path: folder.path
        })
      )
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  function openRowMenu(
    event: React.MouseEvent<HTMLButtonElement>,
    item: ProjectItemRef
  ): void {
    event.stopPropagation()
    const file = item.kind === 'file' ? fileByKey.get(itemKey(item)) : undefined
    const folder = item.kind === 'folder' ? folderByKey.get(itemKey(item)) : undefined
    const items: PopupMenuItem[] = []

    items.push({
      label: '打开',
      icon: <FileIcon className="h-3.5 w-3.5" />,
      onSelect: () => {
        if (file) void openFile(file)
        else setPath(item.path)
      }
    })
    items.push({
      label: '在文件夹中显示',
      icon: <FolderIcon className="h-3.5 w-3.5" />,
      onSelect: () => void window.api.files.reveal(name, item.category, item.path)
    })
    items.push({
      label: '重命名',
      icon: <PencilIcon className="h-3.5 w-3.5" />,
      onSelect: () => {
        if (file) startRename(file)
        else startFolderRename(item.path)
      }
    })
    if (file) {
      items.push({
        label: '标签/颜色…',
        icon: <TagIcon className="h-3.5 w-3.5" />,
        onSelect: () => setMetaTarget([file])
      })
    }
    items.push({
      label: folder ? '归档目录' : '归档',
      icon: <ArchiveIcon className="h-3.5 w-3.5" />,
      onSelect: () => void runItems((list) => window.api.files.archiveMany(name, list), [item])
    })
    items.push({
      label: '删除',
      icon: <TrashIcon className="h-3.5 w-3.5" />,
      danger: true,
      onSelect: () => void runItems((list) => window.api.files.trashMany(name, list), [item])
    })

    setMenu({ anchor: event.currentTarget, items })
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (mode !== 'files') return
      const active = document.activeElement as HTMLElement | null
      if (
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.isContentEditable)
      ) {
        return
      }

      const mod = event.ctrlKey || event.metaKey
      if (mod && event.key.toLowerCase() === 'a') {
        if (visibleItems.length === 0) return
        event.preventDefault()
        selectAll()
        return
      }
      if (mod && event.key.toLowerCase() === 'c') {
        if (selectedItems.length === 0) return
        event.preventDefault()
        clipboard.copy(name, selectedItems)
        return
      }
      if (mod && event.key.toLowerCase() === 'x') {
        if (selectedItems.length === 0) return
        event.preventDefault()
        clipboard.cut(name, selectedItems)
        return
      }
      if (mod && event.key.toLowerCase() === 'v') {
        if (!clipboard.state) return
        event.preventDefault()
        void handlePaste()
        return
      }
      if (event.key === 'Escape') {
        clearSelection()
        setMenu(null)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    mode,
    visibleItems.length,
    selectedItems,
    clipboard.state,
    clipboard.copy,
    clipboard.cut,
    name,
    selectAll,
    clearSelection,
    category,
    path
  ])

  function handleDragStart(event: React.DragEvent, item: ProjectItemRef): void {
    const items = isSelected(item) ? selectedItems : [item]
    if (items.length === 0) return
    if (!isSelected(item)) {
      // 拖动未选中的行时只拖动这一项
      selectOnly(item)
    }

    setDragOver(false)
    setDropTarget(null)

    const payload = items.map((current) => ({
      kind: current.kind,
      category: current.category,
      path: current.path
    }))
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(FILE_DRAG_TYPE, JSON.stringify(payload))
    event.dataTransfer.setData(
      'text/plain',
      items.map((current) => current.path).join('\n')
    )

    const ghost = document.createElement('div')
    ghost.textContent = items.length > 1 ? `移动 ${items.length} 项` : item.path.split('/').pop() ?? item.path
    ghost.style.cssText =
      'position:fixed;top:-9999px;left:-9999px;padding:6px 10px;border-radius:8px;background:#2f6b5f;color:#fff;font-size:12px;font-family:var(--font-sans);'
    document.body.appendChild(ghost)
    try {
      event.dataTransfer.setDragImage(ghost, 12, 12)
    } catch {
      // 合成事件或部分平台不支持自定义拖拽图时忽略
    }
    window.setTimeout(() => ghost.remove(), 0)
  }

  function handleDragEnd(): void {
    setDropTarget(null)
    setDragOver(false)
  }

  function canDropItems(items: ProjectItemRef[], toCategory: string, toPath: string): boolean {
    return !items.some(
      (item) =>
        item.kind === 'folder' &&
        item.category === toCategory &&
        (toPath === item.path || toPath.startsWith(`${item.path}/`))
    )
  }

  function beginItemDrop(
    event: React.DragEvent,
    key: string,
    toCategory: string,
    toPath: string
  ): void {
    if (!hasFileDrag(event.dataTransfer)) return
    const items = readFileDrag(event.dataTransfer)
    if (!canDropItems(items, toCategory, toPath)) {
      event.dataTransfer.dropEffect = 'none'
      return
    }
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'move'
    setDropTarget(key)
  }

  function endItemDrop(event: React.DragEvent, key: string): void {
    const next = event.relatedTarget as Node | null
    if (!next || !event.currentTarget.contains(next)) {
      setDropTarget((current) => (current === key ? null : current))
    }
  }

  async function moveDraggedItems(
    event: React.DragEvent,
    toCategory: string,
    toPath: string
  ): Promise<void> {
    event.preventDefault()
    event.stopPropagation()
    setDropTarget(null)
    setDragOver(false)

    const items = readFileDrag(event.dataTransfer)
    if (items.length === 0) return

    await runItems(
      (list) => window.api.files.moveMany(name, list, toCategory, toPath),
      items
    )
  }

  return (
    <div className="flex h-full flex-col">
      <div className="project-cover shrink-0 border-b border-line/60 px-4 pb-3 pt-5 sm:px-6 sm:pt-7 lg:px-10 lg:pt-8">
        <div className="mx-auto w-full max-w-[1120px]">
          <button
            type="button"
            onClick={onBack}
            data-action="project-back"
            className="flex items-center gap-1 text-[11px] text-muted transition-colors hover:text-ink"
          >
            <ChevronLeftIcon className="h-3 w-3" />
            全部项目
          </button>

          <div className="mt-2 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-[27px] font-semibold tracking-tight">
                  {detail?.name ?? name}
                </h1>
                <label className="flex items-center gap-1 text-xs text-muted" title="手动维护，保存在项目的 _project.md 中">项目状态
                <select
                  value={detail?.status ?? 'active'}
                  onChange={(event) => void changeStatus(event.target.value as ProjectStatus)}
                  className="shrink-0 rounded-md border border-line bg-surface px-1.5 py-0.5 text-[11px] text-muted outline-none focus:border-accent/50"
                >
                  <option value="active">进行中</option>
                  <option value="paused">暂停</option>
                  <option value="archived">已归档</option>
                </select></label>
              </div>
              <p className="mt-1 line-clamp-2 text-[12px] text-muted">
                {detail?.description || '暂无描述'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-lg border border-line bg-paper p-0.5">
                {(
                  [
                    ['timeline', '时间轴'],
                    ['files', '文件'],
                    ['assets', '资产架构'],
                    ['archived', '归档']
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    data-action={`project-mode-${key}`}
                    onClick={() => { setSource(null); setMode(key) }}
                    className={`rounded-[6px] px-2.5 py-1 text-[11px] transition-colors ${
                      mode === key
                        ? 'bg-surface font-medium text-ink shadow-[0_1px_2px_rgb(0_0_0_/_0.06)]'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>


              <button
                type="button"
                onClick={() => void window.api.projects.reveal(name)}
                className="h-7 rounded-md border border-line bg-surface px-2.5 text-[11px] text-muted transition-colors hover:text-ink"
              >
                打开文件夹
              </button>
            </div>
          </div>

          {mode === 'files' && (
            <div className="mt-4 flex flex-wrap items-center gap-1">
              {categories.map((item) => (
                <button
                  key={item}
                  type="button"
                  data-action={`category-${item}`}
                  onClick={() => {
                    setCategory(item)
                    setPath('')
                  }}
                  onDragOver={(event) => beginItemDrop(event, `category:${item}`, item, '')}
                  onDragLeave={(event) => endItemDrop(event, `category:${item}`)}
                  onDrop={(event) => void moveDraggedItems(event, item, '')}
                  className={`rounded-md px-2.5 py-1 text-[12px] transition-colors ${
                    dropTarget === `category:${item}`
                      ? 'bg-accent-soft font-medium text-accent ring-1 ring-inset ring-accent/40'
                      : category === item
                        ? 'bg-accent-soft font-medium text-accent'
                        : 'text-muted hover:bg-surface hover:text-ink'
                  }`}
                >
                  {item}
                  <span className="ml-1.5 text-[10px] tabular-nums opacity-60">
                    {detail?.files.filter((file) => file.category === item).length ?? 0}
                  </span>
                </button>
              ))}

              {adding ? (
                <input
                  autoFocus
                  value={newCategory}
                  onChange={(event) => setNewCategory(event.target.value)}
                  onBlur={() => {
                    setAdding(false)
                    setNewCategory('')
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                      event.preventDefault()
                      void submitCategory()
                    }
                    if (event.key === 'Escape') {
                      event.preventDefault()
                      setAdding(false)
                      setNewCategory('')
                    }
                  }}
                  placeholder="分类名称"
                  className="w-24 rounded-md border border-accent/40 bg-surface px-2 py-1 text-[12px] outline-none"
                />
              ) : (
                <button
                  type="button"
                  data-action="project-add-category"
                  onClick={() => setAdding(true)}
                  className="rounded-md px-2 py-1 text-[12px] text-muted/70 transition-colors hover:bg-surface hover:text-ink"
                >
                  + 新建分类
                </button>
              )}
            </div>
          )}

          {error && (
            <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}
        </div>
      </div>

      <div
        onDragOver={(event) => {
          if (mode !== 'files' || hasFileDrag(event.dataTransfer)) return
          event.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={(event) => {
          const next = event.relatedTarget as Node | null
          if (!next || !event.currentTarget.contains(next)) setDragOver(false)
        }}
        onDrop={(event) => void handleDrop(event)}
        className="relative min-h-0 flex-1 px-4 py-4 sm:px-6 lg:px-10 lg:py-5"
      >
        <div className="mx-auto flex h-full w-full max-w-[1120px] gap-4">
          <div ref={scroller} data-action="project-scroll" onScroll={e => { if (ready) visit.scroll.set(scrollKey, e.currentTarget.scrollTop) }} className="min-w-0 flex-1 overflow-y-auto pb-4">
            {mode === 'timeline' ? (
              <ProjectTimeline visit={visit} project={name} entries={entries}
                source={source} clearSource={() => setSource(null)} />
            ) : mode === 'assets' ? (
              <AssetsPanel key={name} project={name} />
            ) : mode === 'archived' ? (
              <div>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <p className="text-[12px] text-muted">
                    {archivedLoading ? '正在读取…' : `共 ${archived.length} 个归档记录`}
                  </p>
                </div>

                {!archivedLoading && archived.length === 0 ? (
                  <div className="mt-16 text-center">
                    <p className="text-sm text-muted">还没有归档记录</p>
                    <p className="mt-1 text-xs text-muted/70">
                      归档文件时会自动带上文档里的相对链接资产
                    </p>
                  </div>
                ) : (
                  <ul className="space-y-1">
                    {archived.map((entry) => (
                      <li
                        key={entry.id}
                        className="rounded-lg px-3 py-2 transition-colors hover:bg-surface"
                      >
                        <div className="flex items-center gap-3">
                          {entry.kind === 'folder' ? (
                            <FolderIcon className="h-4 w-4 shrink-0 text-muted/70" />
                          ) : (
                            <FileIcon className="h-4 w-4 shrink-0 text-muted/70" />
                          )}
                          <div
                            className="min-w-0 flex-1"
                            title={entry.kind === 'file' ? '双击用系统默认程序打开' : ''}
                            onDoubleClick={() => {
                              const file = entry.files[0]
                              if (entry.kind === 'file' && file) {
                                void window.api.files.openArchived(name, entry.id, file.path)
                              }
                            }}
                          >
                            <div className="truncate text-[13px]">{entry.name}</div>
                            <div className="truncate text-[11px] text-muted/60">
                              {entry.root}
                              {entry.kind === 'folder' ? ` · ${entry.files.length} 个文件` : ''}
                              {entry.legacy ? ' · 旧版归档' : ''}
                            </div>
                          </div>
                          <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted/60">
                            {formatModified(entry.archivedAt)}
                          </span>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              data-action="archived-restore"
                              onClick={() => void restoreArchivedItem(entry)}
                              className="h-6 rounded px-1.5 text-[11px] text-accent transition-colors hover:bg-accent-soft"
                            >
                              恢复
                            </button>
                            <button
                              type="button"
                              title="删除到回收站"
                              data-action="archived-delete"
                              onClick={() => void trashArchivedItem(entry)}
                              className="grid h-6 w-6 place-items-center rounded text-muted/70 transition-colors hover:bg-red-50 hover:text-red-600"
                            >
                              <TrashIcon className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {entry.kind === 'file' && entry.files[0] && (
                          <div className="ml-7 mt-0.5 flex items-center gap-3 text-[11px] text-muted/60">
                            <span>{formatSize(entry.files[0].size)}</span>
                            <span>{formatModified(entry.files[0].modified)}</span>
                            {entry.files.length > 1 && (
                              <span>含 {entry.files.length - 1} 个关联文件</span>
                            )}
                          </div>
                        )}

                        {entry.kind === 'folder' && entry.files.length > 0 && (
                          <ul className="ml-7 mt-1 space-y-0.5">
                            {entry.files.map((file) => (
                              <li
                                key={file.path}
                                className="group flex items-center gap-2 rounded px-2 py-1 hover:bg-paper"
                              >
                                <FileIcon className="h-3.5 w-3.5 shrink-0 text-muted/60" />
                                <span
                                  className="min-w-0 flex-1 truncate text-[12px] text-muted"
                                  title="双击用系统默认程序打开"
                                  onDoubleClick={() =>
                                    void window.api.files.openArchived(name, entry.id, file.path)
                                  }
                                >
                                  {file.path}
                                </span>
                                <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted/60">
                                  {formatSize(file.size)}
                                </span>
                                <button
                                  type="button"
                                  title="在文件夹中显示"
                                  data-action="archived-reveal"
                                  onClick={() =>
                                    void window.api.files.revealArchived(
                                      name,
                                      entry.id,
                                      file.path
                                    )
                                  }
                                  className="grid h-6 w-6 shrink-0 place-items-center rounded text-muted/70 transition-colors hover:bg-paper hover:text-ink"
                                >
                                  <FolderIcon className="h-3.5 w-3.5" />
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : (
              <>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1 text-[12px]">
                    <button
                      type="button"
                      data-crumb="root"
                      onClick={() => setPath('')}
                      onDragOver={(event) => {
                        if (category) beginItemDrop(event, 'crumb:root', category, '')
                      }}
                      onDragLeave={(event) => endItemDrop(event, 'crumb:root')}
                      onDrop={(event) => {
                        if (category) void moveDraggedItems(event, category, '')
                      }}
                      className={`rounded px-1 py-0.5 transition-colors ${
                        dropTarget === 'crumb:root'
                          ? 'bg-accent-soft font-medium text-accent ring-1 ring-inset ring-accent/40'
                          : path
                            ? 'text-muted hover:text-ink'
                            : 'font-medium text-ink'
                      }`}
                    >
                      {category ?? '分类'}
                    </button>
                    {breadcrumbs.map((crumb) => (
                      <span key={crumb.path} className="flex items-center gap-1">
                        <span className="text-muted/40">/</span>
                        <button
                          type="button"
                          data-crumb={crumb.path}
                          onClick={() => setPath(crumb.path)}
                          onDragOver={(event) => {
                            if (category) {
                              beginItemDrop(event, `crumb:${crumb.path}`, category, crumb.path)
                            }
                          }}
                          onDragLeave={(event) => endItemDrop(event, `crumb:${crumb.path}`)}
                          onDrop={(event) => {
                            if (category) void moveDraggedItems(event, category, crumb.path)
                          }}
                          className={`rounded px-1 py-0.5 transition-colors ${
                            dropTarget === `crumb:${crumb.path}`
                              ? 'bg-accent-soft font-medium text-accent ring-1 ring-inset ring-accent/40'
                              : crumb.path === path
                                ? 'font-medium text-ink'
                                : 'text-muted hover:text-ink'
                          }`}
                        >
                          {crumb.name}
                        </button>
                      </span>
                    ))}
                  </div>

                <button
                  type="button"
                  onClick={() => category && void run(window.api.files.import(name, category, path))}
                  disabled={!category}
                  className="h-7 rounded-md bg-accent px-2.5 text-[11px] font-medium text-white transition hover:brightness-110 disabled:opacity-50"
                >
                  导入文件
                </button>
                  {creatingFolder ? (
                    <input
                      autoFocus
                      value={folderName}
                      onChange={(event) => setFolderName(event.target.value)}
                      onBlur={() => {
                        setCreatingFolder(false)
                        setFolderName('')
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                          event.preventDefault()
                          void submitFolder()
                        }
                        if (event.key === 'Escape') {
                          event.preventDefault()
                          setCreatingFolder(false)
                          setFolderName('')
                        }
                      }}
                      placeholder="目录名称"
                      className="h-7 w-32 rounded-md border border-accent/40 bg-surface px-2 text-[12px] outline-none"
                    />
                  ) : (
                    <button
                      type="button"
                      data-action="file-new-folder"
                      onClick={() => setCreatingFolder(true)}
                      className="h-7 shrink-0 rounded-md border border-line bg-surface px-2.5 text-[11px] text-muted transition-colors hover:text-ink"
                    >
                      + 新建目录
                    </button>
                  )}
                </div>

                <QuickAccess
                  files={detail?.files ?? []}
                  folders={detail?.folders ?? []}
                  recent={detail?.recent ?? []}
                  onOpenFile={openQuickFile}
                  onOpenFolder={openQuickFolder}
                />

                {(visibleFiles.length > 0 || filterText || filterColor) && (
                  <FileFilterBar
                    text={filterText}
                    color={filterColor}
                    onTextChange={setFilterText}
                    onColorChange={setFilterColor}
                  />
                )}

                <FileActionBar
                  selected={selectedItems}
                  clipboard={clipboard.state}
                  categories={categories}
                  busy={busy}
                  allSelected={allVisibleSelected}
                  onCopy={() => clipboard.copy(name, selectedItems)}
                  onCut={() => clipboard.cut(name, selectedItems)}
                  onArchive={handleArchive}
                  onDelete={handleDelete}
                  onMoveToCategory={handleMoveToCategory}
                  onRename={handleRenameSelected}
                  onEditMeta={() => setMetaTarget(selectedFiles)}
                  onPaste={() => void handlePaste()}
                  onSelectAll={selectAll}
                  onClearClipboard={clipboard.clear}
                  onClearSelection={clearSelection}
                />

                {visibleFolders.length === 0 && visibleFiles.length === 0 ? (
                  <div className="mt-16 text-center">
                    <p className="text-sm text-muted">这个目录还是空的</p>
                    <p className="mt-1 text-xs text-muted/70">
                      新建目录整理文件，或把文件拖到这里
                    </p>
                  </div>
                ) : (
                  <ul className="space-y-0.5">
                    {visibleFolders.map((folder) => {
                      const count = categoryFiles.filter((file) =>
                        file.path.startsWith(`${folder}/`)
                      ).length
                      const folderItem: ProjectItemRef = {
                        kind: 'folder',
                        category: category ?? '',
                        path: folder
                      }
                      const folderInfo = folderByKey.get(itemKey(folderItem))

                      return (
                        <li
                          key={`folder-${folder}`}
                          data-folder-path={folder}
                          data-selected={isSelected(folderItem) || undefined}
                          draggable={renamingFolder !== folder}
                          onClick={(event) => {
                            if (renamingFolder !== folder) handleClick(event, folderItem)
                          }}
                          onDoubleClick={() => {
                            if (renamingFolder !== folder) setPath(folder)
                          }}
                          onDragStart={(event) => handleDragStart(event, folderItem)}
                          onDragEnd={handleDragEnd}
                          onDragOver={(event) => {
                            if (category) {
                              beginItemDrop(event, `folder:${folder}`, category, folder)
                            }
                          }}
                          onDragLeave={(event) => endItemDrop(event, `folder:${folder}`)}
                          onDrop={(event) => {
                            if (category) void moveDraggedItems(event, category, folder)
                          }}
                          className={`group flex select-none items-center gap-3 rounded-lg px-3 py-2 transition-colors ${
                            dropTarget === `folder:${folder}`
                              ? 'bg-accent-soft ring-1 ring-inset ring-accent/40'
                              : isSelected(folderItem)
                                ? 'bg-accent-soft/70 ring-1 ring-inset ring-accent/20'
                                : 'hover:bg-surface'
                          }`}
                        >
                          <FolderIcon
                            className={`h-4 w-4 shrink-0 ${
                              isSelected(folderItem) ? 'text-accent' : 'text-muted/70'
                            }`}
                          />

                          {renamingFolder === folder ? (
                            <input
                              autoFocus
                              value={folderRenameValue}
                              onChange={(event) => setFolderRenameValue(event.target.value)}
                              onBlur={() => void submitFolderRename(folder)}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                                  event.preventDefault()
                                  void submitFolderRename(folder)
                                }
                                if (event.key === 'Escape') {
                                  event.preventDefault()
                                  setRenamingFolder(null)
                                }
                              }}
                              className="min-w-0 flex-1 rounded border border-accent/50 bg-paper px-2 py-0.5 text-[13px] outline-none"
                            />
                          ) : (
                            <button
                              type="button"
                              data-action="folder-open"
                              onClick={(event) => {
                                if (event.shiftKey || event.ctrlKey || event.metaKey) return
                                setPath(folder)
                              }}
                              className="min-w-0 flex-1 truncate text-left text-[13px]"
                            >
                              {baseName(folder)}
                            </button>
                          )}

                          <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted/60">
                            {count} 个文件
                          </span>

                          {renamingFolder !== folder && folderInfo && (
                            <div
                              className="flex shrink-0 items-center gap-0.5"
                              onDoubleClick={(event) => event.stopPropagation()}
                            >
                              <button
                                type="button"
                                data-action="folder-pin"
                                title={folderInfo.pinned ? '取消固定' : '固定文件夹'}
                                onClick={(event) => {
                                  event.stopPropagation()
                                  void togglePin(folderInfo)
                                }}
                                className={`grid h-6 w-6 place-items-center rounded transition-colors hover:bg-paper hover:text-ink ${
                                  folderInfo.pinned
                                    ? 'text-accent opacity-100'
                                    : 'text-muted/70 opacity-0 group-hover:opacity-100'
                                }`}
                              >
                                {folderInfo.pinned ? (
                                  <PinFilledIcon className="h-3.5 w-3.5" />
                                ) : (
                                  <PinIcon className="h-3.5 w-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                data-action="folder-menu"
                                title="更多"
                                onClick={(event) => openRowMenu(event, folderItem)}
                                className="grid h-6 w-6 place-items-center rounded text-muted/70 opacity-0 transition-colors group-hover:opacity-100 hover:bg-paper hover:text-ink focus:opacity-100"
                              >
                                <MoreIcon className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </li>
                      )
                    })}

                    {visibleFiles.map((file) => {
                      const isRenaming = renamingFile === file.path
                      const fileItem: ProjectItemRef = {
                        kind: 'file',
                        category: file.category,
                        path: file.path
                      }
                      const selectedItem = isSelected(fileItem)

                      return (
                        <li
                          key={`file-${file.path}`}
                          data-file-path={file.path}
                          data-selected={selectedItem || undefined}
                          draggable={!isRenaming}
                          onClick={(event) => {
                            if (!isRenaming) handleClick(event, fileItem)
                          }}
                          onDoubleClick={() => {
                            if (!isRenaming) void openFile(file)
                          }}
                          onDragStart={(event) => handleDragStart(event, fileItem)}
                          onDragEnd={handleDragEnd}
                          className={`group flex select-none items-center gap-3 rounded-lg px-3 py-2 transition-colors ${
                            selectedItem
                              ? 'bg-accent-soft/70 ring-1 ring-inset ring-accent/20'
                              : 'hover:bg-surface'
                          }`}
                          title="双击用系统默认程序打开"
                        >
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{
                              backgroundColor: colorHex(file.color) ?? 'transparent'
                            }}
                          />
                          <FileIcon
                            className={`h-4 w-4 shrink-0 ${
                              selectedItem ? 'text-accent' : 'text-muted/70'
                            }`}
                          />

                          {isRenaming ? (
                            <input
                              autoFocus
                              value={renameValue}
                              onChange={(event) => setRenameValue(event.target.value)}
                              onBlur={() => void submitRename(file)}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                                  event.preventDefault()
                                  void submitRename(file)
                                }
                                if (event.key === 'Escape') {
                                  event.preventDefault()
                                  setRenamingFile(null)
                                }
                              }}
                              className="min-w-0 flex-1 rounded border border-accent/50 bg-paper px-2 py-0.5 text-[13px] outline-none"
                            />
                          ) : (
                            <div className="flex min-w-0 flex-1 items-center gap-1.5">
                              <span className="min-w-0 truncate text-[13px]">{file.name}</span>
                               {references.has(file.category + '/' + file.path) && (
                                <button className="text-xs text-accent" onClick={event => {
                                  event.stopPropagation()
                                  setSource({ id: references.get(file.category + '/' + file.path)!, name: file.name })
                                  setMode('timeline')
                                }}>原记录</button>
                              )}
                              {file.tags.slice(0, 2).map((tag) => (
                                <button
                                  key={tag}
                                  type="button"
                                  title={`筛选标签 #${tag}`}
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    setFilterText(tag)
                                  }}
                                  onDoubleClick={(event) => event.stopPropagation()}
                                  className="shrink-0 rounded bg-paper px-1 py-px text-[10px] text-muted transition-colors hover:text-ink"
                                >
                                  #{tag}
                                </button>
                              ))}
                              {file.tags.length > 2 && (
                                <span className="shrink-0 text-[10px] text-muted/60">
                                  +{file.tags.length - 2}
                                </span>
                              )}
                            </div>
                          )}

                          <span className="hidden w-16 shrink-0 text-right font-mono text-[11px] tabular-nums text-muted/70 lg:block">
                            {formatSize(file.size)}
                          </span>
                          <span className="hidden w-12 shrink-0 text-right font-mono text-[11px] tabular-nums text-muted/70 lg:block">
                            {formatModified(file.modified)}
                          </span>

                          <div
                            className="flex shrink-0 items-center gap-0.5"
                            onDoubleClick={(event) => event.stopPropagation()}
                          >
                            <button
                              type="button"
                              data-action="file-favorite"
                              title={file.favorite ? '取消收藏' : '收藏'}
                              onClick={(event) => {
                                event.stopPropagation()
                                void toggleFavorite(file)
                              }}
                              className={`grid h-6 w-6 place-items-center rounded transition-colors hover:bg-paper ${
                                file.favorite
                                  ? 'text-accent opacity-100'
                                  : 'text-muted/70 opacity-0 group-hover:opacity-100'
                              }`}
                            >
                              {file.favorite ? (
                                <StarFilledIcon className="h-3.5 w-3.5" />
                              ) : (
                                <StarIcon className="h-3.5 w-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              data-action="file-menu"
                              title="更多"
                              onClick={(event) => openRowMenu(event, fileItem)}
                              className="grid h-6 w-6 place-items-center rounded text-muted/70 opacity-0 transition-colors group-hover:opacity-100 hover:bg-paper hover:text-ink focus:opacity-100"
                            >
                              <MoreIcon className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </>
            )}
          </div>


        </div>

        {dragOver && mode === 'files' && (
          <div className="pointer-events-none absolute inset-3 rounded-xl border-2 border-dashed border-accent/50 bg-accent-soft/40">
            <div className="grid h-full place-items-center text-[13px] font-medium text-accent">
              松手导入到「{path ? `${category} / ${path}` : category}」
            </div>
          </div>
        )}
      </div>

      <PopupMenu
        open={menu !== null}
        anchor={menu?.anchor ?? null}
        items={menu?.items ?? []}
        onClose={() => setMenu(null)}
      />

      {metaTarget && (
        <FileMetaDialog
          files={metaTarget}
          onApply={(patch) => void applyMeta(patch)}
          onClose={() => setMetaTarget(null)}
        />
      )}
    </div>
  )
}
