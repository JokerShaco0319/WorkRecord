import { FILE_COLORS, type FileColor } from '@shared/fileMeta'
import { SearchIcon, XIcon } from './icons'

interface Props {
  text: string
  color: FileColor | null
  onTextChange: (text: string) => void
  onColorChange: (color: FileColor | null) => void
}

export default function FileFilterBar({ text, color, onTextChange, onColorChange }: Props) {
  const active = Boolean(text || color)

  return (
    <div
      data-action="file-filter-bar"
      className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-paper px-2.5 py-1.5"
    >
      <div className="flex min-w-[160px] flex-1 items-center gap-1.5">
        <SearchIcon className="h-3.5 w-3.5 shrink-0 text-muted/60" />
        <input
          value={text}
          onChange={(event) => onTextChange(event.target.value)}
          placeholder="筛选文件名或标签…"
          data-action="file-filter-text"
          className="w-full min-w-0 bg-transparent text-[12px] text-ink outline-none placeholder:text-muted/60"
        />
      </div>

      <div className="flex items-center gap-1">
        {FILE_COLORS.map((item) => {
          const selected = color === item.id
          return (
            <button
              key={item.id}
              type="button"
              title={item.label}
              aria-label={`筛选${item.label}色文件`}
              onClick={() => onColorChange(selected ? null : item.id)}
              className={`grid h-5 w-5 place-items-center rounded-full transition ${
                selected ? 'ring-2 ring-accent/50' : 'hover:bg-surface'
              }`}
            >
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: item.hex }}
              />
            </button>
          )
        })}
      </div>

      {active && (
        <button
          type="button"
          data-action="file-filter-clear"
          onClick={() => {
            onTextChange('')
            onColorChange(null)
          }}
          className="flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-muted transition-colors hover:bg-surface hover:text-ink"
        >
          <XIcon className="h-3 w-3" />
          清除
        </button>
      )}
    </div>
  )
}
