import { app, shell } from 'electron'
import type { AppSettings } from '@shared/api'
import { invalidateUpdateCache } from '../update'
import type { AppContext } from './context'
import { ensureProjectDirs } from './coordination'
import { assertOneOf, assertString, chooseDirectory, handle } from './helpers'

function assertInteger(value: unknown, max: number, label: string): number {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > max) {
    throw new Error(`${label}需为 0 到 ${max} 之间的整数`)
  }
  return value as number
}

function assertBoolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${label}无效`)
  return value
}

/** 逐项校验；fileRoot 只能经 changeFileRoot 修改，因此不在列表中 */
const VALIDATORS: { [K in Exclude<keyof AppSettings, 'fileRoot'>]: (value: unknown) => AppSettings[K] } =
  {
    theme: (v) => assertOneOf(v, ['light', 'dark'], '主题'),
    lockSeconds: (v) => assertInteger(v, 86400, '自动锁定时间'),
    clipboardExpirySeconds: (v) => assertInteger(v, 3600, '剪贴板清除时间'),
    shortcutSearch: (v) => assertString(v, '搜索快捷键'),
    shortcutQuickCapture: (v) => assertString(v, '快速记录快捷键'),
    autoArchiveTodos: (v) => assertBoolean(v, '待办自动归档'),
    backupReminderEnabled: (v) => assertBoolean(v, '备份提醒开关'),
    backupReminderTime: (v) => {
      const time = assertString(v, '提醒时间')
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('提醒时间格式应为 HH:mm')
      return time
    },
    updateCheckEnabled: (v) => assertBoolean(v, '自动检查更新开关'),
    updateSource: (v) => assertOneOf(v, ['auto', 'github', 'gitcode'], '更新源'),
    launchAtLogin: (v) => assertBoolean(v, '开机启动开关')
  }

export function registerSettingsIpc(context: AppContext): void {
  const { settingsRepo, projectsRepo, fileStorage, fileSync, securitySession } = context

  handle('settings:get', () => settingsRepo.getAll())

  handle('settings:update', (_event, patch: Partial<AppSettings>) => {
    const checked = Object.fromEntries(
      Object.entries(VALIDATORS)
        .map(([key, validate]) => [key, patch?.[key as keyof AppSettings], validate] as const)
        .filter(([, value]) => value !== undefined)
        .map(([key, value, validate]) => [key, validate(value)])
    ) as Partial<AppSettings>
    const current = settingsRepo.getAll()
    const changed = <K extends keyof AppSettings>(key: K): boolean =>
      checked[key] !== undefined && checked[key] !== current[key]

    // 快捷键注册最容易失败，放在最前面，失败时任何设置都不落库
    if (changed('shortcutQuickCapture')) {
      context.rebindGlobalShortcuts(checked.shortcutQuickCapture)
    }
    if (changed('launchAtLogin')) {
      app.setLoginItemSettings({ openAtLogin: checked.launchAtLogin, args: ['--hidden'] })
    }
    // 按原超时设置续期，避免调短时长后立即锁定
    if (changed('lockSeconds')) securitySession.touchActivity()
    if (changed('updateSource') || changed('updateCheckEnabled')) invalidateUpdateCache()
    return settingsRepo.patch(checked)
  })

  handle('settings:chooseFileRoot', () => chooseDirectory(context, '选择实体文件存储目录'))

  handle('settings:changeFileRoot', async (_event, newRoot: string, mode: string) => {
    const checkedMode = assertOneOf(mode, ['switch-only', 'move-files'], '切换方式')
    const root = assertString(newRoot, '目录')
    // Windows 上监听中的目录可能无法移动
    fileSync.stop()
    try {
      await fileStorage.changeFileRoot(root, checkedMode)
      for (const project of projectsRepo.list()) {
        await ensureProjectDirs(context, project).catch((err) => {
          console.error(`无法为项目「${project.name}」创建目录：`, err)
        })
      }
    } finally {
      // 失败时仍按原目录恢复监听
      await context.startFileSync()
    }
    context.broadcastDataChanged()
    return settingsRepo.getAll()
  })

  handle('settings:openDbFolder', () => shell.showItemInFolder(context.dbPath))

  handle('settings:openFileRoot', async () => {
    const { fileRoot } = settingsRepo.getAll()
    if (!fileRoot) throw new Error('尚未配置实体文件存储目录')
    const error = await shell.openPath(fileRoot)
    if (error) throw new Error(`无法打开目录：${error}`)
  })
}
