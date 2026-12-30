import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { SecurityStatus } from '@shared/api'
import type { DbManager } from '../db/connection'
import { DEFAULT_SETTINGS, type SettingsRepo } from '../db/repos/settingsRepo'
import { decryptPayload, deriveKeyPbkdf2, encryptPayload, PBKDF2_ITERATIONS } from './crypto'

const KDF = 'pbkdf2-sha256'
const VERIFIER_CHECK = 'workrecord-v2'
const MIN_PASSWORD_LENGTH = 8
const DEFAULT_TIMER_INTERVAL_MS = 5000
export const LOCKED_MESSAGE = '资产管理已锁定，请先解锁'

export interface SecuritySessionOptions {
  now?: () => number
  timerIntervalMs?: number
}

type Schedule = (fn: () => void, ms: number) => ReturnType<typeof setTimeout>

const defaultSchedule: Schedule = (fn, ms) => {
  const timer = setTimeout(fn, ms)
  timer.unref?.()
  return timer
}

interface SecurityConfig {
  salt: Buffer
  iterations: number
  verifier: { ivB64: string; tagB64: string; dataB64: string }
}

/** 需要随主密码重加密的密文列 */
const ENCRYPTED_COLUMNS = [
  { table: 'assets', prefix: 'payload' },
  { table: 'asset_relations', prefix: 'label' }
] as const

export class SecuritySession {
  onLocked?: () => void

  private key: Buffer | null = null
  private salt: Buffer | null = null
  private lastActivity = 0
  private clipboardVersion = 0
  private timer: ReturnType<typeof setInterval> | null = null
  private readonly now: () => number
  private readonly timerIntervalMs: number

  constructor(
    private readonly dbManager: DbManager,
    private readonly settingsRepo: SettingsRepo,
    options: SecuritySessionOptions = {}
  ) {
    this.now = options.now ?? Date.now
    this.timerIntervalMs = options.timerIntervalMs ?? DEFAULT_TIMER_INTERVAL_MS
  }

  status(): SecurityStatus {
    this.checkIdle()
    return { configured: this.readConfig() !== null, unlocked: this.key !== null }
  }

  setup(password: string): SecurityStatus {
    this.checkPassword(password)
    const salt = randomBytes(16)
    const key = deriveKeyPbkdf2(password, salt)
    this.dbManager.transaction((db) => {
      if (this.readConfig()) throw new Error('主密码已设置')
      this.writeConfig(db, key, salt)
    })
    this.adopt(key, salt)
    return this.status()
  }

  unlock(password: string): boolean {
    const config = this.readConfig()
    if (!config) return false
    const key = this.verify(config, password)
    if (!key) return false
    this.adopt(key, config.salt)
    return true
  }

  lock(): void {
    if (!this.key) return
    this.key.fill(0)
    this.key = null
    this.salt = null
    this.onLocked?.()
  }

  /** 返回当前会话密钥；已锁定或空闲超时时抛错 */
  requireKey(): Buffer {
    this.checkIdle()
    if (!this.key) throw new Error(LOCKED_MESSAGE)
    return this.key
  }

  requireSalt(): Buffer {
    this.requireKey()
    return this.salt as Buffer
  }

  changePassword(currentPassword: string, nextPassword: string): void {
    this.checkPassword(nextPassword)
    const salt = randomBytes(16)
    const key = deriveKeyPbkdf2(nextPassword, salt)
    this.dbManager.transaction((db) => {
      const config = this.readConfig()
      if (!config) throw new Error('尚未设置主密码')
      const oldKey = this.verify(config, currentPassword)
      if (!oldKey) throw new Error('当前密码不正确')
      for (const { table, prefix } of ENCRYPTED_COLUMNS) {
        this.reencrypt(db, table, prefix, oldKey, key)
      }
      this.writeConfig(db, key, salt)
    })
    // 事务提交后才切换内存中的密钥
    this.adopt(key, salt)
  }

  /** 先判定超时再续期，避免休眠唤醒后的首个事件让会话复活 */
  touchActivity(): void {
    this.checkIdle()
    if (this.key) this.lastActivity = this.now()
  }

