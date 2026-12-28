import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes } from 'node:crypto'
import type { WrencBundle, WrencEntry } from '@shared/api'

export const PBKDF2_ITERATIONS = 600_000

const ALGORITHM = 'aes-256-gcm'
const MAGIC = Buffer.from('WR01', 'ascii')
const SALT_LENGTH = 16
const IV_LENGTH = 12
const TAG_LENGTH = 16
const HEADER_LENGTH = MAGIC.length + SALT_LENGTH + IV_LENGTH

export interface EncryptedPayload {
  ivB64: string
  tagB64: string
  dataB64: string
}

/** 当前会话密钥与文档盐值不匹配，需要用户提供导出时的密码 */
export class WrencPasswordRequiredError extends Error {
  constructor() {
    super('请输入导出该文档时使用的密码')
    this.name = 'WrencPasswordRequiredError'
  }
}

export function deriveKeyPbkdf2(password: string, salt: Buffer, iterations = PBKDF2_ITERATIONS): Buffer {
  return pbkdf2Sync(password, salt, iterations, 32, 'sha256')
}

function seal(key: Buffer, plain: Buffer): { iv: Buffer; data: Buffer; tag: Buffer } {
  const iv = randomBytes(IV_LENGTH)
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH })
  const data = Buffer.concat([cipher.update(plain), cipher.final()])
  return { iv, data, tag: cipher.getAuthTag() }
}

function open(key: Buffer, iv: Buffer, data: Buffer, tag: Buffer): Buffer {
  const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH })
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(data), decipher.final()])
}

export function encryptPayload(key: Buffer, value: unknown): EncryptedPayload {
  const { iv, data, tag } = seal(key, Buffer.from(JSON.stringify(value), 'utf8'))
  return {
    ivB64: iv.toString('base64'),
    tagB64: tag.toString('base64'),
    dataB64: data.toString('base64')
  }
}

export function decryptPayload<T>(key: Buffer, payload: EncryptedPayload): T {
  const plain = open(
    key,
    Buffer.from(payload.ivB64, 'base64'),
    Buffer.from(payload.dataB64, 'base64'),
    Buffer.from(payload.tagB64, 'base64')
  )
  return JSON.parse(plain.toString('utf8')) as T
}

/** 布局：'WR01' + salt(16) + iv(12) + 密文 + authTag(16)，与 WebCrypto AES-GCM 输出一致 */
export function encodeWrenc(key: Buffer, salt: Buffer, bundle: WrencBundle): Buffer {
  if (salt.length !== SALT_LENGTH) throw new Error('盐值长度无效')
  const { iv, data, tag } = seal(key, Buffer.from(JSON.stringify(bundle), 'utf8'))
  return Buffer.concat([MAGIC, salt, iv, data, tag])
}

export function decodeWrenc(
  bytes: Buffer | Uint8Array,
  sessionKey: Buffer | null,
  sessionSalt: Buffer | null,
  overridePassword?: string
): WrencBundle {
  const file = Buffer.from(bytes)
  if (file.length < HEADER_LENGTH + TAG_LENGTH || !file.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('不是有效的 .wrenc 加密文档')
  }
  const salt = file.subarray(MAGIC.length, MAGIC.length + SALT_LENGTH)
  let key: Buffer
  if (overridePassword) {
    key = deriveKeyPbkdf2(overridePassword, salt)
  } else if (sessionKey && sessionSalt && salt.equals(sessionSalt)) {
    key = sessionKey
  } else {
    throw new WrencPasswordRequiredError()
  }

  let raw: unknown
  try {
    const plain = open(
      key,
      file.subarray(MAGIC.length + SALT_LENGTH, HEADER_LENGTH),
      file.subarray(HEADER_LENGTH, -TAG_LENGTH),
      file.subarray(-TAG_LENGTH)
    )
    raw = JSON.parse(plain.toString('utf8'))
  } catch {
    throw new Error('密码不正确或文档已损坏')
  }
  return validateWrencBundle(raw)
}

function invalid(): never {
  throw new Error('文档格式无效')
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringPair(value: unknown): value is [string, string] {
  return Array.isArray(value) && value.length === 2 && value.every((v) => typeof v === 'string')
}

/** 校验并返回只含已知字段的副本 */
export function validateWrencBundle(raw: unknown): WrencBundle {
  if (!isObject(raw)) invalid()
  const { entries, relations } = raw
  if (!Array.isArray(entries) || entries.length === 0 || !Array.isArray(relations)) invalid()

  const ids = new Set<number>()
  const titles = new Set<string>()
  const checkedEntries = entries.map((item: unknown): WrencEntry => {
    if (!isObject(item)) invalid()
    const { id, hardware, icon, title, type, fields } = item
    if (typeof id !== 'number' || !Number.isInteger(id) || ids.has(id)) invalid()
    if (typeof title !== 'string' || !title.trim() || titles.has(title.trim())) invalid()
    if (typeof type !== 'string' || !Array.isArray(fields) || !fields.every(isStringPair)) invalid()
    ids.add(id)
    titles.add(title.trim())
    return {
      id,
      ...(typeof hardware === 'boolean' ? { hardware } : {}),
      ...(typeof icon === 'number' ? { icon } : {}),
      title,
      type,
      fields: fields.map(([k, v]): [string, string] => [k, v])
    }
  })

  const checkedRelations = relations.map((item: unknown): [number, number, string] => {
    if (!Array.isArray(item) || item.length !== 3) invalid()
    const [from, to, label] = item as unknown[]
    if (typeof from !== 'number' || typeof to !== 'number' || typeof label !== 'string') invalid()
    if (from === to || !ids.has(from) || !ids.has(to)) invalid()
    return [from, to, label]
  })

  return {
    project: typeof raw.project === 'string' ? raw.project : '',
    entries: checkedEntries,
    relations: checkedRelations
  }
}
