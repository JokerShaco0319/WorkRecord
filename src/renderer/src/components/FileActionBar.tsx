import { useEffect, useRef, useState } from 'react'
import type { ProjectItemRef } from '@shared/api'
import { ClipboardIcon } from './icons'
import type { FileClipboardState } from './FileClipboardProvider'

interface Props {
  selected: ProjectItemRef[]
  clipboard: FileClipboardState | null
  categories: string[]
  busy: boolean
  allSelected: boolean
  onCopy: () => void
  onCut: () => void
  onArchive: () => void
  onDelete: () => void
  onMoveToCategory: (category: string) => void
  onRename: () => void
  onEditMeta: () => void
  onPaste: () => void
  onSelectAll: () => void
  onClearClipboard: () => void
  onClearSelection: () => void
}

export default function FileActionBar({
  selected,
  clipboard,
  categories,
  busy,
  allSelected,
  onCopy,
  onCut,
  onArchive,
  onDelete,
  onMoveToCategory,
  onRename,
  onEditMeta,
  onPaste,
  onSelectAll,
  onClearClipboard,
  onClearSelection
}: Props) {
  const [deleteArmed, setDeleteArmed] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
    }
  }, [])

  useEffect(() => {
    setDeleteArmed(false)
    if (timerRef.current) window.clearTimeout(timerRef.current)
  }, [selected.length])

  function armDelete(): void {
    if (deleteArmed) {
      setDeleteArmed(false)
      if (timerRef.current) window.clearTimeout(timerRef.current)
      onDelete()
      return
    }
    setDeleteArmed(true)
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => setDeleteArmed(false), 3000)
  }

  const hasSelection = selected.length > 0
  const hasFiles = selected.some((item) => item.kind === 'file')

  if (!hasSelection && !clipboard) return null

  if (!hasSelection && clipboard) {
    return (
      <div
        data-action="file-action-bar"
        data-mode="clipboard"
        className="sticky top-0 z-10 mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-paper/95 px-3 py-2 text-[11px] backdrop-blur"
      >
        <span className="font-medium text-ink">剪贴板</span>
        <span className="text-muted">
          {clipboard.items.length} 项（来自 {clipboard.sourceProject}）
        </span>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            data-action="clipboard-paste"
            disabled={busy}
            onClick={onPaste}
            className="rounded-md bg-accent px-2.5 py-1 text-[11px] font-medium text-white transition hover:brightness-110 disabled:opacity-50"
          >
            {busy ? '处理中…' : '粘贴到当前目录'}
          </button>
          <button
            type="button"
            data-action="clipboard-clear"
            disabled={busy}
            onClick={onClearClipboard}
            className="rounded px-1.5 py-1 text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-50"
          >
            清空
          </button>
        </div>
      </div>
    )
  }

  return (
    <div
      data-action="file-action-bar"
      data-mode="selection"
      className="sticky top-0 z-10 mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-accent/30 bg-accent-soft/70 px-3 py-2 text-[11px] backdrop-blur"
    >
      <span className="font-medium text-accent">已选 {selected.length} 项</span>

      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          data-action="batch-copy"
          disabled={busy}
          onClick={onCopy}
          className="rounded px-2 py-1 text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-50"
        >
          复制
        </button>
        <button
          type="button"
          data-action="batch-cut"
          disabled={busy}
          onClick={onCut}
          className="rounded px-2 py-1 text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-50"
        >
          剪切
        </button>
        <button
          type="button"
          data-action="batch-archive"
          disabled={busy}
          onClick={onArchive}
          className="rounded px-2 py-1 text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-50"
        >
          归档
        </button>
        <button
          type="button"
          data-action="batch-delete"
          disabled={busy}
          onClick={armDelete}
          className={`rounded px-2 py-1 transition-colors disabled:opacity-50 ${
            deleteArmed ? 'bg-red-50 text-red-600' : 'text-muted hover:bg-surface hover:text-red-600'
          }`}
        >
          {deleteArmed ? '确认删除' : '删除'}
        </button>

        <select
          value=""
          disabled={busy}
          onChange={(event) => {
            const value = event.target.value
            event.target.value = ''
            if (value) onMoveToCategory(value)
          }}
          className="h-6 rounded border border-line bg-surface px-1 text-[11px] text-muted outline-none disabled:opacity-50"
        >
          <option value="">移动到分类…</option>
          {categories.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>

        {selected.length === 1 && (
          <button
            type="button"
            data-action="batch-rename"
            disabled={busy}
            onClick={onRename}
            className="rounded px-2 py-1 text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-50"
          >
            重命名
          </button>
        )}

        {hasFiles && (
          <button
            type="button"
            data-action="batch-meta"
            disabled={busy}
            onClick={onEditMeta}
            className="rounded px-2 py-1 text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-50"
          >
            标签/颜色
          </button>
        )}

        {clipboard && (
          <span className="flex items-center gap-1 rounded bg-surface px-1.5 py-1 text-[10px] text-muted">
            <ClipboardIcon className="h-3 w-3" />
            剪贴板 {clipboard.items.length} 项
            <button
              type="button"
              data-action="batch-paste"
              disabled={busy}
              onClick={onPaste}
              className="text-accent transition-opacity hover:opacity-70 disabled:opacity-50"
            >
              粘贴
            </button>
          </span>
        )}
      </div>

      <button
        type="button"
        data-action="batch-select-all"
        disabled={busy}
        onClick={() => (allSelected ? onClearSelection() : onSelectAll())}
        className="ml-auto rounded px-1.5 py-1 text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-50"
      >
        {allSelected ? '取消全选' : '全选'}
      </button>
      <button
        type="button"
        data-action="batch-clear"
        disabled={busy}
        onClick={onClearSelection}
        className="rounded px-1.5 py-1 text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-50"
      >
        清除
      </button>
    </div>
  )
}
