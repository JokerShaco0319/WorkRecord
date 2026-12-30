import { BrowserWindow, shell } from 'electron'
import { DbManager } from '../db/connection'
import { AssetsRepo } from '../db/repos/assetsRepo'
import { BackupsRepo } from '../db/repos/backupsRepo'
import { CatalogRepo } from '../db/repos/catalogRepo'
import { FilesRepo } from '../db/repos/filesRepo'
import { ProjectsRepo } from '../db/repos/projectsRepo'
import { RecordsRepo } from '../db/repos/recordsRepo'
import { ReportsRepo } from '../db/repos/reportsRepo'
import { SearchRepo } from '../db/repos/searchRepo'
import { SettingsRepo } from '../db/repos/settingsRepo'
import { TodosRepo } from '../db/repos/todosRepo'
import { FileStorageService } from '../files/fileStorage'
import { FileSyncService } from '../files/fileSync'
import { LegacyImporter } from '../migration/legacyImporter'
import { SecuritySession } from '../security/session'
import { createShortcutBinder } from '../shortcut'
import { invalidateUpdateCache } from '../update'

export interface AppContextOptions {
  dbPath: string
  backupsDir: string
  /** 旧版 0.4.x 的 userData/config.json */
  legacyConfigPath: string
  getMainWindow: () => BrowserWindow | null
  onQuickCapture: () => void
}

/** 打开托管数据库并组装全部主进程服务 */
export function createAppContext(options: AppContextOptions) {
  const dbManager = new DbManager()
  dbManager.open(options.dbPath)

  const recordsRepo = new RecordsRepo(dbManager)
  recordsRepo.purgeExpired()
  const cleanup = setInterval(() => {
    try {
      if (dbManager.isOpen()) recordsRepo.purgeExpired()
    } catch (error) {
      console.error('回收站清理失败', error)
    }
  }, 3600000)
  cleanup.unref()
  const settingsRepo = new SettingsRepo(dbManager)
  const projectsRepo = new ProjectsRepo(dbManager)
  const securitySession = new SecuritySession(dbManager, settingsRepo)
  const fileSync = new FileSyncService(dbManager)

  const broadcast = (channel: string): void => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(channel)
    }
  }
  const broadcastDataChanged = (): void => broadcast('data:changed')
  const broadcastSecurityLocked = (): void => broadcast('security:locked')

  fileSync.onChanged = broadcastDataChanged
  securitySession.onLocked = broadcastSecurityLocked
  securitySession.startIdleMonitor()

  const bindShortcut = createShortcutBinder(options.onQuickCapture)
  /** 省略参数时按已保存的设置绑定；失败时保留原快捷键并抛错 */
  const rebindGlobalShortcuts = (newQuickCaptureShortcut?: string): void =>
    bindShortcut(newQuickCaptureShortcut ?? settingsRepo.getAll().shortcutQuickCapture)

  /** 按当前 fileRoot 重新监听目录，并补扫监听中断期间的变化；目录不可用时只记录日志 */
  const startFileSync = async (): Promise<void> => {
    fileSync.stop()
    const { fileRoot } = settingsRepo.getAll()
    if (!fileRoot) return
    try {
      fileSync.start(fileRoot)
    } catch (err) {
      console.error('无法监听实体文件目录：', err)
    }
    try {
      if (await fileSync.scanAll()) broadcastDataChanged()
    } catch (err) {
      console.error('扫描实体文件目录失败：', err)
    }
  }

  const backupsRepo = new BackupsRepo(dbManager, options.backupsDir, {
    onBeforeClose: () => {
      fileSync.stop()
      // 旧快照的主密码可能不同
      securitySession.lock()
    },
    onAfterRestore: async () => {
      invalidateUpdateCache()
      try {
        rebindGlobalShortcuts()
      } catch (err) {
        console.error(err)
      }
      await startFileSync()
      broadcastDataChanged()
    }
  })

  return {
    dbPath: options.dbPath,
    backupsDir: options.backupsDir,
    legacyConfigPath: options.legacyConfigPath,
    getMainWindow: options.getMainWindow,
    dbManager,
    settingsRepo,
    projectsRepo,
    recordsRepo,
    todosRepo: new TodosRepo(dbManager),
    reportsRepo: new ReportsRepo(dbManager),
    catalogRepo: new CatalogRepo(dbManager),
    searchRepo: new SearchRepo(dbManager),
    filesRepo: new FilesRepo(dbManager),
    fileStorage: new FileStorageService(dbManager, {
      trashItem: (path) => shell.trashItem(path)
    }),
    fileSync,
    securitySession,
    assetsRepo: new AssetsRepo(dbManager, securitySession),
    backupsRepo,
    legacyImporter: new LegacyImporter(dbManager, securitySession, {
      legacyConfigPath: options.legacyConfigPath
    }),
    broadcastDataChanged,
    broadcastSecurityLocked,
    rebindGlobalShortcuts,
    startFileSync,
    dispose(): void {
      fileSync.stop()
      securitySession.stopIdleMonitor()
      securitySession.lock()
      clearInterval(cleanup)
      dbManager.close()
    }
  }
}

export type AppContext = ReturnType<typeof createAppContext>
