import { createStartMenuShortcut } from '../shortcut'
import {
  bootstrapUpdate,
  cancelDownload,
  checkForUpdate,
  dismissVersion,
  downloadUpdate,
  installUpdate,
  openUpdateUrl
} from '../update'
import type { AppContext } from './context'
import { handle } from './helpers'

/** 自动更新与系统快捷方式 */
export function registerSystemIpc({ settingsRepo, legacyConfigPath }: AppContext): void {
  handle('update:bootstrap', () => bootstrapUpdate(settingsRepo, legacyConfigPath))

  handle('update:check', (_event, manual?: boolean) =>
    checkForUpdate(settingsRepo, Boolean(manual))
  )

  handle('update:dismiss', (_event, version: string) => {
    if (!/^\d+\.\d+\.\d+/.test(version)) throw new Error(`非法的版本号：${version}`)
    dismissVersion(settingsRepo, version)
  })

  handle('update:open', (_event, url: string) => openUpdateUrl(url))

  handle('update:download', (event, url: string, sha256: string | null) =>
    downloadUpdate(url, sha256, (progress) => {
      if (!event.sender.isDestroyed()) event.sender.send('update:progress', progress)
    })
  )

  handle('update:install', (_event, filePath: string) => installUpdate(filePath))

  handle('update:cancel', () => cancelDownload())

  handle('shortcut:createStartMenu', () => createStartMenuShortcut())
}
