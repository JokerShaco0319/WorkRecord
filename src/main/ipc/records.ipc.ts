import { LabelsRepo } from '../db/repos/labelsRepo'
import type { LabelSettings, TrashKey, WorkRecordFilter, WorkRecordInput } from '@shared/api'
import type { AppContext } from './context'
import { checkRecordInput, resolveProjectId, saveWithAttachments } from './coordination'
import { assertId, assertIds, assertPaths, handle } from './helpers'

export function registerRecordsIpc(context: AppContext): void {
  const { recordsRepo } = context

  const requireRecord = (recordId: number) => {
    if (recordsRepo.inTrash(assertId(recordId))) {
      throw new Error('记录已移至回收站，可在工作台的回收站中恢复')
    }
    const record = recordsRepo.getById(assertId(recordId))
    if (!record) throw new Error('工作记录不存在')
    return record
  }

  handle('records:get', (_event, id: number) => requireRecord(id))

  handle('records:history', (_event, filter: WorkRecordFilter & { month?: string }) =>
    recordsRepo.history({ ...filter, projectId: assertId(filter.projectId) })
  )

  handle('records:list', (_event, filter?: WorkRecordFilter) => recordsRepo.list(filter))

  handle('records:create', async (_event, input: WorkRecordInput) => {
    checkRecordInput(input)
    const paths = assertPaths(input.attachmentPaths ?? [])
    const projectId = await resolveProjectId(context, input)
    return saveWithAttachments(context, projectId, paths, (imported) =>
      recordsRepo.create({
        ...input,
        projectId,
        projectName: undefined,
        fileIds: [...(input.fileIds ?? []), ...imported]
      })
    )
  })

  handle('records:update', async (_event, recordId: number, input: WorkRecordInput) => {
    const current = requireRecord(recordId)
    checkRecordInput(input)
    const paths = assertPaths(input.attachmentPaths ?? [])
    const projectId = await resolveProjectId(context, input)
    return saveWithAttachments(context, projectId, paths, (imported) =>
      recordsRepo.update(recordId, {
        ...input,
        projectId,
        projectName: undefined,
        // 省略 fileIds 且没有新附件时保持原有关联
        fileIds:
          imported.length > 0
            ? [...(input.fileIds ?? current.files.map((file) => file.id)), ...imported]
            : input.fileIds
      })
    )
  })

  function checkKey(key: TrashKey): TrashKey {
    return { id: assertId(key.id), deletedAt: assertId(key.deletedAt) }
  }

  handle('records:trash', () => recordsRepo.trash())
  handle('records:restore', (_event, key: TrashKey) => recordsRepo.restore(checkKey(key)))
  handle('records:purge', (_event, keys: TrashKey[]) => recordsRepo.purge(keys.map(checkKey)))
  handle('records:remove', (_event, recordId: number) => recordsRepo.remove(assertId(recordId)))

  const labels = new LabelsRepo(context.dbManager)
  handle('records:labelStats', () => labels.list())
  handle('records:saveLabel', (_event, id: number | null, settings: LabelSettings) =>
    labels.save(id === null ? null : assertId(id), settings))
  handle('records:mergeLabel', (_event, id: number, target: number) =>
    labels.merge(assertId(id), assertId(target)))
  handle('records:cleanLabels', (_event, ids: number[]) => labels.clean(assertIds(ids)))
  handle('records:listLabels', () => recordsRepo.listLabels())

  handle('records:addAttachments', (_event, recordId: number, paths: string[]) => {
    const record = requireRecord(recordId)
    return saveWithAttachments(context, record.projectId, assertPaths(paths), (imported) =>
      recordsRepo.attachFiles(recordId, imported)
    )
  })
}
