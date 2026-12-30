import { DAILY_PROJECT_NAME } from './coordination'
import { BrowserWindow, shell } from 'electron'
import { withCaptureDialog } from '../capture'
import { existsSync } from 'node:fs'
import type { AppContext } from './context'
import {
  assertId,
  assertIds,
  assertOneOf,
  assertPaths,
  assertString,
  assertStrings,
  handle,
  showOpenDialog
} from './helpers'

export function registerFilesIpc(context: AppContext): void {
  const { filesRepo, fileStorage, fileSync } = context

  const chooseFiles = async (parent?: BrowserWindow | null): Promise<string[]> => {
    const result = await showOpenDialog(context, {
      title: '选择要导入的文件',
      buttonLabel: '导入',
      properties: ['openFile', 'multiSelections']
    }, parent)
    return result.canceled ? [] : result.filePaths
  }

  handle('files:listTree', (_event, projectId: number) => filesRepo.listTree(assertId(projectId)))

  handle('files:createFolder', (_event, projectId: number, parentId: number | null, name: string) =>
    fileStorage.createFolder(
      assertId(projectId),
      parentId === null ? null : assertId(parentId),
      assertString(name, '目录名称')
    )
  )

  handle('files:renameFolder', (_event, folderId: number, name: string) =>
    fileStorage.renameFolder(assertId(folderId), assertString(name, '目录名称'))
  )

  handle('files:deleteFolder', (_event, folderId: number) =>
    fileStorage.deleteFolder(assertId(folderId))
  )

  handle('files:chooseAndImport', async (_event, projectId: number, folderId: number) => {
    assertId(projectId)
    assertId(folderId)
    const paths = await chooseFiles()
    return paths.length ? fileStorage.importFiles(projectId, folderId, paths) : []
  })

  handle(
    'files:importPaths',
    (_event, projectId: number, folderId: number, paths: string[], mode?: string) => {
      const checked = assertOneOf(mode ?? 'strict', ['strict', 'attachment'], '导入方式')
      // attachment 模式允许 folderId <= 0，表示项目的工作附件目录
      if (checked === 'strict') assertId(folderId)
      return fileStorage.importFiles(assertId(projectId), folderId, assertPaths(paths), checked)
    }
  )

  handle('files:chooseLocalPaths', (event) => {
    const parent = event.sender ? BrowserWindow.fromWebContents(event.sender) : null
    return withCaptureDialog(parent, () => chooseFiles(parent))
  })

  handle('files:renameFile', (_event, fileId: number, name: string) =>
    fileStorage.renameFile(assertId(fileId), assertString(name, '文件名'))
  )

  handle('files:batchRename', (_event, fileIds: number[], prefix: string) =>
    fileStorage.batchRename(assertIds(fileIds), assertString(prefix, '文件名前缀'))
  )

  handle('files:moveFiles', (_event, fileIds: number[], targetFolderId: number) =>
    fileStorage.moveFiles(assertIds(fileIds), assertId(targetFolderId))
  )

  handle('files:deleteFiles', (_event, fileIds: number[]) =>
    fileStorage.deleteFiles(assertIds(fileIds))
  )

  handle('files:toggleFavorite', (_event, fileId: number) => {
    const { favorite } = filesRepo.requireFile(assertId(fileId))
    return filesRepo.setFavorite(fileId, !favorite)
  })

  handle(
    'files:setTags',
    (_event, fileIds: number[], tags: string[], mode: 'replace' | 'append') =>
      filesRepo.setFileTags(
        assertIds(fileIds),
        assertStrings(tags, '标签'),
        assertOneOf(mode, ['replace', 'append'], '标签写入方式')
      )
  )

  handle('files:linkCandidates', (_event, fileId: number, keyword: string, page: number) =>
    context.recordsRepo.linkCandidates(assertId(fileId), DAILY_PROJECT_NAME, assertString(keyword, '关键词'), assertId(page))
  )

  handle('files:listFileRecords', (_event, fileId: number) =>
    filesRepo.listFileRecords(assertId(fileId))
  )

  handle('files:setFileRecords', (_event, fileId: number, recordIds: number[]) =>
    filesRepo.setFileRecords(assertId(fileId), assertIds(recordIds))
  )

  const existingPath = (fileId: number): string => {
    const path = fileStorage.resolveAbsolutePath(assertId(fileId))
    if (!existsSync(path)) throw new Error('文件已移走或缺失')
    return path
  }

  handle('files:preview', async (_event, fileId: number) => {
    const result = await fileStorage.preview(assertId(fileId))
    if ('bytes' in result || result.kind === 'text') filesRepo.markOpened(fileId)
    return result
  })

  handle('files:open', async (_event, fileId: number) => {
    const error = await shell.openPath(existingPath(fileId))
    if (error) throw new Error(`无法打开文件：${error}`)
    filesRepo.markOpened(fileId)
  })

  handle('files:reveal', (_event, fileId: number) => shell.showItemInFolder(existingPath(fileId)))

  handle('files:rescan', async (_event, projectId?: number) => {
    // 根目录曾被移除时监听已停止，整体刷新时重新建立
    if (projectId === undefined || projectId === null) return context.startFileSync()
    if (await fileSync.scanProject(assertId(projectId))) context.broadcastDataChanged()
  })
}
