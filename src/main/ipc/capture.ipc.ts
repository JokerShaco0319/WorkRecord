import type { QuickCaptureInput, WorkRecordItem } from '@shared/api'
import { formatDateKey, formatTimeHm } from '@shared/date'
import { closeCapture, resizeCapture } from '../capture'
import type { AppContext } from './context'
import { resolveProjectId, saveWithAttachments } from './coordination'
import { assertIds, assertPaths, assertString, handle } from './helpers'
import { parseProjectToken } from './quickInput'

export function registerCaptureIpc(context: AppContext): void {
  handle('capture:submit', async (_event, input: QuickCaptureInput): Promise<WorkRecordItem> => {
    const text = assertString(input?.content, '记录内容')
    const explicit = input.projectId != null || Boolean(input.projectName?.trim())
    const parsed = explicit ? { content: text.trim() } : parseProjectToken(text)
    if (!parsed.content) throw new Error('记录内容不能为空')

    const paths = assertPaths(input.attachmentPaths ?? [])
    const ids = assertIds(input.fileIds ?? [])
    const projectId = await resolveProjectId(context, {
      projectId: input.projectId,
      projectName: explicit ? input.projectName : parsed.projectName
    })
    const now = new Date()
    const record = await saveWithAttachments(context, projectId, paths, (imported) =>
      context.recordsRepo.create({
        projectId,
        date: formatDateKey(now),
        time: formatTimeHm(now),
        kind: input.kind,
        progress: input.progress,
        content: parsed.content,
        fileIds: [...ids, ...imported]
      })
    )
    context.broadcastDataChanged()
    closeCapture()
    return record
  })

  handle('capture:close', () => closeCapture())

  handle('capture:resize', (_event, height: number) => {
    if (Number.isFinite(height)) resizeCapture(height)
  })
}
