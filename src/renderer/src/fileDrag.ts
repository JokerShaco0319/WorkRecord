import type { ProjectItemRef } from '@shared/api'

export const FILE_DRAG_TYPE = 'application/x-workrecord-files'

export function hasFileDrag(dataTransfer: DataTransfer): boolean {
  return Array.from(dataTransfer.types).includes(FILE_DRAG_TYPE)
}

export function readFileDrag(dataTransfer: DataTransfer): ProjectItemRef[] {
  const raw = dataTransfer.getData(FILE_DRAG_TYPE)
  if (!raw) return []

  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (item): item is Record<string, unknown> =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as ProjectItemRef).category === 'string' &&
          typeof (item as ProjectItemRef).path === 'string'
      )
      .map((item) => ({
        kind: item.kind === 'folder' ? ('folder' as const) : ('file' as const),
        category: String(item.category),
        path: String(item.path)
      }))
  } catch {
    return []
  }
}
