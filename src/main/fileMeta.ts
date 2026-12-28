import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  emptyFileMeta,
  isFileColor,
  isWithinPrefix,
  MAX_RECENT,
  metaKey,
  normalizeRecent,
  normalizeTags,
  type FileColor,
  type FileMetaDoc,
  type FileMetaEntry,
  type FolderMetaEntry
} from '@shared/fileMeta'

/** 旧版 0.4.x 的文件定位方式：分类目录 + 目录内相对路径 */
export interface ProjectFileRef {
  category: string
  path: string
}

export interface FileMetaPatch {
  addTags?: string[]
  removeTags?: string[]
  color?: FileColor | null
  favorite?: boolean
}

const META_DIR = '.workrecord'
const META_FILE = 'file-meta.json'

function metaPath(vaultPath: string, project: string): string {
  return join(vaultPath, 'projects', project, META_DIR, META_FILE)
}

function sanitizeDoc(value: unknown): FileMetaDoc {
  const doc = emptyFileMeta()
  if (!value || typeof value !== 'object') return doc
  const raw = value as Partial<FileMetaDoc>

  if (raw.files && typeof raw.files === 'object') {
    for (const [key, entry] of Object.entries(raw.files)) {
      if (!key || !entry || typeof entry !== 'object') continue
      const tags = normalizeTags(Array.isArray(entry.tags) ? entry.tags : [])
      const color = isFileColor(entry.color) ? entry.color : null
      const favorite = Boolean(entry.favorite)
      if (tags.length || color || favorite) {
        doc.files[key] = { tags, color, favorite }
      }
    }
  }

  if (raw.folders && typeof raw.folders === 'object') {
    for (const [key, entry] of Object.entries(raw.folders)) {
      if (!key || !entry || typeof entry !== 'object') continue
      if (entry.pinned) doc.folders[key] = { pinned: true }
    }
  }

  if (Array.isArray(raw.recent)) {
    doc.recent = normalizeRecent(raw.recent.filter((item): item is string => typeof item === 'string'))
  }

  return doc
}

export async function readFileMeta(vaultPath: string, project: string): Promise<FileMetaDoc> {
  try {
    const raw = await readFile(metaPath(vaultPath, project), 'utf-8')
    return sanitizeDoc(JSON.parse(raw))
  } catch {
    return emptyFileMeta()
  }
}

export async function writeFileMeta(
  vaultPath: string,
  project: string,
  doc: FileMetaDoc
): Promise<void> {
  const target = metaPath(vaultPath, project)
  const temp = `${target}.tmp`
  await mkdir(dirname(target), { recursive: true })
  await writeFile(temp, `${JSON.stringify(doc, null, 2)}\n`, 'utf-8')
  await rename(temp, target)
}

let metaQueue: Promise<unknown> = Promise.resolve()

