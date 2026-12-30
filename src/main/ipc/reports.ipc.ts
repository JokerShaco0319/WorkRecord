import { writeFile } from 'node:fs/promises'
import type { ReportKind, ReportOptions } from '@shared/api'
import type { AppContext } from './context'
import { assertString, handle, showSaveDialog } from './helpers'

export function registerReportsIpc(context: AppContext): void {
  const { reportsRepo } = context

  handle('reports:get', (_event, kind: ReportKind, anchorDate: string) =>
    reportsRepo.get(kind, anchorDate)
  )

  handle('reports:generate', (_event, kind: ReportKind, anchorDate: string, options?: ReportOptions) =>
    reportsRepo.generate(kind, anchorDate, options)
  )

  handle(
    'reports:saveDraft',
    (_event, kind: ReportKind, periodStart: string, autoText: string, extraText: string) =>
      reportsRepo.saveDraft(
        kind,
        periodStart,
        assertString(autoText, '汇总正文'),
        assertString(extraText, '补充内容')
      )
  )

  handle(
    'reports:exportMarkdown',
    async (_event, title: string, defaultFileName: string, content: string) => {
      const text = assertString(content, '导出内容')
      const result = await showSaveDialog(context, {
        title: assertString(title, '标题'),
        defaultPath: assertString(defaultFileName, '文件名').replace(/[\\/:*?"<>|]/g, '_'),
        filters: [{ name: 'Markdown', extensions: ['md'] }]
      })
      if (result.canceled || !result.filePath) return false
      await writeFile(result.filePath, text, 'utf-8')
      return true
    }
  )

  handle('reports:activeDates', (_event, month: string) => reportsRepo.listActiveDates(month))
}
