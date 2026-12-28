import type { AssetSubtypeInput } from '@shared/api'
import type { AppContext } from './context'
import { assertId, assertString, handle } from './helpers'

export function registerCatalogIpc({ catalogRepo }: AppContext): void {
  handle('catalog:listSubtypes', () => catalogRepo.listSubtypes())

  handle('catalog:saveSubtype', (_event, input: AssetSubtypeInput) =>
    catalogRepo.saveSubtype(input)
  )

  handle('catalog:deleteSubtype', (_event, id: number, replacementId: number) =>
    catalogRepo.deleteSubtype(assertId(id), assertId(replacementId))
  )

  handle('catalog:listFileTags', () => catalogRepo.listFileTags())

  handle('catalog:saveFileTag', (_event, id: number | null, name: string) =>
    catalogRepo.saveFileTag(id === null ? null : assertId(id), assertString(name, '标签名称'))
  )

  handle('catalog:deleteFileTag', (_event, id: number) => catalogRepo.deleteFileTag(assertId(id)))
}
