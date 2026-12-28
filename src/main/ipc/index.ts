import { registerAssetsIpc } from './assets.ipc'
import { registerBackupsIpc } from './backups.ipc'
import { registerBootstrapIpc } from './bootstrap.ipc'
import { registerCaptureIpc } from './capture.ipc'
import { registerCatalogIpc } from './catalog.ipc'
import type { AppContext } from './context'
import { registerFilesIpc } from './files.ipc'
import { registerMigrationIpc } from './migration.ipc'
import { registerProjectsIpc } from './projects.ipc'
import { registerRecordsIpc } from './records.ipc'
import { registerReportsIpc } from './reports.ipc'
import { registerSearchIpc } from './search.ipc'
import { registerSecurityIpc } from './security.ipc'
import { registerSettingsIpc } from './settings.ipc'
import { registerSystemIpc } from './system.ipc'
import { registerTodosIpc } from './todos.ipc'

export { createAppContext, type AppContext } from './context'

export function registerIpc(context: AppContext): void {
  for (const register of [
    registerBootstrapIpc,
    registerMigrationIpc,
    registerProjectsIpc,
    registerRecordsIpc,
    registerTodosIpc,
    registerFilesIpc,
    registerCatalogIpc,
    registerSecurityIpc,
    registerAssetsIpc,
    registerReportsIpc,
    registerSearchIpc,
    registerBackupsIpc,
    registerSettingsIpc,
    registerSystemIpc,
    registerCaptureIpc
  ]) {
    register(context)
  }
}
