import { DatabaseSync } from 'node:sqlite'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MigrationOptions, MigrationProgress } from '@shared/api'
import { deriveKey, encryptJson } from '../crypto'
import { DbManager } from '../db/connection'
import { AssetsRepo } from '../db/repos/assetsRepo'
import { BackupsRepo } from '../db/repos/backupsRepo'
import { FilesRepo } from '../db/repos/filesRepo'
import { ProjectsRepo } from '../db/repos/projectsRepo'
import { RecordsRepo } from '../db/repos/recordsRepo'
import { ReportsRepo } from '../db/repos/reportsRepo'
import { SettingsRepo } from '../db/repos/settingsRepo'
import { TodosRepo } from '../db/repos/todosRepo'
import { scanProjectUnlocked, withFileLock } from '../files/fileSync'
import { SecuritySession } from '../security/session'
import { LegacyImporter } from './legacyImporter'

let root: string
let dbm: DbManager

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "wr-mig-o'k-"))
  dbm = new DbManager()
  dbm.open(join(root, 'data', 'workrecord.db'))
})

afterEach(async () => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  dbm.close()
  await rm(root, { recursive: true, force: true })
})

async function put(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content, 'utf8')
}

/** 目录内全部条目的指纹，用于断言零修改 */
function snapshot(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(dir, entry.name)
      const name = prefix + entry.name
      if (entry.isDirectory()) return [`${name}/`, ...snapshot(path, `${name}/`)]
      const hash = createHash('sha256').update(readFileSync(path)).digest('hex')
      return [`${name}:${hash}:${statSync(path).mtimeMs}`]
    })
    .sort()
}

const count = (table: string): number =>
  Number(dbm.db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get()?.c)

