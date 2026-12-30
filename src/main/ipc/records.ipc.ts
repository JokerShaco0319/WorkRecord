import type { WorkRecordFilter, WorkRecordInput } from '@shared/api'
import type { AppContext } from './context'
import { checkRecordInput, resolveProjectId, saveWithAttachments } from './coordination'
import { assertId, assertPaths, handle } from './helpers'

export function registerRecordsIpc(context: AppContext): void {
  const { recordsRepo } = context

  const requireRecord = (recordId: number) => {
    const record = recordsRepo.getById(assertId(recordId))
    if (!record) throw new Error('工作记录不存在')
    return record
  }

  handle('records:get', (_event, id: number) => requireRecord(id))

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

  handle('records:remove', (_event, recordId: number) => recordsRepo.remove(assertId(recordId)))

  handle('records:listLabels', () => recordsRepo.listLabels())

  handle('records:addAttachments', (_event, recordId: number, paths: string[]) => {
    const record = requireRecord(recordId)
    return saveWithAttachments(context, record.projectId, assertPaths(paths), (imported) =>
      recordsRepo.attachFiles(recordId, imported)
    )
  })
}
