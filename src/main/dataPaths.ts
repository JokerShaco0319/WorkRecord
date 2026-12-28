import { join, resolve } from 'node:path'

export interface DataPathOptions {
  env: NodeJS.ProcessEnv
  isPackaged: boolean
  appData: string
  localAppData: string
}

export interface DataPaths {
  userData: string
  sessionData: string
  updates: string
  crashDumps: string
}

export interface DatabasePaths {
  dbPath: string
  backupsDir: string
}

/**
 * 托管数据库位于 `<userData>/data/`；便携版的 userData 本身就是 `<exe>/data`，不再嵌套一层。
 * 入参用实际生效的 userData，开发态与目录回退时同样适用。
 */
export function resolveDatabasePaths(userData: string, env: NodeJS.ProcessEnv): DatabasePaths {
  const portable = env.PORTABLE_EXECUTABLE_DIR
  const dataDir =
    portable && resolve(userData) === resolve(portable, 'data') ? userData : join(userData, 'data')
  return { dbPath: join(dataDir, 'workrecord.db'), backupsDir: join(dataDir, 'backups') }
}

/**
 * 安装版把配置放在 %APPDATA%，缓存/更新包放在 %LOCALAPPDATA%，避免应用更新或卸载时丢失；
 * 便携版继续使用 exe 旁的 data 目录，保持便携性；开发态沿用系统默认位置。
 */
export function resolveDataPaths(options: DataPathOptions): DataPaths | null {
  const override = options.env.WORKRECORD_USER_DATA
  if (override) {
    return {
      userData: override,
      sessionData: override,
      updates: join(override, 'updates'),
      crashDumps: join(override, 'crash')
    }
  }

  const portable = options.env.PORTABLE_EXECUTABLE_DIR
  if (portable) {
    const dir = join(portable, 'data')
    return {
      userData: dir,
      sessionData: dir,
      updates: join(dir, 'updates'),
      crashDumps: join(dir, 'crash')
    }
  }

  if (!options.isPackaged) return null

  const userData = join(options.appData, 'WorkRecord')
  const local = join(options.localAppData, 'WorkRecord')
  return {
    userData,
    sessionData: join(local, 'session'),
    updates: join(local, 'updates'),
    crashDumps: join(local, 'crash')
  }
}