describe('BackupsRepo', () => {
  const backupsDir = (): string => join(root, 'data', 'backups')
  const addRecord = (content: string): void => {
    new RecordsRepo(dbm).create({ projectId: null, date: '2026-12-28', content })
  }
  const contents = (): string[] => new RecordsRepo(dbm).list().map((r) => r.content)

  it('较新结构的备份在替换主库前被拒绝，v8 快照可正常恢复并升级', async () => {
    const repo = new BackupsRepo(dbm, backupsDir())
    addRecord('旧快照')
    const entry = repo.create()
    const modify = (sql: string) => {
      const snapshot = new DatabaseSync(join(backupsDir(), entry.fileName))
      try { snapshot.exec(sql) } finally { snapshot.close() }
    }
    modify("INSERT INTO schema_migrations VALUES(999, 'future')")
    addRecord('不能覆盖')
    await expect(repo.restore(entry.fileName)).rejects.toThrow('版本不兼容')
    expect(contents()).toContain('不能覆盖')
    expect(repo.list()).toHaveLength(1)
    modify('DELETE FROM schema_migrations WHERE version > 8; DROP INDEX idx_archive_order')
    await repo.restore(entry.fileName)
    expect(contents()).toEqual(['旧快照'])
    expect(dbm.db.prepare("SELECT 1 FROM sqlite_master WHERE name='idx_archive_order'").get()).toBeTruthy()
    expect(existsSync(dbm.dbPath + '.v8.bak')).toBe(true)
  })

  it('热备份写入独立清单，恢复后数据还原且保留 pre-restore 快照', async () => {
    const calls: string[] = []
    const repo = new BackupsRepo(dbm, backupsDir(), {
      onBeforeClose: () => calls.push('before'),
      onAfterRestore: async () => void calls.push('after')
    })
    new ProjectsRepo(dbm).create({ name: 'A' })
    addRecord('备份时的记录')

    const entry = repo.create('manual')
    expect(entry.fileName).toMatch(/^workrecord-\d{8}-\d{6}\.db$/)
    expect(entry).toMatchObject({ trigger: 'manual', projectCount: 1, recordCount: 1 })
    expect(entry.size).toBe(statSync(join(backupsDir(), entry.fileName)).size)
    const manifest = JSON.parse(readFileSync(join(backupsDir(), 'manifest.json'), 'utf8'))
    expect(manifest.backups).toEqual([entry])

    addRecord('备份之后的记录')
    await expect(repo.restore(entry.fileName)).resolves.toEqual({ restoredRecords: 1 })

    expect(calls).toEqual(['before', 'after'])
    expect(contents()).toEqual(['备份时的记录'])
    const listed = repo.list()
    expect(listed.map((b) => b.trigger)).toEqual(['pre-restore', 'manual'])
    expect(listed[0].recordCount).toBe(2)

    await repo.restore(listed[0].fileName)
    expect(contents()).toHaveLength(2)
  })

  it('恢复前快照在文件锁内生成，包含排队任务的写入', async () => {
    const calls: string[] = []
    const repo = new BackupsRepo(dbm, backupsDir(), {
      onBeforeClose: () => calls.push('before')
    })
    addRecord('一')
    const entry = repo.create()
    const pending = withFileLock(dbm, async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      addRecord('排队写入')
      calls.push('task')
    })

    await repo.restore(entry.fileName)
    await pending

    expect(calls).toEqual(['task', 'before'])
    expect(repo.list().find((b) => b.trigger === 'pre-restore')!.recordCount).toBe(2)
  })

  it('同一秒内追加序号，超过保留数量删除最旧但不删待恢复目标', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 28, 10, 20, 30, 0))
    const repo = new BackupsRepo(dbm, backupsDir(), { keepCount: 2 })
    addRecord('一')
    const first = repo.create()
    addRecord('二')
    const second = repo.create()
    const third = repo.create()

    expect([first, second, third].map((b) => b.fileName)).toEqual([
      'workrecord-20261228-102030.db',
      'workrecord-20261228-102030-01.db',
      'workrecord-20261228-102030-02.db'
    ])
    expect(repo.list().map((b) => b.fileName)).toEqual([third.fileName, second.fileName])
    expect(existsSync(join(backupsDir(), first.fileName))).toBe(false)

    addRecord('三')
    await expect(repo.restore(second.fileName)).resolves.toEqual({ restoredRecords: 2 })
    expect(existsSync(join(backupsDir(), second.fileName))).toBe(true)
  })

  it('清单损坏或缺条目时扫描 .db 兜底', async () => {
    const repo = new BackupsRepo(dbm, backupsDir())
    expect(repo.list()).toEqual([])
    addRecord('一')
    const entry = repo.create()
    await writeFile(join(backupsDir(), 'manifest.json'), '{ broken')

    expect(repo.list()).toEqual([
      expect.objectContaining({ fileName: entry.fileName, recordCount: 1, size: entry.size })
    ])
  })

  it('拒绝非法文件名与损坏快照，当前数据库不受影响', async () => {
    const repo = new BackupsRepo(dbm, backupsDir())
    addRecord('保留')
    repo.create()
    for (const name of ['../x.db', 'a/b.db', 'a\\b.db', '..', 'manifest.json', 'none.db']) {
      await expect(repo.restore(name)).rejects.toThrow()
    }
    await writeFile(join(backupsDir(), 'bad.db'), 'not a database')
    await expect(repo.restore('bad.db')).rejects.toThrow('损坏')
    expect(dbm.isOpen()).toBe(true)
    expect(contents()).toEqual(['保留'])
  })
})

const ID_DOC = randomUUID()
const ID_MOVED = randomUUID()
const ID_LOST = randomUUID()

interface LegacyVault {
  vault: string
  configPath: string
}

