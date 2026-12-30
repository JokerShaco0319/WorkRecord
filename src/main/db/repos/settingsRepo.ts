import type { AppSettings } from '@shared/api'
import type { DbManager } from '../connection'

/** 不暴露给渲染进程的内部状态键 */
export interface InternalSettings {
  migrationState: 'done' | 'skipped' | null
  lastBackupReminderDate: string | null
  lastReminderDate: string | null
  lastSeenVersion: string | null
  skippedVersion: string | null
  lastUpdateCheck: string | null
}

export type SettingKey = keyof AppSettings | keyof InternalSettings

export const DEFAULT_SETTINGS: Readonly<AppSettings> = {
  theme: 'light',
  fileRoot: null,
  lockSeconds: 300,
  clipboardExpirySeconds: 20,
  shortcutSearch: 'Ctrl+K',
  shortcutQuickCapture: 'Ctrl+Shift+Space',
  autoArchiveTodos: false,
  backupReminderEnabled: true,
  backupReminderTime: '18:00',
  updateCheckEnabled: true,
  updateSource: 'auto',
  launchAtLogin: false
}

export class SettingsRepo {
  constructor(private readonly dbManager: DbManager) {}

  getAll(): AppSettings {
    const result: Record<string, unknown> = {}
    for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
      const value = this.get<unknown>(key as keyof AppSettings, fallback)
      // fileRoot 默认值为 null，其余项要求类型与默认值一致
      const valid =
        fallback === null ? value === null || typeof value === 'string' : typeof value === typeof fallback
      result[key] = valid ? value : fallback
    }
    return result as unknown as AppSettings
  }

  get<T>(key: SettingKey, fallback: T): T {
    const row = this.dbManager.db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(key)
    if (!row) return fallback
    try {
      return JSON.parse(String(row.value_json)) as T
    } catch {
      return fallback
    }
  }

  /** value 为 undefined 时删除该键 */
  set(key: SettingKey, value: unknown): void {
    if (value === undefined) {
      this.dbManager.db.prepare('DELETE FROM app_settings WHERE key = ?').run(key)
      return
    }
    this.dbManager.db
      .prepare(
        `INSERT INTO app_settings(key, value_json, updated_at) VALUES(?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
      )
      .run(key, JSON.stringify(value), new Date().toISOString())
  }

  patch(partial: Partial<AppSettings>): AppSettings {
    this.dbManager.transaction(() => {
      for (const [key, value] of Object.entries(partial)) {
        if (value !== undefined && key in DEFAULT_SETTINGS) this.set(key as keyof AppSettings, value)
      }
    })
    return this.getAll()
  }
}
