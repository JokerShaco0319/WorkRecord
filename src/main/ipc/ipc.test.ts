/**
 * 只替换 electron：经由真实 preload → IPC 处理器 → SQLite 与临时目录做端到端验证。
 */
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MigrationProgress, WorkRecordApi } from '@shared/api'

type Handler = (event: unknown, ...args: unknown[]) => unknown

const electron = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  invoked: [] as string[],
  listeners: new Map<string, Set<(event: unknown, payload: unknown) => void>>(),
  sent: [] as string[],
  shortcuts: new Map<string, () => void>(),
  takenShortcuts: new Set<string>(),
  board: '',
  openPaths: [] as string[],
  savePath: '',
  trashed: [] as string[],
  loginItem: false,
  api: null as unknown,
  recordOnly: false
}))

vi.mock('electron', () => {
  const emit = (channel: string, payload?: unknown): void => {
    electron.sent.push(channel)
    for (const listener of electron.listeners.get(channel) ?? []) listener({}, payload)
  }
  const sender = { send: emit, isDestroyed: () => false }
  const window = { isDestroyed: () => false, webContents: sender }
  return {
    app: {
      getVersion: () => '0.5.0',
      setLoginItemSettings: ({ openAtLogin }: { openAtLogin: boolean }) => {
        electron.loginItem = openAtLogin
      }
    },
    BrowserWindow: { getAllWindows: () => [window] },
    clipboard: {
      writeText: async (text: string) => {
        electron.board = text
      },
      readText: async () => electron.board
    },
    contextBridge: {
      exposeInMainWorld: (_key: string, api: unknown) => {
        electron.api = api
      }
    },
    dialog: {
      showOpenDialog: async () => ({
        canceled: electron.openPaths.length === 0,
        filePaths: electron.openPaths
      }),
      showSaveDialog: async () => ({ canceled: !electron.savePath, filePath: electron.savePath })
    },
    globalShortcut: {
      register: (accelerator: string, callback: () => void) => {
        if (electron.takenShortcuts.has(accelerator)) return false
        electron.shortcuts.set(accelerator, callback)
        return true
      },
      unregister: (accelerator: string) => {
        electron.shortcuts.delete(accelerator)
      }
    },
    ipcMain: {
      handle: (channel: string, handler: Handler) => {
        electron.handlers.set(channel, handler)
      }
    },
    ipcRenderer: {
      invoke: async (channel: string, ...args: unknown[]) => {
        electron.invoked.push(channel)
        if (electron.recordOnly) return undefined
        const handler = electron.handlers.get(channel)
        if (!handler) throw new Error(`No handler registered for '${channel}'`)
        try {
          // 与真实 IPC 一样要求参数和返回值可结构化克隆
          return structuredClone(await handler({ sender }, ...structuredClone(args)))
        } catch (error) {
          throw new Error(`Error invoking remote method '${channel}': ${String(error)}`)
        }
      },
      on: (channel: string, listener: (event: unknown, payload: unknown) => void) => {
        const set = electron.listeners.get(channel) ?? new Set()
        electron.listeners.set(channel, set.add(listener))
      },
      removeListener: (channel: string, listener: (event: unknown, payload: unknown) => void) => {
        electron.listeners.get(channel)?.delete(listener)
      }
    },
    net: {},
    Notification: class {},
    shell: {
      openPath: async () => '',
      showItemInFolder: () => {},
      trashItem: async (path: string) => {
        electron.trashed.push(path)
        await rm(path, { recursive: true, force: true })
      }
    },
    webUtils: { getPathForFile: () => 'C:\\dropped.txt' }
  }
})

import { createAppContext, registerIpc, type AppContext } from './index'

const PASSWORD = 'master-password'

let dir = ''
let fileRoot = ''
let context: AppContext
let api: WorkRecordApi

beforeAll(async () => {
  await import('../../preload/index')
  api = electron.api as WorkRecordApi
})

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wr-ipc-'))
  fileRoot = join(dir, 'files')
  electron.handlers.clear()
  electron.listeners.clear()
  electron.shortcuts.clear()
  electron.takenShortcuts.clear()
  electron.invoked.length = 0
  electron.sent.length = 0
  electron.trashed.length = 0
  electron.openPaths = []
  electron.savePath = ''
  electron.board = ''
  electron.recordOnly = false
  context = createAppContext({
    dbPath: join(dir, 'data', 'workrecord.db'),
    backupsDir: join(dir, 'data', 'backups'),
    legacyConfigPath: join(dir, 'config.json'),
    getMainWindow: () => null,
    onQuickCapture: () => {}
  })
  registerIpc(context)
})

