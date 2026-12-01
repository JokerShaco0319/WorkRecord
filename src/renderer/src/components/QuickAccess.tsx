import type { ProjectFileInfo, ProjectFolderInfo } from '@shared/api'
import { metaKey } from '@shared/fileMeta'
import { ClockIcon, PinFilledIcon, StarFilledIcon } from './icons'

interface Props {
  files: ProjectFileInfo[]
  folders: ProjectFolderInfo[]
  recent: string[]
  onOpenFile: (file: ProjectFileInfo) => void
  onOpenFolder: (folder: ProjectFolderInfo) => void
}

export default function QuickAccess({
  files,
  folders,
  recent,
  onOpenFile,
  onOpenFolder
}: Props) {
  const fileMap = new Map(files.map((file) => [metaKey(file.category, file.path), file]))
  const pinned = folders
    .filter((folder) => folder.pinned)
    .slice(0, 3)
  const favoriteKeys = new Set(
    files.filter((file) => file.favorite).map((file) => metaKey(file.category, file.path))
  )
  const favorites = files.filter((file) => file.favorite).slice(0, 3)
  const recentFiles = recent
    .filter((key) => !favoriteKeys.has(key))
    .map((key) => fileMap.get(key))
    .filter((file): file is ProjectFileInfo => Boolean(file))
    .slice(0, 2)

  if (pinned.length === 0 && favorites.length === 0 && recentFiles.length === 0) return null

  return (
    <div
      data-action="quick-access"
      className="mb-2 flex flex-wrap items-center gap-1.5 text-[11px]"
    >
      <span className="mr-0.5 text-[10px] font-medium uppercase tracking-[0.12em] text-muted/60">
        快捷
      </span>

      {pinned.map((folder) => (
        <button
          key={`pin-${folder.category}/${folder.path}`}
          type="button"
          title={`${folder.category} / ${folder.path}`}
          onClick={() => onOpenFolder(folder)}
          className="flex max-w-[180px] items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-muted transition-colors hover:border-accent/40 hover:text-ink"
        >
          <PinFilledIcon className="h-3 w-3 shrink-0 text-accent" />
          <span className="truncate">{folder.path.split('/').pop() || folder.path}</span>
        </button>
      ))}

      {favorites.map((file) => (
        <button
          key={`fav-${file.category}/${file.path}`}
          type="button"
          title={`${file.category} / ${file.path}`}
          onClick={() => onOpenFile(file)}
          className="flex max-w-[180px] items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-muted transition-colors hover:border-accent/40 hover:text-ink"
        >
          <StarFilledIcon className="h-3 w-3 shrink-0 text-accent" />
          <span className="truncate">{file.name}</span>
        </button>
      ))}

      {recentFiles.map((file) => (
        <button
          key={`recent-${file.category}/${file.path}`}
          type="button"
          title={`${file.category} / ${file.path}`}
          onClick={() => onOpenFile(file)}
          className="flex max-w-[180px] items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-muted transition-colors hover:border-accent/40 hover:text-ink"
        >
          <ClockIcon className="h-3 w-3 shrink-0 text-muted/70" />
          <span className="truncate">{file.name}</span>
        </button>
      ))}
    </div>
  )
}
