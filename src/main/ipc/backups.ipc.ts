import type { AppContext } from './context'
import { assertString, handle } from './helpers'

export function registerBackupsIpc({ backupsRepo }: AppContext): void {
  handle('backups:list', () => backupsRepo.list())

  handle('backups:create', () => backupsRepo.create('manual'))

  handle('backups:restore', (_event, fileName: string) =>
    backupsRepo.restore(assertString(fileName, '备份文件名'))
  )
}