afterEach(async () => {
  vi.useRealTimers()
  context.dispose()
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

afterAll(() => {
  electron.handlers.clear()
})

const useFileRoot = () => api.settings.changeFileRoot(fileRoot, 'switch-only')

async function sourceFile(name: string, content = 'x'): Promise<string> {
  const path = join(dir, name)
  await writeFile(path, content)
  return path
}

describe('preload 契约', () => {
  it('每个方法对应一个已注册通道，且没有多余的处理器', async () => {
    electron.recordOnly = true
    for (const namespace of Object.values(api)) {
      for (const [name, method] of Object.entries(namespace as Record<string, Function>)) {
        if (/^on[A-Z]/.test(name) || name === 'pathOf') continue
        await method()
      }
    }
    expect([...electron.invoked].sort()).toEqual([...electron.handlers.keys()].sort())
  })

  it('错误信息只保留中文原文', async () => {
    await expect(api.projects.getOverview(99)).rejects.toThrow(/^项目不存在$/)
  })

  it('事件可订阅与退订', () => {
    let count = 0
    const off = api.events.onDataChanged(() => count++)
    context.broadcastDataChanged()
    off()
    context.broadcastDataChanged()
    expect(count).toBe(1)
    expect(api.files.pathOf({} as File)).toBe('C:\\dropped.txt')
  })
})

describe('项目与实体目录', () => {
  it('新建与改名同步到磁盘', async () => {
    await useFileRoot()
    const project = await api.projects.create({ name: '支付系统' })
    expect(existsSync(join(fileRoot, '支付系统', '工作附件'))).toBe(true)

    const renamed = await api.projects.update(project.id, { name: '结算系统', description: '说明' })
    expect(renamed).toMatchObject({ name: '结算系统', description: '说明' })
    expect(existsSync(join(fileRoot, '结算系统', '设计资料'))).toBe(true)
    expect(existsSync(join(fileRoot, '支付系统'))).toBe(false)
  })

  it('拒绝非法名称；建目录失败时不留下项目', async () => {
    await useFileRoot()
    await expect(api.projects.create({ name: 'a/b' })).rejects.toThrow('项目名称')
    await writeFile(join(fileRoot, '占用'), 'file')
    await expect(api.projects.create({ name: '占用' })).rejects.toThrow()
    expect(await api.projects.list()).toEqual([])
  })

  it('配置目录后为既有项目补建目录', async () => {
    const project = await api.projects.create({ name: '早期项目' })
    await useFileRoot()
    expect(existsSync(join(fileRoot, '早期项目', '交付归档'))).toBe(true)
    expect((await api.files.listTree(project.id)).folders).toHaveLength(4)
    expect(electron.sent).toContain('data:changed')
  })
})

describe('工作记录附件', () => {
  it('无项目归属的附件进入日常资料，记录保持未归属', async () => {
    await useFileRoot()
    const record = await api.records.create({
      projectId: null,
      date: '2026-12-28',
      content: '整理资料',
      attachmentPaths: [await sourceFile('清单.txt')]
    })
    expect(record.projectId).toBeNull()
    expect(record.files).toMatchObject([{ name: '清单.txt', projectName: '日常资料' }])
    expect(existsSync(join(fileRoot, '日常资料', '工作附件', '清单.txt'))).toBe(true)

    const appended = await api.records.addAttachments(record.id, [await sourceFile('补充.txt')])
    expect(appended.files).toHaveLength(2)

    const updated = await api.records.update(record.id, {
      projectId: null,
      date: '2026-12-28',
      content: '整理资料（完成）',
      attachmentPaths: [await sourceFile('结论.txt')]
    })
    expect(updated.files).toHaveLength(3)
  })

  it('保存或导入失败时不残留记录与附件', async () => {
    await useFileRoot()
    const source = await sourceFile('a.txt')
    await expect(
      api.records.create({
        projectId: null,
        date: '2026-12-28',
        content: '无效进度',
        progress: 200,
        attachmentPaths: [source]
      })
    ).rejects.toThrow('进度')
    expect(electron.trashed).toEqual([join(fileRoot, '日常资料', '工作附件', 'a.txt')])
    expect(existsSync(source)).toBe(true)

    await expect(
      api.records.create({
        projectId: null,
        date: '2026-12-28',
        content: '缺失文件',
        attachmentPaths: [join(dir, '不存在.txt')]
      })
    ).rejects.toThrow('无法导入')
    expect(await api.records.list()).toEqual([])
  })

  it('未配置目录时不能带附件，也不会建出日常资料项目', async () => {
    await expect(
      api.records.create({
        projectId: null,
        date: '2026-12-28',
        content: '附件',
        attachmentPaths: [await sourceFile('a.txt')]
      })
    ).rejects.toThrow('尚未配置实体文件存储目录')
    expect(await api.projects.list()).toEqual([])
  })
})

describe('待办联动', () => {
  it('可按名称新建和复用项目，按来源查找，并批量归档恢复', async () => {
    await useFileRoot()
    const input = { projectId: null, projectName: '验收', quadrant: 2 as const, content: '整理资料' }
    const task = await api.todos.create(input)
    expect(task.projectName).toBe('验收')
    const record = await api.records.create({ projectId: task.projectId, date: '2026-12-29', content: '讨论' })
    expect(await api.records.get(record.id)).toEqual(record)
    const linked = await api.todos.create({ ...input, sourceRecordId: record.id })
    expect(linked.projectId).toBe(task.projectId)
    expect(await api.todos.bySource(record.id)).toEqual(linked)
    await api.todos.toggle(linked.id, true)
    await api.todos.setArchived([linked.id], true)
    expect((await api.todos.listArchived()).total).toBe(1)
    await api.todos.setArchived([linked.id], false)
    expect(await api.todos.listActive()).toHaveLength(2)
    expect((await api.settings.update({ autoArchiveTodos: true })).autoArchiveTodos).toBe(true)
  })
})

describe('快速记录', () => {
  it('快捷记录与日报使用相同的标签映射', async () => {
    await api.records.saveLabel(null, { name: '分类验证', workKind: '沟通', color: '', favorite: false })
    const content = '会议 #分类验证'
    expect((await api.capture.submit({ content })).kind).toBe('沟通')
    expect((await api.records.create({ content, projectId: null, date: '2026-12-30' })).kind).toBe('沟通')
  })

  it('快捷记录可同时复用项目文件并添加本地附件', async () => {
    await useFileRoot()
    const project = await api.projects.create({ name: '迭代计划' })
    const first = await api.capture.submit({
      projectId: project.id,
      content: '整理资料',
      attachmentPaths: [await sourceFile('资料.txt')]
    })
    const next = await api.capture.submit({
      projectId: project.id,
      content: '第二次整理 #文档',
      fileIds: [first.files[0].id],
      attachmentPaths: [await sourceFile('附件.txt')]
    })
    expect(next.projectId).toBe(project.id)
    expect(next.files.map((file) => file.name).sort()).toEqual(['资料.txt', '附件.txt'].sort())
    expect(next.labels).toEqual(['文档'])
  })

  it('快捷附件导入失败不产生空记录', async () => {
    await useFileRoot()
    await expect(api.capture.submit({
      content: '缺失附件',
      attachmentPaths: [join(dir, '不存在.txt')]
    })).rejects.toThrow()
    expect(await api.records.list()).toHaveLength(0)
  })

  it('解析项目与标签，自动建项目并通知刷新', async () => {
    await useFileRoot()
    electron.sent.length = 0
    const record = await api.capture.submit({ content: '@支付系统 联调回调接口 #联调' })
    expect(record).toMatchObject({
      projectName: '支付系统',
      content: '联调回调接口 #联调',
      labels: ['联调']
    })
    expect(existsSync(join(fileRoot, '支付系统', '工作附件'))).toBe(true)
    expect(electron.sent).toContain('data:changed')

    const wiki = await api.capture.submit({ content: '复核 [[支付系统]] 对账' })
    expect(wiki).toMatchObject({ projectId: record.projectId, content: '复核 对账' })

    const loose = await api.capture.submit({ content: '回复邮件 a@b.com' })
    expect(loose).toMatchObject({ projectId: null, content: '回复邮件 a@b.com' })

    await expect(api.capture.submit({ content: '@支付系统' })).rejects.toThrow('记录内容不能为空')
  })
})

describe('设置与快捷键', () => {
  it('忽略 fileRoot，并应用快捷键与开机启动', async () => {
    context.rebindGlobalShortcuts()
    expect([...electron.shortcuts.keys()]).toEqual(['CommandOrControl+Shift+Space'])

    const settings = await api.settings.update({
      fileRoot: 'C:\\evil',
      shortcutQuickCapture: 'Ctrl+Alt+R',
      launchAtLogin: true
    })
    expect(settings.fileRoot).toBeNull()
    expect([...electron.shortcuts.keys()]).toEqual(['CommandOrControl+Alt+R'])
    expect(electron.loginItem).toBe(true)
  })

  it('注册失败时恢复原快捷键且不保存任何设置', async () => {
    context.rebindGlobalShortcuts()
    electron.takenShortcuts.add('CommandOrControl+Alt+R')
    await expect(
      api.settings.update({ theme: 'dark', shortcutQuickCapture: 'Ctrl+Alt+R' })
    ).rejects.toThrow('注册失败')
    expect([...electron.shortcuts.keys()]).toEqual(['CommandOrControl+Shift+Space'])
    expect(await api.settings.get()).toMatchObject({
      theme: 'light',
      shortcutQuickCapture: 'Ctrl+Shift+Space'
    })
    await expect(api.settings.update({ backupReminderTime: '25:00' })).rejects.toThrow('HH:mm')
  })

  it('迁移文件到新目录后继续可用', async () => {
    await useFileRoot()
    const project = await api.projects.create({ name: '归档' })
    const next = join(dir, 'moved')
    const settings = await api.settings.changeFileRoot(next, 'move-files')
    expect(settings.fileRoot).toBe(next)
    expect(existsSync(join(next, '归档', '工作附件'))).toBe(true)
    expect((await api.files.listTree(project.id)).folders).toHaveLength(4)
  })
})

describe('文件管理', () => {
  it('文件关联按页筛选，保留跨项目已有记录，排除回收站与其他项目未关联项', async () => {
    await useFileRoot()
    const project = await api.projects.create({ name: '文件关联分页' })
    const folder = (await api.files.listTree(project.id)).folders[0]
    electron.openPaths = [await sourceFile('关联.txt')]
    const [file] = await api.files.chooseAndImport(project.id, folder.id)
    const date = '2026-12-30'
    for (let i = 0; i < 51; i++) {
      await api.records.create({ projectId: project.id, date, content: '内容' + i })
    }
    const other = await api.records.create({ projectId: null, date, content: '外部关联' })
    await api.records.create({ projectId: null, date, content: '未关联' })
    const removed = await api.records.create({ projectId: project.id, date, content: '回收站' })
    await api.records.remove(removed.id)
    await api.files.setFileRecords(file.id, [other.id])
    const last = await api.files.linkCandidates(file.id, '', 2)
    expect(last.total).toBe(52)
    expect(last.items).toHaveLength(2)
    expect((await api.files.linkCandidates(file.id, '外部', 1)).items[0].id).toBe(other.id)
    expect((await api.files.linkCandidates(file.id, date, 1)).total).toBe(52)
  })

  it('对话框导入、收藏、打开缺失文件', async () => {
    await useFileRoot()
    const project = await api.projects.create({ name: '文件项目' })
    const folder = (await api.files.listTree(project.id)).folders[0]
    expect(await api.files.chooseAndImport(project.id, folder.id)).toEqual([])

    electron.openPaths = [await sourceFile('方案.md')]
    const [file] = await api.files.chooseAndImport(project.id, folder.id)
    expect((await api.files.toggleFavorite(file.id)).favorite).toBe(true)
    await api.files.open(file.id)

    await rm(join(fileRoot, '文件项目', folder.name, '方案.md'))
    await expect(api.files.open(file.id)).rejects.toThrow('缺失')
    await api.files.rescan(project.id)
    expect((await api.files.listTree(project.id)).files[0].missing).toBe(true)
  })
})

describe('安全、资产与搜索', () => {
  it('搜索仅在解锁时包含资产；锁定时广播事件', async () => {
    const project = await api.projects.create({ name: '运维' })
    await api.security.setup(PASSWORD)
    await api.assets.save(project.id, {
      isHardware: false,
      subtypeName: '运维账号',
      iconIndex: 0,
      title: '堡垒机账号',
      ref: 'root',
      extra: '10.0.0.1',
      secret: 's3cret',
      properties: [],
      visible: false
    })
    expect((await api.search.query('堡垒机')).map((hit) => hit.kind)).toEqual(['asset'])

    expect(await api.search.query('s3cret')).toEqual([])
    expect(JSON.stringify(await api.search.query('堡垒机'))).not.toContain('s3cret')
    let locked = 0
    api.security.onLocked(() => locked++)
    await api.security.lock()
    expect(locked).toBe(1)
    expect(await api.search.query('堡垒机')).toEqual([])
    expect(await api.search.query('root', { asset: 27 })).toEqual([])
    expect(await api.search.query('10.0.0.1')).toEqual([])
    await expect(api.assets.inspectWrenc()).rejects.toThrow('已锁定')
  })

  it('导出与读取 .wrenc', async () => {
    const project = await api.projects.create({ name: '导出项目' })
    await api.security.setup(PASSWORD)
    const asset = await api.assets.save(project.id, {
      isHardware: true,
      subtypeName: '服务器',
      iconIndex: 4,
      title: '应用服务器',
      ref: 'SN1',
      extra: '机房',
      secret: null,
      properties: [],
      visible: true
    })
    expect(await api.assets.exportWrenc(project.id, [asset.id])).toEqual({ savedPath: null })
    expect(await api.assets.inspectWrenc()).toBeNull()

    electron.savePath = join(dir, 'out.wrenc')
    await api.assets.exportWrenc(project.id, [asset.id])
    expect((await readFile(electron.savePath)).subarray(0, 4).toString()).toBe('WR01')

    electron.openPaths = [electron.savePath]
    const preview = await api.assets.inspectWrenc()
    expect(preview?.bundle?.entries.map((entry) => entry.title)).toEqual(['应用服务器'])
  })

  it('复制的密码到期后从异步剪贴板清除', async () => {
    await expect(api.security.copySecret('locked')).rejects.toThrow()
    await api.security.setup('test-password')
    await api.settings.update({ clipboardExpirySeconds: 1 })
    vi.useFakeTimers()
    expect(await api.security.copySecret('s3cret')).toEqual({ expirySeconds: 1 })
    expect(electron.board).toBe('s3cret')
    await vi.advanceTimersByTimeAsync(1000)
    expect(electron.board).toBe('')
  })
})

describe('备份恢复', () => {
  it('恢复后数据回退、监听重启并通知刷新', async () => {
    await useFileRoot()
    await api.projects.create({ name: '保留项目' })
    const backup = await api.backups.create()
    await api.projects.create({ name: '之后新建' })
    await api.security.setup(PASSWORD)
    electron.sent.length = 0

    await api.backups.restore(backup.fileName)

    expect((await api.projects.list()).map((p) => p.name)).toEqual(['保留项目'])
    expect(electron.sent).toContain('security:locked')
    expect(electron.sent).toContain('data:changed')
    expect([...electron.shortcuts.keys()]).toEqual(['CommandOrControl+Shift+Space'])
  })
})

describe('启动引导与迁移', () => {
  async function legacyVault(): Promise<string> {
    const vault = join(dir, 'vault')
    await mkdir(join(vault, 'projects', '旧项目', '设计资料'), { recursive: true })
    await writeFile(join(vault, 'projects', '旧项目', '设计资料', 'a.md'), 'a')
    await writeFile(
      join(dir, 'config.json'),
      JSON.stringify({ vaultPath: vault, lastSeenVersion: '0.4.13', theme: 'dark' })
    )
    return vault
  }

  it('新安装要求配置目录且不提示迁移', async () => {
    expect(await api.bootstrap.init()).toMatchObject({
      dbPath: context.dbPath,
      fileRoot: null,
      needsFileRoot: true,
      legacyDetection: null
    })
    expect(await api.update.bootstrap()).toMatchObject({ notes: [] })
  })

  it('检测旧库；跳过后不再提示', async () => {
    const vault = await legacyVault()
    expect((await api.bootstrap.init()).legacyDetection).toMatchObject({
      path: vault,
      projectCount: 1
    })
    await api.migration.skip()
    expect((await api.bootstrap.init()).legacyDetection).toBeNull()
    expect(await api.migration.detectLegacy()).toMatchObject({ path: vault })
  })

  it('迁移推送进度、启用新目录并保留版本记录', async () => {
    const vault = await legacyVault()
    await api.update.bootstrap()
    const stages: MigrationProgress[] = []
    api.migration.onProgress((progress) => stages.push(progress))

    const result = await api.migration.start({
      legacyPath: vault,
      fileRoot,
      fileMode: 'copy',
      skipAssets: true
    })

    expect(result).toMatchObject({ projects: 1, files: 1 })
    expect(stages.at(-1)?.percent).toBe(100)
    expect((await api.settings.get()).fileRoot).toBe(fileRoot)
    expect(context.settingsRepo.get('lastSeenVersion', null)).toBe('0.5.0')
    expect(electron.sent).toContain('data:changed')
    expect((await api.bootstrap.init()).legacyDetection).toBeNull()
  })
})