async function buildLegacyVault(password = 'legacy-pass-123'): Promise<LegacyVault> {
  const vault = join(root, 'legacy')
  const a = join(vault, 'projects', 'A')
  await put(
    join(a, '_project.md'),
    '---\r\ncreated: 2026-01-05\r\nstatus: paused\r\ncategories:\r\n  - 需求\r\n  - 设计\r\n---\r\n\r\n# A\r\n\r\n项目甲说明\r\n'
  )
  await put(join(a, '需求', '说明.txt'), '需求内容')
  await put(join(a, '设计', '接口', '协议.md'), '# 协议')
  await put(join(a, '根目录散落.txt'), '散落')
  await put(join(a, '.archive', 'old', 'x.txt'), '归档')
  await mkdir(join(a, '资料'), { recursive: true })
  await mkdir(join(vault, 'projects', 'B'), { recursive: true })
  await put(
    join(a, '.workrecord', 'file-meta.json'),
    JSON.stringify({
      version: 1,
      files: {
        '需求/说明.txt': { tags: ['重要', '客户,甲'], color: 'red', favorite: true },
        '设计/接口/协议.md': { tags: ['重要'], color: null, favorite: false }
      },
      folders: {},
      recent: []
    })
  )
  const info = statSync(join(a, '设计', '接口', '协议.md'), { bigint: true })
  await put(
    join(vault, '.workrecord', 'attachment-links.json'),
    JSON.stringify({
      root: 'x',
      files: [
        { id: ID_DOC, rel: 'projects/A/需求/说明.txt', identity: '0:0:0' },
        {
          id: ID_MOVED,
          rel: 'projects/A/旧位置/协议.md',
          identity: `${info.dev}:${info.ino}:${info.birthtimeNs}`
        },
        { id: ID_LOST, rel: 'projects/A/没有.txt', identity: '1:1:1' }
      ]
    })
  )
  await put(
    join(vault, 'daily', '2026', '2026-12.md'),
    [
      '---',
      'month: 2026-12',
      '---',
      '',
      '# 2026 年 12 月',
      '',
      '## 12-21 ~ 12-27',
      '',
      '### 12-23 周三',
      '',
      `- [x] 09:30 [[A]] 完成接口联调 #联调 #交付 <!--wr:${randomUUID()},${ID_DOC},${ID_MOVED},${ID_LOST}-->`,
      '  补充说明第二行',
      '- 日常杂事',
      '- 14:00 [[C]] 仅日报提及的项目',
      ''
    ].join('\r\n')
  )
  await put(
    join(vault, 'todo.md'),
    '# 待办清单\n\n## 重要且紧急\n\n- [ ] 发版 | due:2026-12-30 | proj:A\n\n## 重要但不紧急\n\n- [x] 写文档 | done:2026-12-20\n\n## 紧急但不重要\n\n## 不重要也不紧急\n\n- [ ] 整理 | proj:不存在\n'
  )
  await put(
    join(vault, 'todo-archive', '2026-11.md'),
    '---\nmonth: 2026-11\n---\n\n# 2026 年 11 月完成\n\n- [x] 归档事项 | done:2026-11-15 | proj:A | q:q3\n- [x] 无日期归档\n'
  )
  await put(
    join(vault, 'weekly', '2026', '2026-W52.md'),
    '---\nweek: 2026-W52\n---\n\n# 2026 年第 52 周\n\n<!-- auto:start -->\n## A\n\n- 12-23 完成接口联调\n<!-- auto:end -->\n\n下周继续\n'
  )

  const salt = randomBytes(16).toString('base64')
  const key = deriveKey(password, salt)
  await put(
    join(vault, '.workrecord', 'security.json'),
    JSON.stringify({ version: 1, salt, verifier: encryptJson(key, { check: 'workrecord' }) })
  )
  const field = (label: string, value: string, secret = false) => ({
    id: randomUUID(),
    label,
    value,
    secret
  })
  await put(
    join(a, '.vault', 'assets.enc'),
    JSON.stringify(
      encryptJson(key, {
        items: [
          {
            id: 'db',
            icon: 'database',
            title: '主库',
            fields: [
              field('用户名', 'root'),
              field('密码', 's3cret ', true),
              field('地址', '10.0.0.2:3306'),
              field('端口', '3306'),
              field('端口', '3307'),
              field('空值', '')
            ],
            notes: '生产库',
            updatedAt: '2026-12-01T00:00:00.000Z'
          },
          {
            id: 'srv',
            icon: 'server',
            title: '应用机',
            fields: [field('型号', 'R740'), field('位置', '机房 3')],
            notes: '',
            updatedAt: '2026-12-01T00:00:00.000Z'
          }
        ],
        graph: {
          positions: { db: { x: 250, y: 130 } },
          relations: [{ id: 'r1', source: 'srv', target: 'db', label: '连接' }]
        }
      })
    )
  )

  const configPath = join(root, 'userData', 'config.json')
  await put(
    configPath,
    JSON.stringify({
      vaultPath: vault,
      theme: 'dark',
      secretClearSeconds: 12,
      backupReminderEnabled: false,
      backupReminderTime: '09:15',
      updateCheckEnabled: false,
      updateSource: 'gitcode'
    })
  )
  return { vault, configPath }
}