/** 元数据写入串行化，避免移动/标签/收藏并发读改写互相覆盖 */
export function withFileMetaLock<T>(task: () => Promise<T>): Promise<T> {
  const run = metaQueue.then(task, task)
  metaQueue = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

export function updateFileMeta(
  vaultPath: string,
  project: string,
  update: (doc: FileMetaDoc) => void | Promise<void>
): Promise<FileMetaDoc> {
  return withFileMetaLock(async () => {
    const doc = await readFileMeta(vaultPath, project)
    await update(doc)
    await writeFileMeta(vaultPath, project, doc)
    return doc
  })
}

function rewriteKey(key: string, from: string, to: string): string {
  if (key === from) return to
  if (key.startsWith(`${from}/`)) return `${to}${key.slice(from.length)}`
  return key
}

export function moveMetaKey(doc: FileMetaDoc, from: string, to: string): void {
  if (from === to) return
  const entry = doc.files[from]
  if (entry) {
    doc.files[to] = entry
    delete doc.files[from]
  }
  doc.recent = normalizeRecent(doc.recent.map((key) => (key === from ? to : key)))
}

export function moveMetaPrefix(doc: FileMetaDoc, from: string, to: string): void {
  if (from === to) return

  const files: Record<string, FileMetaEntry> = {}
  for (const [key, entry] of Object.entries(doc.files)) {
    files[rewriteKey(key, from, to)] = entry
  }
  doc.files = files

  const folders: Record<string, FolderMetaEntry> = {}
  for (const [key, entry] of Object.entries(doc.folders)) {
    folders[rewriteKey(key, from, to)] = entry
  }
  doc.folders = folders

  doc.recent = normalizeRecent(doc.recent.map((key) => rewriteKey(key, from, to)))
}

export function removeMetaPrefix(doc: FileMetaDoc, prefix: string): void {
  for (const key of Object.keys(doc.files)) {
    if (isWithinPrefix(key, prefix)) delete doc.files[key]
  }
  for (const key of Object.keys(doc.folders)) {
    if (isWithinPrefix(key, prefix)) delete doc.folders[key]
  }
  doc.recent = doc.recent.filter((key) => !isWithinPrefix(key, prefix))
}

/** 跨项目/同项目传输时迁移或复制元数据；复制只带 tags/color */
export function transferMetaEntries(
  source: FileMetaDoc,
  target: FileMetaDoc,
  sourcePrefix: string,
  targetPrefix: string,
  mode: 'copy' | 'cut'
): void {
  if (sourcePrefix === targetPrefix && source === target) return

  for (const [key, entry] of Object.entries(source.files)) {
    if (!isWithinPrefix(key, sourcePrefix)) continue
    const nextKey = `${targetPrefix}${key.slice(sourcePrefix.length)}`
    target.files[nextKey] = mode === 'copy' ? { ...entry, favorite: false } : entry
    if (mode === 'cut') delete source.files[key]
  }

  if (mode === 'cut') {
    for (const [key, entry] of Object.entries(source.folders)) {
      if (!isWithinPrefix(key, sourcePrefix)) continue
      const nextKey = `${targetPrefix}${key.slice(sourcePrefix.length)}`
      target.folders[nextKey] = entry
      delete source.folders[key]
    }

    const movedRecent = source.recent
      .filter((key) => isWithinPrefix(key, sourcePrefix))
      .map((key) => `${targetPrefix}${key.slice(sourcePrefix.length)}`)
    source.recent = source.recent.filter((key) => !isWithinPrefix(key, sourcePrefix))
    target.recent = normalizeRecent([...target.recent, ...movedRecent])
  }

  target.files = { ...target.files }
  target.folders = { ...target.folders }
  target.recent = normalizeRecent(target.recent)
}

export function applyMetaPatch(doc: FileMetaDoc, refs: ProjectFileRef[], patch: FileMetaPatch): void {
  const addTags = normalizeTags(patch.addTags ?? [])
  const removeTags = new Set(normalizeTags(patch.removeTags ?? []))
  const color: FileColor | null | undefined =
    patch.color === undefined ? undefined : isFileColor(patch.color) ? patch.color : null

  for (const ref of refs) {
    const key = metaKey(ref.category, ref.path)
    const entry = doc.files[key] ?? { tags: [], color: null, favorite: false }

    if (addTags.length) entry.tags = normalizeTags([...entry.tags, ...addTags])
    if (removeTags.size) entry.tags = entry.tags.filter((tag) => !removeTags.has(tag))
    if (color !== undefined) entry.color = color
    if (patch.favorite !== undefined) entry.favorite = Boolean(patch.favorite)

    if (entry.tags.length || entry.color || entry.favorite) doc.files[key] = entry
    else delete doc.files[key]
  }
}

export function togglePinnedFolder(doc: FileMetaDoc, category: string, path: string): void {
  const key = metaKey(category, path)
  if (doc.folders[key]?.pinned) delete doc.folders[key]
  else doc.folders[key] = { pinned: true }
}

export function markRecent(doc: FileMetaDoc, category: string, path: string): void {
  const key = metaKey(category, path)
  doc.recent = normalizeRecent([key, ...doc.recent.filter((item) => item !== key)])
}

export function recentKeysForProject(doc: FileMetaDoc, existing: Set<string>): string[] {
  return doc.recent.filter((key) => existing.has(key)).slice(0, MAX_RECENT)
}
