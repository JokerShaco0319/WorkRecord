import { readFile, writeFile } from 'node:fs/promises'
import type {
  AssetInput,
  AssetRelationInput,
  WrencBundle,
  WrencConflictAction,
  WrencInspectResult
} from '@shared/api'
import type { AppContext } from './context'
import { assertId, assertIds, handle, showOpenDialog, showSaveDialog } from './helpers'

const WRENC_FILTERS = [{ name: 'WorkRecord 加密文档', extensions: ['wrenc'] }]

export function registerAssetsIpc(context: AppContext): void {
  const { assetsRepo, projectsRepo, securitySession } = context

  handle('assets:listByProject', (_event, projectId: number) =>
    assetsRepo.listByProject(assertId(projectId))
  )

  handle('assets:setPinned', (_event, projectId: number, assetId: number, pinned: boolean) =>
    assetsRepo.setPinned(assertId(projectId), assertId(assetId), pinned)
  )

  handle('assets:save', (_event, projectId: number, input: AssetInput) =>
    assetsRepo.save(assertId(projectId), input)
  )

  handle('assets:remove', (_event, projectId: number, assetId: number) => assetsRepo.remove(assertId(projectId), assertId(assetId)))

  handle('assets:moveNodes', (_event, projectId: number, moves: { id: number; x: number; y: number }[]) =>
    assetsRepo.moveNodes(assertId(projectId), moves)
  )

  handle('assets:saveRelation', (_event, projectId: number, input: AssetRelationInput) =>
    assetsRepo.saveRelation(assertId(projectId), input)
  )

  handle('assets:removeRelation', (_event, projectId: number, relationId: number) =>
    assetsRepo.removeRelation(assertId(projectId), assertId(relationId))
  )

  handle('assets:exportWrenc', async (_event, projectId: number, assetIds: number[]) => {
    const bytes = assetsRepo.exportWrenc(assertId(projectId), assertIds(assetIds))
    const name = projectsRepo.getById(projectId)!.name.replace(/[\\/:*?"<>|]/g, '_')
    const result = await showSaveDialog(context, {
      title: '导出加密文档',
      defaultPath: `${name}.wrenc`,
      filters: WRENC_FILTERS
    })
    if (result.canceled || !result.filePath) return { savedPath: null }
    await writeFile(result.filePath, bytes)
    return { savedPath: result.filePath }
  })

  handle(
    'assets:inspectWrenc',
    async (_event, filePath?: string, password?: string): Promise<WrencInspectResult | null> => {
      // 锁定时直接报错，避免选完文件才提示
      securitySession.requireKey()
      let path = filePath
      if (!path) {
        const result = await showOpenDialog(context, {
          title: '选择加密文档',
          properties: ['openFile'],
          filters: WRENC_FILTERS
        })
        if (result.canceled || !result.filePaths.length) return null
        path = result.filePaths[0]
      }
      return assetsRepo.inspectWrenc(await readFile(path), password, path)
    }
  )

  handle(
    'assets:importWrenc',
    (
      _event,
      projectId: number,
      bundle: WrencBundle,
      actions: Record<number, WrencConflictAction>
    ) => assetsRepo.importWrenc(assertId(projectId), bundle, actions ?? {})
  )
}
