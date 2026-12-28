import type { MigrationOptions } from '@shared/api'
import type { AppContext } from './context'
import { readLegacyVaultPath } from './coordination'
import { chooseDirectory, handle } from './helpers'

export function registerMigrationIpc(context: AppContext): void {
  const { legacyImporter, settingsRepo } = context

  handle('migration:detectLegacy', async (_event, customPath?: string) => {
    const path = customPath || (await readLegacyVaultPath(context))
    return path ? legacyImporter.detectLegacy(path) : null
  })

  handle('migration:chooseLegacyDir', () => chooseDirectory(context, '选择旧版工作库目录'))

  handle('migration:start', async (event, options: MigrationOptions) => {
    // 旧配置里的版本号会被写回，保留当前值以免下次启动重复弹更新说明
    const seenVersion = settingsRepo.get<string | null>('lastSeenVersion', null)
    context.fileSync.stop()
    try {
      const result = await legacyImporter.migrate(options, (progress) => {
        if (!event.sender.isDestroyed()) event.sender.send('migration:progress', progress)
      })
      if (seenVersion) settingsRepo.set('lastSeenVersion', seenVersion)
      return result
    } finally {
      await context.startFileSync()
      context.broadcastDataChanged()
    }
  })

  handle('migration:skip', () => {
    if (settingsRepo.get('migrationState', null) !== 'done') {
      settingsRepo.set('migrationState', 'skipped')
    }
  })
}
