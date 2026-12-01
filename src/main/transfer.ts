import { cp, copyFile, mkdir, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, relative, resolve } from 'node:path'
import type { ProjectItemRef } from '@shared/api'
import { metaKey } from '@shared/fileMeta'
import {
  categoryDirPath,
  dedupeItems,
  isFolderWithin,
  resolveInsideCategory,
  uniqueTargetPath,
  type ItemMove
} from './projects'
import {
  readFileMeta,
  transferMetaEntries,
  updateFileMeta,
  withFileMetaLock,
  writeFileMeta
} from './fileMeta'

export type TransferMode = 'copy' | 'cut'

function isCrossDeviceError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code?: string }).code === 'EXDEV'
  )
}

async function movePath(source: string, target: string, kind: 'file' | 'folder'): Promise<void> {
  try {
    await rename(source, target)
  } catch (error) {
    if (!isCrossDeviceError(error)) throw error
    if (kind === 'file') await copyFile(source, target)
    else await cp(source, target, { recursive: true })
    await rm(source, { recursive: kind === 'folder', force: true })
  }
}

/**
 * 跨项目/同项目复制或剪切文件与文件夹。
 * 返回实际移动/复制映射，用于元数据迁移。
 */
export async function transferItems(
  vaultPath: string,
  sourceProject: string,
  items: ProjectItemRef[],
  targetProject: string,
  targetCategory: string,
  targetPath: string,
  mode: TransferMode
): Promise<ItemMove[]> {
  const normalized = dedupeItems(items)
  if (normalized.length === 0) return []
  if (normalized.length > 500) throw new Error('一次最多处理 500 项')

  const sameProject = sourceProject === targetProject
  const targetDir = resolveInsideCategory(vaultPath, targetProject, targetCategory, targetPath)
  const targetCategoryDir = categoryDirPath(vaultPath, targetProject, targetCategory)

  if (sameProject) {
    for (const item of normalized) {
      if (isFolderWithin(item, targetCategory, targetPath)) {
        throw new Error('不能把文件夹复制或移动到自身或子目录')
      }
    }
  }

  await mkdir(targetDir, { recursive: true })

  const moves: ItemMove[] = []
  for (const item of normalized) {
    const source = resolveInsideCategory(
      vaultPath,
      sourceProject,
      item.category,
      item.path
    )
    const info = await stat(source).catch(() => null)
    if (!info) throw new Error(`源文件不存在：${item.path}`)
    if (item.kind === 'file' && !info.isFile()) continue
    if (item.kind === 'folder' && !info.isDirectory()) continue

    if (sameProject && mode === 'cut' && resolve(dirname(source)) === resolve(targetDir)) {
      continue
    }

    const target = await uniqueTargetPath(targetDir, basename(source), item.kind)
    if (mode === 'cut') await movePath(source, target, item.kind)
    else if (item.kind === 'file') await copyFile(source, target)
    else await cp(source, target, { recursive: true })

    const targetRelative = relative(targetCategoryDir, target).split('\\').join('/')
    moves.push({
      source: item,
      target: { kind: item.kind, category: targetCategory, path: targetRelative }
    })
  }

  if (moves.length === 0) return moves

  if (sameProject) {
    await updateFileMeta(vaultPath, sourceProject, (doc) => {
      for (const move of moves) {
        transferMetaEntries(
          doc,
          doc,
          metaKey(move.source.category, move.source.path),
          metaKey(move.target.category, move.target.path),
          mode
        )
      }
    })
  } else {
    await withFileMetaLock(async () => {
      const sourceDoc = await readFileMeta(vaultPath, sourceProject)
      const targetDoc = await readFileMeta(vaultPath, targetProject)
      for (const move of moves) {
        transferMetaEntries(
          sourceDoc,
          targetDoc,
          metaKey(move.source.category, move.source.path),
          metaKey(move.target.category, move.target.path),
          mode
        )
      }
      if (mode === 'cut') await writeFileMeta(vaultPath, sourceProject, sourceDoc)
      await writeFileMeta(vaultPath, targetProject, targetDoc)
    })
  }

  return moves
}
