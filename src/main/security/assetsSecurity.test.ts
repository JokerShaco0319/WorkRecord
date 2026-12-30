import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AssetInput, WrencBundle } from '@shared/api'
import { DbManager } from '../db/connection'
import { AssetsRepo } from '../db/repos/assetsRepo'
import { ProjectsRepo } from '../db/repos/projectsRepo'
import { SettingsRepo } from '../db/repos/settingsRepo'
import {
  decodeWrenc,
  decryptPayload,
  deriveKeyPbkdf2,
  encodeWrenc,
  encryptPayload,
  PBKDF2_ITERATIONS,
  validateWrencBundle
} from './crypto'
import { SecuritySession } from './session'

const PASSWORD = 'master-pass-1'
const NEXT_PASSWORD = 'next-password-2'
const LOCKED = '资产管理已锁定，请先解锁'

let dir: string
let db: DbManager
let settings: SettingsRepo
let clock: number
let session: SecuritySession
let assets: AssetsRepo
let projectId: number

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wr-assets-'))
  db = new DbManager()
  db.open(join(dir, 'workrecord.db'))
  settings = new SettingsRepo(db)
  clock = 1_000_000
  session = new SecuritySession(db, settings, { now: () => clock })
  assets = new AssetsRepo(db, session)
  projectId = new ProjectsRepo(db).create({ name: '智慧园区' }).id
})