  checkIdle(): void {
    if (!this.key) return
    // 数据库已关闭（例如恢复备份中）时无法读取设置，直接锁定
    if (!this.dbManager.isOpen()) {
      this.lock()
      return
    }
    // 每次解密前都会检查，只读取所需的单个键
    const lockSeconds = this.settingsRepo.get('lockSeconds', DEFAULT_SETTINGS.lockSeconds)
    if (lockSeconds > 0 && this.now() - this.lastActivity >= lockSeconds * 1000) this.lock()
  }

  startIdleMonitor(): void {
    this.stopIdleMonitor()
    this.timer = setInterval(() => this.checkIdle(), this.timerIntervalMs)
    this.timer.unref?.()
  }

  stopIdleMonitor(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** 到期时仅当剪贴板仍是本次写入的内容才清空；剪贴板读写可以是异步的 */
  copyWithExpiry(
    text: string,
    writeClipboard: (t: string) => unknown,
    readClipboard: () => string | Promise<string>,
    schedule: Schedule = defaultSchedule
  ): { expirySeconds: number } {
    this.requireKey()
    const expirySeconds = this.settingsRepo.getAll().clipboardExpirySeconds
    writeClipboard(text)
    const version = ++this.clipboardVersion
    if (expirySeconds > 0) {
      const clear = (current: string): void => {
        if (version === this.clipboardVersion && current === text) writeClipboard('')
      }
      schedule(() => {
        const current = readClipboard()
        if (typeof current === 'string') clear(current)
        else void current.then(clear).catch(() => undefined)
      }, expirySeconds * 1000)
    }
    return { expirySeconds }
  }

  private adopt(key: Buffer, salt: Buffer): void {
    this.key?.fill(0)
    this.key = key
    this.salt = salt
    this.lastActivity = this.now()
  }

  private checkPassword(password: string): void {
    if (password.length < MIN_PASSWORD_LENGTH) {
      throw new Error(`主密码至少 ${MIN_PASSWORD_LENGTH} 位`)
    }
  }

  private readConfig(): SecurityConfig | null {
    const row = this.dbManager.db.prepare('SELECT * FROM security_config WHERE id = 1').get()
    if (!row) return null
    if (row.kdf !== KDF) throw new Error('不支持的密钥派生算法')
    return {
      salt: Buffer.from(String(row.salt_b64), 'base64'),
      iterations: Number(row.iterations),
      verifier: {
        ivB64: String(row.verifier_iv_b64),
        tagB64: String(row.verifier_tag_b64),
        dataB64: String(row.verifier_data_b64)
      }
    }
  }

  private verify(config: SecurityConfig, password: string): Buffer | null {
    const key = deriveKeyPbkdf2(password, config.salt, config.iterations)
    try {
      const { check } = decryptPayload<{ check: string }>(key, config.verifier)
      return check === VERIFIER_CHECK ? key : null
    } catch {
      return null
    }
  }

  private writeConfig(db: DatabaseSync, key: Buffer, salt: Buffer): void {
    const verifier = encryptPayload(key, { check: VERIFIER_CHECK })
    db.prepare(
      `INSERT OR REPLACE INTO security_config
         (id, kdf, salt_b64, iterations, verifier_iv_b64, verifier_tag_b64, verifier_data_b64, updated_at)
       VALUES(1, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      KDF,
      salt.toString('base64'),
      PBKDF2_ITERATIONS,
      verifier.ivB64,
      verifier.tagB64,
      verifier.dataB64,
      new Date().toISOString()
    )
  }

  private reencrypt(
    db: DatabaseSync,
    table: string,
    prefix: string,
    oldKey: Buffer,
    newKey: Buffer
  ): void {
    const rows = db
      .prepare(
        `SELECT id, ${prefix}_iv_b64 AS ivB64, ${prefix}_tag_b64 AS tagB64, ${prefix}_data_b64 AS dataB64
         FROM ${table}`
      )
      .all()
    const update = db.prepare(
      `UPDATE ${table} SET ${prefix}_iv_b64 = ?, ${prefix}_tag_b64 = ?, ${prefix}_data_b64 = ? WHERE id = ?`
    )
    for (const row of rows) {
      let value: unknown
      try {
        value = decryptPayload(oldKey, {
          ivB64: String(row.ivB64),
          tagB64: String(row.tagB64),
          dataB64: String(row.dataB64)
        })
      } catch {
        throw new Error('资产数据解密失败，主密码未修改')
      }
      const next = encryptPayload(newKey, value)
      update.run(next.ivB64, next.tagB64, next.dataB64, Number(row.id))
    }
  }
}
