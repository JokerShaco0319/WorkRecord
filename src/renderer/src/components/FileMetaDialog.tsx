import { useEffect, useRef, useState } from 'react'
import type { ProjectFileInfo } from '@shared/api'
import { FILE_COLORS, MAX_TAGS, normalizeTags, type FileColor } from '@shared/fileMeta'
import { XIcon } from './icons'

interface Props {
  files: ProjectFileInfo[]
  onApply: (patch: {
    addTags?: string[]
    removeTags?: string[]
    color?: FileColor | null
  }) => void
  onClose: () => void
}

export default function FileMetaDialog({ files, onApply, onClose }: Props) {
  const single = files.length === 1 ? files[0] : null
  const [tags, setTags] = useState<string[]>(single?.tags ?? [])
  const [draft, setDraft] = useState('')
  const [color, setColor] = useState<FileColor | null | undefined>(
    single ? single.color : undefined
  )
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  function addTag(): void {
    const next = normalizeTags([...tags, draft])
    setTags(next)
    setDraft('')
  }

  function apply(): void {
    if (single) {
      onApply({
        addTags: tags.filter((tag) => !single.tags.includes(tag)),
        removeTags: single.tags.filter((tag) => !tags.includes(tag)),
        color: color ?? null
      })
    } else {
      onApply({
        addTags: tags,
        ...(color === undefined ? {} : { color })
      })
    }
    onClose()
  }

  const canApply = single
    ? tags.length > 0 ||
      single.tags.some((tag) => !tags.includes(tag)) ||
      color !== single.color
    : tags.length > 0 || color !== undefined

  return (
    <div
      data-action="file-meta-dialog"
      className="fixed inset-0 z-[60] grid place-items-center bg-black/30 p-4"
      onMouseDown={onClose}
    >
      <div
        className="w-full max-w-[460px] overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_24px_64px_rgb(0_0_0_/_0.24)]"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="border-b border-line px-5 pb-3 pt-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[17px] font-semibold tracking-tight">标签与颜色</h2>
              <p className="mt-1 text-[11px] text-muted">
                {single
                  ? '修改后立即保存到当前文件'
                  : `为选中的 ${files.length} 个文件追加标签或统一设置颜色`}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="grid h-6 w-6 place-items-center rounded text-muted transition-colors hover:bg-paper hover:text-ink"
            >
              <XIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="space-y-4 px-5 py-4">
          <div>
            <div className="mb-1.5 text-[11px] font-medium text-muted">标签</div>
            <div className="flex flex-wrap items-center gap-1.5">
              {tags.map((tag) => (
                <span
                  key={tag}
                  className="flex items-center gap-1 rounded bg-paper px-1.5 py-0.5 text-[11px] text-muted"
                >
                  #{tag}
                  <button
                    type="button"
                    aria-label={`移除标签 ${tag}`}
                    onClick={() => setTags((current) => current.filter((item) => item !== tag))}
                    className="text-muted/60 transition-colors hover:text-ink"
                  >
                    <XIcon className="h-2.5 w-2.5" />
                  </button>
                </span>
              ))}
              {tags.length < MAX_TAGS && (
                <input
                  ref={inputRef}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                      event.preventDefault()
                      addTag()
                    }
                    if (event.key === 'Backspace' && !draft && tags.length > 0) {
                      setTags((current) => current.slice(0, -1))
                    }
                  }}
                  placeholder="输入标签后按 Enter"
                  className="h-6 min-w-[130px] flex-1 rounded border border-line bg-paper px-2 text-[11px] outline-none focus:border-accent/50"
                />
              )}
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-[11px] font-medium text-muted">颜色</div>
            <div className="flex flex-wrap items-center gap-1.5">
              {!single && (
                <button
                  type="button"
                  onClick={() => setColor(undefined)}
                  className={`rounded-md border px-2 py-1 text-[11px] transition-colors ${
                    color === undefined
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-line text-muted hover:text-ink'
                  }`}
                >
                  保持不变
                </button>
              )}
              <button
                type="button"
                onClick={() => setColor(null)}
                className={`rounded-md border px-2 py-1 text-[11px] transition-colors ${
                  color === null
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-line text-muted hover:text-ink'
                }`}
              >
                无颜色
              </button>
              {FILE_COLORS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  title={item.label}
                  aria-label={item.label}
                  onClick={() => setColor(item.id)}
                  className={`grid h-7 w-7 place-items-center rounded-md border transition ${
                    color === item.id ? 'border-accent ring-2 ring-accent/20' : 'border-line'
                  }`}
                >
                  <span
                    className="h-3 w-3 rounded-full"
                    style={{ backgroundColor: item.hex }}
                  />
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-md border border-line bg-paper px-3 text-[11px] text-muted transition-colors hover:text-ink"
          >
            取消
          </button>
          <button
            type="button"
            data-action="file-meta-apply"
            disabled={!canApply}
            onClick={apply}
            className="h-8 rounded-md bg-accent px-3 text-[11px] font-medium text-white transition hover:brightness-110 disabled:opacity-50"
          >
            应用
          </button>
        </div>
      </div>
    </div>
  )
}
