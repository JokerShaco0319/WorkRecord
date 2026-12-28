import type { BootstrapState, LegacyDetection } from '@shared/api'
import type { AppContext } from './context'
import { readLegacyVaultPath } from './coordination'
import { handle } from './helpers'

async function pendingLegacy(context: AppContext): Promise<LegacyDetection | null> {
  const state = context.settingsRepo.get('migrationState', null)
  if (state === 'done' || state === 'skipped') return null
  const vaultPath = await readLegacyVaultPath(context)
  if (!vaultPath) return null
  try {
    return await context.legacyImporter.detectLegacy(vaultPath)
  } catch (err) {
    // 旧库损坏或无权访问时不应阻塞启动
    console.error('检测旧版工作库失败：', err)
    return null
  }
}

export function registerBootstrapIpc(context: AppContext): void {
  handle('bootstrap:init', async (): Promise<BootstrapState> => {
    const legacyDetection = await pendingLegacy(context)
    const settings = context.settingsRepo.getAll()
    return {
      fileRoot: settings.fileRoot,
      dbPath: context.dbPath,
      needsFileRoot: !settings.fileRoot,
      legacyDetection,
      settings
    }
  })
}