describe('LegacyImporter', () => {
  const session = (): SecuritySession => new SecuritySession(dbm, new SettingsRepo(dbm))
  const options = (vault: string, extra: Partial<MigrationOptions> = {}): MigrationOptions => ({
    legacyPath: vault,
    fileRoot: join(root, 'files'),
    fileMode: 'copy',
    skipAssets: false,
    legacyPassword: 'legacy-pass-123',
    ...extra
  })
  const expectUntouched = (): void => {
    for (const table of ['projects', 'work_records', 'todos', 'project_files', 'assets', 'security_config']) {
      expect(count(table), table).toBe(0)
    }
    expect(new SettingsRepo(dbm).get('migrationState', null)).toBeNull()
  }

  it('识别旧库特征与加密资产标志', async () => {
    const { vault } = await buildLegacyVault()
    const importer = new LegacyImporter(dbm, session())
    await expect(importer.detectLegacy(vault)).resolves.toEqual({
      path: vault,
      projectsDir: join(vault, 'projects'),
      projectCount: 2,
      hasDaily: true,
      hasTodo: true,
      hasEncryptedAssets: true
    })
    await expect(importer.detectLegacy(join(root, 'none'))).resolves.toBeNull()
    await expect(importer.detectLegacy(join(root, 'data'))).resolves.toBeNull()
  })

  it('复制模式全量迁移，推送 7 个阶段且旧目录零改动', async () => {
    const { vault, configPath } = await buildLegacyVault()
    const before = snapshot(vault)
    const security = session()
    const progress: MigrationProgress[] = []

    const result = await new LegacyImporter(dbm, security, { legacyConfigPath: configPath }).migrate(
      options(vault),
      (p) => progress.push(p)
    )

    expect(snapshot(vault)).toEqual(before)
    expect(result).toMatchObject({
      projects: 3,
      files: 3,
      records: 3,
      todos: 3,
      archivedTodos: 2,
      reports: 1,
      assets: 2,
      relations: 1
    })

    expect([...new Set(progress.map((p) => p.stage))]).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(progress.every((p) => p.totalStages === 7 && p.stageLabel)).toBe(true)
    const percents = progress.map((p) => p.percent)
    expect(percents).toEqual([...percents].sort((x, y) => x - y))
    expect(percents.at(-1)).toBe(100)

    const projects = new ProjectsRepo(dbm)
    const a = projects.getByName('A')!
    expect(a).toMatchObject({ status: 1, description: '项目甲说明', fileCount: 3 })
    expect(a.createdAt.startsWith('2026-01-05')).toBe(true)
    expect(projects.getByName('B')).not.toBeNull()

    const fileRoot = join(root, 'files')
    expect(readFileSync(join(fileRoot, 'A', '需求', '说明.txt'), 'utf8')).toBe('需求内容')
    expect(existsSync(join(fileRoot, 'A', '资料'))).toBe(true)
    expect(existsSync(join(fileRoot, 'A', '工作附件'))).toBe(true)
    for (const hidden of ['_project.md', '.workrecord', '.vault', '.archive']) {
      expect(existsSync(join(fileRoot, 'A', hidden))).toBe(false)
    }

    const files = new FilesRepo(dbm)
    const byName = new Map(files.listFiles(a.id).map((f) => [f.name, f]))
    expect(byName.get('说明.txt')).toMatchObject({
      relPath: '需求/说明.txt',
      favorite: true,
      tags: ['客户、甲', '重要']
    })
    expect(byName.get('协议.md')!.relPath).toBe('设计/接口/协议.md')
    expect(files.getAttachmentFolder(a.id)!.name).toBe('工作附件')
    await scanProjectUnlocked(dbm, a.id)
    expect(files.listFiles(a.id).every((f) => !f.missing)).toBe(true)
    expect(files.listFiles(a.id)).toHaveLength(3)

    const records = new RecordsRepo(dbm).list()
    const main = records.find((r) => r.content.startsWith('完成接口联调'))!
    expect(main).toMatchObject({
      projectName: 'A',
      date: '2026-12-23',
      time: '09:30',
      content: '完成接口联调\n补充说明第二行'
    })
    expect(main.labels.sort()).toEqual(['交付', '联调'])
    expect(main.files.map((f) => f.name).sort()).toEqual(['协议.md', '说明.txt'])
    expect(records.find((r) => r.content === '日常杂事')).toMatchObject({
      projectId: null,
      time: '00:00'
    })

    const todos = new TodosRepo(dbm)
    const active = todos.listActive()
    expect(active.find((t) => t.content === '发版')).toMatchObject({
      quadrant: 0,
      projectName: 'A',
      dueDate: '2026-12-30',
      done: false
    })
    expect(active.find((t) => t.content === '写文档')).toMatchObject({ quadrant: 1, done: true })
    expect(active.find((t) => t.content === '整理')!.projectId).toBeNull()
    const archived = todos.listArchived().items
    expect(archived.find((t) => t.content === '归档事项')).toMatchObject({
      quadrant: 2,
      done: true,
      archivedDate: '2026-11-15',
      projectName: 'A'
    })
    expect(archived.find((t) => t.content === '无日期归档')!.archivedDate).toBe('2026-11-01')

    const report = new ReportsRepo(dbm).get('weekly', '2026-12-23')
    expect(report).toMatchObject({ periodStart: '2026-12-21', periodEnd: '2026-12-27' })
    expect(report.autoText).toContain('12-23 完成接口联调')
    expect(report.extraText).toBe('下周继续')

    expect(security.status()).toEqual({ configured: true, unlocked: false })
    expect(security.unlock('legacy-pass-123')).toBe(true)
    const bundle = new AssetsRepo(dbm, security).listByProject(a.id)
    const db = bundle.assets.find((x) => x.title === '主库')!
    expect(db).toMatchObject({
      isHardware: false,
      subtypeName: '数据库账号',
      ref: 'root',
      secret: 's3cret ',
      extra: '10.0.0.2:3306',
      properties: [
        ['端口', '3306'],
        ['端口 (2)', '3307'],
        ['备注', '生产库']
      ],
      x: 250,
      y: 130
    })
    const server = bundle.assets.find((x) => x.title === '应用机')!
    expect(server).toMatchObject({
      isHardware: true,
      subtypeName: '服务器',
      ref: 'R740',
      extra: '机房 3',
      secret: null
    })
    expect(bundle.relations).toEqual([
      expect.objectContaining({ sourceId: server.id, targetId: db.id, label: '连接' })
    ])

    const settings = new SettingsRepo(dbm)
    expect(settings.getAll()).toMatchObject({
      theme: 'dark',
      fileRoot,
      clipboardExpirySeconds: 12,
      backupReminderEnabled: false,
      backupReminderTime: '09:15',
      updateCheckEnabled: false,
      updateSource: 'gitcode'
    })
    expect(settings.get('migrationState', null)).toBe('done')

    const warnings = result.warnings.join('\n')
    expect(warnings).toContain('根目录散落.txt')
    expect(warnings).toContain('不存在')
    expect(warnings).toContain('附件')
    expect(warnings).toContain('.archive')

    await expect(
      new LegacyImporter(dbm, security).migrate(options(vault))
    ).rejects.toThrow('已迁移')
  })

  it('复用旧 projects 目录时不写入旧库', async () => {
    const { vault } = await buildLegacyVault()
    const before = snapshot(vault)
    const result = await new LegacyImporter(dbm, session()).migrate(
      options(vault, { fileMode: 'reuse', fileRoot: join(vault, 'projects'), skipAssets: true })
    )

    expect(snapshot(vault)).toEqual(before)
    expect(result).toMatchObject({ files: 2, assets: 0, relations: 0 })
    expect(count('security_config')).toBe(0)
    expect(new SettingsRepo(dbm).getAll().fileRoot).toBe(join(vault, 'projects'))
  })

  it('密码错误或缺失时在写入前失败', async () => {
    const { vault } = await buildLegacyVault()
    const importer = new LegacyImporter(dbm, session())
    await expect(importer.migrate(options(vault, { legacyPassword: 'wrong-pass' }))).rejects.toThrow(
      '旧版主密码不正确'
    )
    await expect(importer.migrate(options(vault, { legacyPassword: undefined }))).rejects.toThrow(
      '主密码'
    )
    expectUntouched()
    expect(existsSync(join(root, 'files'))).toBe(false)
  })

  it('旧密码不足 8 位时必须提供新密码', async () => {
    const { vault } = await buildLegacyVault('abc123')
    const security = session()
    const importer = new LegacyImporter(dbm, security)
    await expect(importer.migrate(options(vault, { legacyPassword: 'abc123' }))).rejects.toThrow('8 位')
    expectUntouched()

    const result = await importer.migrate(
      options(vault, { legacyPassword: 'abc123', newPassword: 'brand-new-pass' })
    )
    expect(result.assets).toBe(2)
    expect(security.unlock('brand-new-pass')).toBe(true)
  })

  it('写库中途失败时整体回滚并清理已复制文件', async () => {
    const { vault } = await buildLegacyVault()
    const security = session()
    const spy = vi.spyOn(TodosRepo.prototype, 'create').mockImplementation(() => {
      throw new Error('磁盘已满')
    })
    await expect(new LegacyImporter(dbm, security).migrate(options(vault))).rejects.toThrow('磁盘已满')

    expectUntouched()
    expect(security.status().unlocked).toBe(false)
    expect(existsSync(join(root, 'files'))).toBe(false)

    spy.mockRestore()
    await expect(new LegacyImporter(dbm, security).migrate(options(vault))).resolves.toMatchObject({
      files: 3
    })
  })

  it('已有托管文件时只能导入到当前文件目录', async () => {
    const { vault } = await buildLegacyVault()
    const current = join(root, 'current-files')
    await put(join(current, '现有项目', '资料', '现有.txt'), '现有内容')
    const settings = new SettingsRepo(dbm)
    settings.set('fileRoot', current)
    const { id } = new ProjectsRepo(dbm).create({ name: '现有项目' })
    await scanProjectUnlocked(dbm, id)
    expect(count('project_files')).toBe(1)

    const importer = new LegacyImporter(dbm, session())
    const message = '当前工作库已有托管文件'
    await expect(importer.migrate(options(vault))).rejects.toThrow(message)
    await expect(
      importer.migrate(options(vault, { fileMode: 'reuse', fileRoot: join(vault, 'projects') }))
    ).rejects.toThrow(message)
    expect(count('project_files')).toBe(1)
    expect(settings.getAll().fileRoot).toBe(current)
    expect(existsSync(join(root, 'files'))).toBe(false)

    // Windows 路径不区分大小写
    const sameRoot = process.platform === 'win32' ? current.toUpperCase() : current
    await expect(
      importer.migrate(options(vault, { fileRoot: sameRoot }))
    ).resolves.toMatchObject({ files: 3 })
    await scanProjectUnlocked(dbm, id)
    expect(new FilesRepo(dbm).listFiles(id).map((f) => f.missing)).toEqual([false])
  })

  it('拒绝会写入旧库的目标目录', async () => {
    const { vault } = await buildLegacyVault()
    const importer = new LegacyImporter(dbm, session())
    for (const fileRoot of [join(vault, 'new-files'), vault, root]) {
      await expect(importer.migrate(options(vault, { fileRoot }))).rejects.toThrow('嵌套')
    }
    await expect(
      importer.migrate(options(vault, { fileMode: 'reuse', fileRoot: join(root, 'files') }))
    ).rejects.toThrow('projects')
    expectUntouched()
  })
})