afterEach(() => {
  session.stopIdleMonitor()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function account(title: string, patch: Partial<AssetInput> = {}): AssetInput {
  return {
    isHardware: false,
    subtypeName: '运维账号',
    iconIndex: 0,
    title,
    ref: 'root-login',
    extra: 'https://secret.example',
    secret: 'S3cret-Value',
    properties: [['端口', '8022']],
    visible: false,
    ...patch
  }
}

function hardware(title: string, patch: Partial<AssetInput> = {}): AssetInput {
  return {
    isHardware: true,
    subtypeName: '服务器',
    iconIndex: 4,
    title,
    ref: 'SN-0001',
    extra: 'A 机房',
    secret: 'ignored',
    properties: [],
    visible: true,
    ...patch
  }
}

const count = (table: string): number =>
  Number(db.db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get()?.c)

describe('crypto', () => {
  it('派生 32 字节密钥并完成 AES-GCM 往返，篡改后拒绝', () => {
    expect(PBKDF2_ITERATIONS).toBe(600_000)
    const salt = Buffer.alloc(16, 7)
    const key = deriveKeyPbkdf2(PASSWORD, salt)
    expect(key).toHaveLength(32)
    const payload = encryptPayload(key, { title: '中文' })
    expect(Buffer.from(payload.ivB64, 'base64')).toHaveLength(12)
    expect(Buffer.from(payload.tagB64, 'base64')).toHaveLength(16)
    expect(decryptPayload(key, payload)).toEqual({ title: '中文' })
    expect(() => decryptPayload(deriveKeyPbkdf2('other-password', salt), payload)).toThrow()
    expect(() => decryptPayload(key, { ...payload, tagB64: payload.tagB64.slice(0, 8) })).toThrow()
  })

  it('严格校验 .wrenc 明文结构', () => {
    const entry = { id: 1, title: 'A', type: '服务器', fields: [['型号 / 序列号', 'x']] }
    const other = { ...entry, id: 2, title: 'B' }
    const ok = { project: 'p', entries: [entry, other], relations: [[1, 2, '管理']] }
    expect(validateWrencBundle(ok)).toEqual(ok)
    const bad: unknown[] = [
      null,
      { ...ok, entries: [] },
      { ...ok, entries: [entry, { ...other, id: 1 }] },
      { ...ok, entries: [entry, { ...other, title: ' A ' }] },
      { ...ok, entries: [{ ...entry, id: 1.5 }] },
      { ...ok, entries: [{ ...entry, title: '  ' }] },
      { ...ok, entries: [{ ...entry, type: 3 }] },
      { ...ok, entries: [{ ...entry, fields: [['only']] }] },
      { ...ok, relations: {} },
      { ...ok, relations: [[1, 1, '自环']] },
      { ...ok, relations: [[1, 9, '悬空']] },
      { ...ok, relations: [[1, 2, 3]] }
    ]
    for (const item of bad) expect(() => validateWrencBundle(item)).toThrow('文档格式无效')
  })
})

describe('SecuritySession', () => {
  it('首次设置、锁定、错误与正确密码解锁', () => {
    expect(session.status()).toEqual({ configured: false, unlocked: false })
    expect(session.unlock(PASSWORD)).toBe(false)
    expect(() => session.setup('1234567')).toThrow('至少 8 位')
    expect(session.setup(PASSWORD)).toEqual({ configured: true, unlocked: true })
    expect(() => session.setup(PASSWORD)).toThrow('已设置')
    const config = db.db.prepare('SELECT * FROM security_config WHERE id = 1').get()
    expect(config?.kdf).toBe('pbkdf2-sha256')
    expect(config?.iterations).toBe(600_000)
    expect(Buffer.from(String(config?.salt_b64), 'base64')).toHaveLength(16)

    session.lock()
    expect(session.status()).toEqual({ configured: true, unlocked: false })
    expect(() => session.requireKey()).toThrow(LOCKED)
    expect(session.unlock('wrong-password')).toBe(false)
    expect(session.status().unlocked).toBe(false)
    expect(session.unlock(PASSWORD)).toBe(true)
    expect(session.requireKey()).toHaveLength(32)
  })

  it('空闲超时自动锁定并触发 onLocked', () => {
    session.setup(PASSWORD)
    let fired = 0
    session.onLocked = () => fired++
    clock += 299_000
    session.checkIdle()
    expect(session.status().unlocked).toBe(true)
    session.touchActivity()
    clock += 299_000
    session.checkIdle()
    expect(fired).toBe(0)
    clock += 1_000
    session.checkIdle()
    expect(session.status().unlocked).toBe(false)
    expect(fired).toBe(1)
    session.checkIdle()
    expect(fired).toBe(1)
  })

  it('超时后的活动上报与读取不能让会话复活', () => {
    session.setup(PASSWORD)
    clock += 301_000
    session.touchActivity()
    expect(session.status().unlocked).toBe(false)
    session.unlock(PASSWORD)
    clock += 301_000
    expect(() => assets.listByProject(projectId)).toThrow(LOCKED)
  })

  it('lockSeconds 为 0 时不自动锁定；定时器按间隔检查', async () => {
    session.setup(PASSWORD)
    settings.patch({ lockSeconds: 0 })
    clock += 10_000_000
    session.checkIdle()
    expect(session.status().unlocked).toBe(true)

    settings.patch({ lockSeconds: 30 })
    const timed = new SecuritySession(db, settings, { now: () => clock, timerIntervalMs: 5 })
    timed.unlock(PASSWORD)
    const locked = new Promise<void>((resolve) => (timed.onLocked = resolve))
    timed.startIdleMonitor()
    clock += 30_000
    await locked
    timed.stopIdleMonitor()
    expect(timed.status().unlocked).toBe(false)
  })

  it('剪贴板仅在内容与版本均未变化时清空', () => {
    session.setup(PASSWORD)
    let board = ''
    const jobs: { fn: () => void; ms: number }[] = []
    const schedule = (fn: () => void, ms: number): ReturnType<typeof setTimeout> => {
      jobs.push({ fn, ms })
      return 0 as unknown as ReturnType<typeof setTimeout>
    }
    const copy = (text: string): { expirySeconds: number } =>
      session.copyWithExpiry(text, (t) => (board = t), () => board, schedule)

    expect(copy('first')).toEqual({ expirySeconds: 20 })
    expect(jobs[0].ms).toBe(20_000)
    jobs[0].fn()
    expect(board).toBe('')

    copy('second')
    board = '用户新复制的内容'
    jobs[1].fn()
    expect(board).toBe('用户新复制的内容')

    copy('same')
    copy('same')
    jobs[2].fn()
    expect(board).toBe('same')
    jobs[3].fn()
    expect(board).toBe('')
  })
})

describe('AssetsRepo', () => {
  beforeEach(() => {
    session.setup(PASSWORD)
  })

  it('加密落库且不含明文，读取时带子类型元数据', () => {
    const login = assets.save(projectId, account('  堡垒机账号  '))
    const server = assets.save(projectId, hardware('应用服务器'))
    expect(login).toMatchObject({
      title: '堡垒机账号',
      subtypeName: '运维账号',
      color: '#4a58b1',
      secret: 'S3cret-Value',
      properties: [['端口', '8022']],
      visible: false,
      x: 50,
      y: 60
    })
    expect(server).toMatchObject({ secret: null, isHardware: true, visible: true, x: 455, y: 60 })

    const raw = JSON.stringify(db.db.prepare('SELECT * FROM assets').all())
    for (const plain of ['堡垒机账号', '应用服务器', 'S3cret-Value', 'root-login', 'SN-0001', '8022']) {
      expect(raw).not.toContain(plain)
    }
    const bundle = assets.listByProject(projectId)
    expect(bundle.projectId).toBe(projectId)
    expect(bundle.assets.map((a) => a.id)).toEqual([login.id, server.id])

    const unlocked = assets.listAllUnlocked()
    expect(unlocked[0]).toEqual({
      id: login.id,
      projectId,
      projectName: '智慧园区',
      title: '堡垒机账号',
      ref: 'root-login',
      extra: 'https://secret.example'
    })
    expect(JSON.stringify(unlocked)).not.toContain('S3cret-Value')
  })

  it('项目内名称唯一，编辑保留坐标并按名称新建子类型', () => {
    const first = assets.save(projectId, account('A'))
    expect(() => assets.save(projectId, account(' A '))).toThrow('资产名称')
    expect(() => assets.save(projectId, account('   '))).toThrow('资产名称')
    const other = new ProjectsRepo(db).create({ name: '另一项目' }).id
    expect(assets.save(other, account('A')).projectId).toBe(other)
    expect(() => assets.save(other, account('B', { id: first.id }))).toThrow('资产不存在')

    const edited = assets.save(
      projectId,
      account('A', { id: first.id, subtypeName: 'VPN 账号', iconIndex: 13 })
    )
    expect(edited).toMatchObject({ id: first.id, subtypeName: 'VPN 账号', iconIndex: 13, x: 50, y: 60 })
    expect(() =>
      assets.save(projectId, account('C', { properties: [['k', '1'], ['k', '2']] }))
    ).toThrow('属性名重复')
    expect(() => assets.save(projectId, account('C', { properties: [['k', '']] }))).toThrow('属性')
  })

  it('节点移动、关系边增删改与级联删除', () => {
    const a = assets.save(projectId, account('A'))
    const b = assets.save(projectId, hardware('B'))
    const c = assets.save(projectId, hardware('C'))
    expect(c).toMatchObject({ x: 50, y: 250 })

    assets.moveNodes(projectId, [
      { id: a.id, x: 123.5, y: -7 },
      { id: b.id, x: Number.NaN, y: 1 }
    ])
    const moved = assets.listByProject(projectId).assets
    expect(moved[0]).toMatchObject({ x: 123.5, y: -7 })
    expect(moved[1]).toMatchObject({ x: 455, y: 60 })

    const edge = assets.saveRelation(projectId, { sourceId: a.id, targetId: b.id, label: '管理' })
    const upserted = assets.saveRelation(projectId, { sourceId: a.id, targetId: b.id, label: '访问' })
    expect(upserted).toEqual({ ...edge, label: '访问' })
    const second = assets.saveRelation(projectId, { sourceId: b.id, targetId: c.id, label: '依赖' })
    expect(
      assets.saveRelation(projectId, { id: second.id, sourceId: c.id, targetId: b.id, label: '备份' })
    ).toMatchObject({ id: second.id, sourceId: c.id, targetId: b.id, label: '备份' })
    expect(() =>
      assets.saveRelation(projectId, { id: second.id, sourceId: a.id, targetId: b.id, label: 'x' })
    ).toThrow('已存在')
    expect(() =>
      assets.saveRelation(projectId, { sourceId: a.id, targetId: a.id, label: 'x' })
    ).toThrow()
    const other = new ProjectsRepo(db).create({ name: '另一项目' }).id
    const foreign = assets.save(other, account('F'))
    expect(() =>
      assets.saveRelation(projectId, { sourceId: a.id, targetId: foreign.id, label: 'x' })
    ).toThrow()
    expect(JSON.stringify(db.db.prepare('SELECT * FROM asset_relations').all())).not.toContain('备份')

    assets.removeRelation(projectId, second.id)
    expect(assets.listByProject(projectId).relations).toHaveLength(1)
    assets.remove(projectId, b.id)
    expect(count('asset_relations')).toBe(0)
  })

  it('从 v7 升级保留已有密文、关系和坐标，置顶状态可跨会话保存', () => {
    const a = assets.save(projectId, account('旧账号'))
    const b = assets.save(projectId, hardware('旧设备'))
    assets.moveNodes(projectId, [{ id: a.id, x: -31, y: 252 }])
    assets.saveRelation(projectId, { sourceId: a.id, targetId: b.id, label: '连接' })
    const before = assets.listByProject(projectId)
    session.lock()
    db.db.exec('ALTER TABLE assets DROP COLUMN pinned; DELETE FROM schema_migrations WHERE version >= 8')
    db.reopen()
    expect(session.unlock(PASSWORD)).toBe(true)
    expect(assets.listByProject(projectId)).toEqual(before)
    assets.setPinned(projectId, a.id, true)
    session.lock()
    db.reopen()
    expect(() => assets.listByProject(projectId)).toThrow(LOCKED)
    session.unlock(PASSWORD)
    expect(assets.listByProject(projectId).assets[0]).toEqual({ ...before.assets[0], pinned: true })
  })

  it('项目独立置顶，拒绝跨项目删除及混合移动并回滚', () => {
    const other = new ProjectsRepo(db).create({ name: '另一项目' }).id
    const a = assets.save(projectId, account('常用'))
    const b = assets.save(other, account('常用'))
    const c = assets.save(other, hardware('硬件'))
    const edge = assets.saveRelation(other, { sourceId: b.id, targetId: c.id, label: '管理' })
    assets.setPinned(projectId, a.id, true)
    expect(assets.listByProject(projectId).assets[0].pinned).toBe(true)
    expect(() => assets.setPinned(projectId, b.id, true)).toThrow()
    expect(() => assets.remove(projectId, b.id)).toThrow()
    expect(() => assets.removeRelation(projectId, edge.id)).toThrow()
    expect(() => assets.moveNodes(projectId, [
      { id: a.id, x: 1, y: 2 }, { id: b.id, x: 3, y: 4 }
    ])).toThrow()
    expect(assets.listByProject(projectId).assets[0].x).toBe(a.x)
    expect(assets.listByProject(other).assets[0].pinned).toBe(false)
    assets.setPinned(projectId, a.id, false)
    expect(assets.listByProject(projectId).assets[0].pinned).toBe(false)
  })

  it('锁定时所有读写均拒绝', () => {
    session.lock()
    const calls = [
      () => assets.listByProject(projectId),
      () => assets.listAllUnlocked(),
      () => assets.save(projectId, account('A')),
      () => assets.setPinned(projectId, 1, true),
      () => assets.remove(projectId, 1),
      () => assets.moveNodes(projectId, []),
      () => assets.saveRelation(projectId, { sourceId: 1, targetId: 2, label: 'x' }),
      () => assets.removeRelation(projectId, 1),
      () => assets.exportWrenc(projectId, [1]),
      () => assets.inspectWrenc(Buffer.alloc(64)),
      () => assets.importWrenc(projectId, { project: '', entries: [], relations: [] }, {})
    ]
    for (const call of calls) expect(call).toThrow(LOCKED)
  })

  it('修改主密码事务重加密全部资产与关系边', () => {
    const a = assets.save(projectId, account('A'))
    const b = assets.save(projectId, hardware('B'))
    assets.saveRelation(projectId, { sourceId: a.id, targetId: b.id, label: '管理' })
    const before = assets.listByProject(projectId)
    const oldKey = Buffer.from(session.requireKey())

    expect(() => session.changePassword('wrong-password', NEXT_PASSWORD)).toThrow('当前密码')
    expect(() => session.changePassword(PASSWORD, 'short')).toThrow('至少 8 位')
    session.changePassword(PASSWORD, NEXT_PASSWORD)

    expect(session.requireKey().equals(oldKey)).toBe(false)
    expect(assets.listByProject(projectId)).toEqual(before)
    session.lock()
    expect(session.unlock(PASSWORD)).toBe(false)
    expect(session.unlock(NEXT_PASSWORD)).toBe(true)
    expect(assets.listByProject(projectId)).toEqual(before)
  })

  it('重加密中途失败时整体回滚并保留旧密钥', () => {
    const a = assets.save(projectId, account('A'))
    const b = assets.save(projectId, hardware('B'))
    assets.saveRelation(projectId, { sourceId: a.id, targetId: b.id, label: '管理' })
    db.db.prepare("UPDATE asset_relations SET label_data_b64 = 'AAAA'").run()
    const rows = db.db.prepare('SELECT * FROM assets').all()
    const config = db.db.prepare('SELECT * FROM security_config').get()
    const key = Buffer.from(session.requireKey())

    expect(() => session.changePassword(PASSWORD, NEXT_PASSWORD)).toThrow('主密码未修改')
    expect(db.db.prepare('SELECT * FROM assets').all()).toEqual(rows)
    expect(db.db.prepare('SELECT * FROM security_config').get()).toEqual(config)
    expect(session.requireKey().equals(key)).toBe(true)
  })
})

describe('.wrenc (WR01)', () => {
  let ids: number[]

  beforeEach(() => {
    session.setup(PASSWORD)
    const a = assets.save(projectId, account('账号甲'))
    const b = assets.save(projectId, hardware('服务器乙'))
    const c = assets.save(projectId, hardware('未导出'))
    assets.saveRelation(projectId, { sourceId: a.id, targetId: b.id, label: '管理' })
    assets.saveRelation(projectId, { sourceId: b.id, targetId: c.id, label: '访问' })
    ids = [a.id, b.id]
  })

  it('导出格式、字段顺序与关系过滤，支持会话密钥与原密码解密', () => {
    const bytes = assets.exportWrenc(projectId, ids)
    expect(bytes.subarray(0, 4).toString('ascii')).toBe('WR01')
    const config = db.db.prepare('SELECT salt_b64 FROM security_config').get()
    expect(bytes.subarray(4, 20).toString('base64')).toBe(config?.salt_b64)

    const result = assets.inspectWrenc(bytes, undefined, 'a.wrenc')
    expect(result).toMatchObject({ filePath: 'a.wrenc', needsPassword: false })
    expect(result.bundle).toEqual({
      project: '智慧园区',
      entries: [
        {
          id: ids[0],
          hardware: false,
          icon: 0,
          title: '账号甲',
          type: '运维账号',
          fields: [
            ['登录名', 'root-login'],
            ['密码', 'S3cret-Value'],
            ['服务地址', 'https://secret.example'],
            ['端口', '8022']
          ]
        },
        {
          id: ids[1],
          hardware: true,
          icon: 4,
          title: '服务器乙',
          type: '服务器',
          fields: [
            ['型号 / 序列号', 'SN-0001'],
            ['存放位置', 'A 机房']
          ]
        }
      ],
      relations: [[ids[0], ids[1], '管理']]
    })
    expect(() => assets.exportWrenc(projectId, [])).toThrow()
    expect(() => assets.exportWrenc(projectId, [9999])).toThrow('资产不存在')

    session.changePassword(PASSWORD, NEXT_PASSWORD)
    expect(assets.inspectWrenc(bytes)).toMatchObject({ needsPassword: true, bundle: null })
    expect(assets.inspectWrenc(bytes, PASSWORD).needsPassword).toBe(false)
    expect(() => assets.inspectWrenc(bytes, 'wrong-password')).toThrow('密码不正确或文档已损坏')
  })

  it('拦截损坏密文、错误魔数与过短文件', () => {
    const bytes = assets.exportWrenc(projectId, ids)
    const corrupt = Buffer.from(bytes)
    corrupt[40] ^= 0xff
    expect(() => assets.inspectWrenc(corrupt)).toThrow('密码不正确或文档已损坏')
    const magic = Buffer.from(bytes)
    magic[0] = 0x58
    expect(() => assets.inspectWrenc(magic)).toThrow('不是有效的')
    expect(() => assets.inspectWrenc(bytes.subarray(0, 40))).toThrow('不是有效的')
  })

  it('与原型 WebCrypto 实现双向互通', async () => {
    const subtle = globalThis.crypto.subtle
    const derive = async (password: string, salt: Uint8Array<ArrayBuffer>) => {
      const base = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
        'deriveKey'
      ])
      return subtle.deriveKey(
        { name: 'PBKDF2', salt, iterations: 600_000, hash: 'SHA-256' },
        base,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      )
    }

    const exported = new Uint8Array(assets.exportWrenc(projectId, ids))
    const plain = await subtle.decrypt(
      { name: 'AES-GCM', iv: exported.slice(20, 32) },
      await derive(PASSWORD, exported.slice(4, 20)),
      exported.slice(32)
    )
    expect(JSON.parse(new TextDecoder().decode(plain)).entries).toHaveLength(2)

    const salt = new Uint8Array(16).fill(3)
    const iv = new Uint8Array(12).fill(5)
    const bundle: WrencBundle = {
      project: '原型项目',
      entries: [{ id: 0, hardware: false, icon: 0, title: '原型账号', type: '运维账号', fields: [] }],
      relations: []
    }
    const cipher = await subtle.encrypt(
      { name: 'AES-GCM', iv },
      await derive('原型密码-12345', salt),
      new TextEncoder().encode(JSON.stringify(bundle))
    )
    const file = Buffer.concat([Buffer.from('WR01'), salt, iv, new Uint8Array(cipher)])
    expect(decodeWrenc(file, null, null, '原型密码-12345')).toEqual(bundle)
    const key = deriveKeyPbkdf2(PASSWORD, Buffer.from(salt))
    expect(decodeWrenc(encodeWrenc(key, Buffer.from(salt), bundle), key, Buffer.from(salt))).toEqual(bundle)
  })

  const incoming: WrencBundle = {
    project: '来源',
    entries: [
      {
        id: 10,
        hardware: false,
        icon: 1,
        title: '账号甲',
        type: '网关账号',
        fields: [
          ['登录名', 'new-login'],
          ['密码', 'new-secret'],
          ['备注', '外部']
        ]
      },
      { id: 11, title: '新设备', type: '边缘网关', icon: 15, fields: [['存放位置', 'B 机房']] }
    ],
    relations: [[10, 11, '部署于']]
  }

  it('skip 沿用目标条目映射关系并补建缺失子类型', () => {
    const result = assets.importWrenc(projectId, incoming, { 10: 'skip' })
    expect(result).toEqual({ added: 1, replaced: 0, skipped: 1, relations: 1 })
    const { assets: items, relations } = assets.listByProject(projectId)
    const kept = items.find((a) => a.title === '账号甲')!
    const added = items.find((a) => a.title === '新设备')!
    expect(kept.ref).toBe('root-login')
    expect(added).toMatchObject({
      isHardware: true,
      subtypeName: '边缘网关',
      iconIndex: 15,
      color: '#166b5a',
      extra: 'B 机房',
      secret: null,
      visible: false,
      x: 455,
      y: 250
    })
    expect(relations).toContainEqual(
      expect.objectContaining({ sourceId: kept.id, targetId: added.id, label: '部署于' })
    )
    // 重复导入不产生重复关系边
    expect(assets.importWrenc(projectId, incoming, {})).toEqual({
      added: 0,
      replaced: 0,
      skipped: 2,
      relations: 0
    })
  })

  it('copy 自动编号保留两份', () => {
    expect(assets.importWrenc(projectId, incoming, { 10: 'copy' })).toMatchObject({ added: 2 })
    expect(assets.importWrenc(projectId, incoming, { 10: 'copy' })).toMatchObject({
      added: 1,
      skipped: 1
    })
    const titles = assets.listByProject(projectId).assets.map((a) => a.title)
    expect(titles).toEqual(expect.arrayContaining(['账号甲', '账号甲 (2)', '账号甲 (3)']))
    const points = assets.listByProject(projectId).assets.map((a) => `${a.x},${a.y}`)
    expect(new Set(points).size).toBe(points.length)
  })

  it('replace 覆盖字段与子类型并保留 id 与坐标', () => {
    const before = assets.listByProject(projectId).assets.find((a) => a.title === '账号甲')!
    const result = assets.importWrenc(projectId, incoming, { 10: 'replace' })
    expect(result).toEqual({ added: 1, replaced: 1, skipped: 0, relations: 1 })
    const after = assets.listByProject(projectId).assets.find((a) => a.title === '账号甲')!
    expect(after).toMatchObject({
      id: before.id,
      x: before.x,
      y: before.y,
      subtypeName: '网关账号',
      ref: 'new-login',
      secret: 'new-secret',
      extra: '',
      properties: [['备注', '外部']]
    })
  })

  it('导入中途失败整体回滚', () => {
    const rows = count('assets')
    const subtypes = count('asset_subtypes')
    const bad: WrencBundle = {
      ...incoming,
      entries: [incoming.entries[1], { ...incoming.entries[0], type: '超长'.repeat(20), title: 'Z' }],
      relations: []
    }
    expect(() => assets.importWrenc(projectId, bad, {})).toThrow('子类型')
    expect(count('assets')).toBe(rows)
    expect(count('asset_subtypes')).toBe(subtypes)
  })
})
