export const FILE_COLORS = [
  { id: 'red', label: '红', hex: '#d9534f' },
  { id: 'orange', label: '橙', hex: '#d9822b' },
  { id: 'yellow', label: '黄', hex: '#c9a227' },
  { id: 'green', label: '绿', hex: '#2f6b5f' },
  { id: 'blue', label: '蓝', hex: '#3d7ea6' },
  { id: 'purple', label: '紫', hex: '#7c5cbf' }
] as const

export type FileColor = (typeof FILE_COLORS)[number]['id']

export interface FileMetaEntry {
  tags: string[]
  color: FileColor | null
  favorite: boolean
}

export interface FolderMetaEntry {
  pinned: boolean
}

export interface FileMetaDoc {
  version: 1
  files: Record<string, FileMetaEntry>
  folders: Record<string, FolderMetaEntry>
  recent: string[]
}

export const MAX_TAGS = 5
export const MAX_RECENT = 8
export const MAX_TAG_LENGTH = 16

export function emptyFileMeta(): FileMetaDoc {
  return { version: 1, files: {}, folders: {}, recent: [] }
}

/** 项目内文件/文件夹的唯一元数据键：<分类>/<相对路径> */
export function metaKey(category: string, path: string): string {
  return path ? `${category}/${path}` : category
}

export function splitMetaKey(key: string): { category: string; path: string } {
  const index = key.indexOf('/')
  if (index < 0) return { category: key, path: '' }
  return { category: key.slice(0, index), path: key.slice(index + 1) }
}

export function isWithinPrefix(key: string, prefix: string): boolean {
  return key === prefix || key.startsWith(`${prefix}/`)
}

export function isFileColor(value: unknown): value is FileColor {
  return FILE_COLORS.some((color) => color.id === value)
}

export function colorHex(color: FileColor | null | undefined): string | null {
  if (!color) return null
  return FILE_COLORS.find((item) => item.id === color)?.hex ?? null
}

export function normalizeTags(values: string[]): string[] {
  const result: string[] = []
  for (const raw of values) {
    if (typeof raw !== 'string') continue
    const tag = raw.trim().replace(/^#+/, '').trim().slice(0, MAX_TAG_LENGTH)
    if (!tag || result.includes(tag)) continue
    result.push(tag)
    if (result.length >= MAX_TAGS) break
  }
  return result
}

export function normalizeRecent(values: string[]): string[] {
  const result: string[] = []
  for (const value of values) {
    if (typeof value !== 'string' || !value || result.includes(value)) continue
    result.push(value)
    if (result.length >= MAX_RECENT) break
  }
  return result
}
