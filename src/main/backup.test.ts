import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBackup, listBackups, restoreBackup } from './backup'

let vault: string

beforeEach(async () => {
  vault = await mkdtemp(join(tmpdir(), 'workrecord-backup-'))

  await mkdir(join(vault, 'daily', '2026'), { recursive: true })
  await writeFile(join(vault, 'daily', '2026', '2026-11.md'), '- 完成登录联调', 'utf-8')

  await mkdir(join(vault, 'weekly', '2026'), { recursive: true })
  await writeFile(join(vault, 'weekly', '2026', '2026-W47.md'), '# 第 47 周', 'utf-8')

  await mkdir(join(vault, 'projects', '项目A', '需求'), { recursive: true })
  await writeFile(join(vault, 'projects', '项目A', '_project.md'), '# 项目A', 'utf-8')
  await writeFile(join(vault, 'projects', '项目A', '需求', '说明.md'), '# 说明', 'utf-8')
  await writeFile(join(vault, 'projects', '项目A', '需求', '附件.txt'), 'not markdown', 'utf-8')

  await writeFile(join(vault, 'todo.md'), '# 待办清单', 'utf-8')
})

afterEach(async () => {
  await rm(vault, { recursive: true, force: true })
})

describe('createBackup', () => {
  it('把 Markdown 记录快照到当天目录', async () => {
    await createBackup(vault, '2026-11-16')
    const target = join(vault, '.workrecord', 'backups', '2026-11-16')

    expect(await readFile(join(target, 'todo.md'), 'utf-8')).toContain('待办清单')
    expect(await readFile(join(target, 'daily', '2026', '2026-11.md'), 'utf-8')).toContain(
      '完成登录联调'
    )
    expect(await readFile(join(target, 'weekly', '2026', '2026-W47.md'), 'utf-8')).toContain(
      '第 47 周'
    )
    expect(
      await readFile(join(target, 'projects', '项目A', '需求', '说明.md'), 'utf-8')
    ).toContain('说明')
  })

  it('不备份非 Markdown 文件', async () => {
    await createBackup(vault, '2026-11-16')
    const target = join(vault, '.workrecord', 'backups', '2026-11-16')
    const names = await readdir(join(target, 'projects', '项目A', '需求'))

    expect(names).toContain('说明.md')
    expect(names).not.toContain('附件.txt')
  })

  it('把项目文件元数据一并备份和恢复', async () => {
    const metaDir = join(vault, 'projects', '项目A', '.workrecord')
    await mkdir(metaDir, { recursive: true })
    const meta = {
      version: 1,
      files: {
        '需求/说明.md': { tags: ['重要'], color: 'green', favorite: true }
      },
      folders: {},
      recent: ['需求/说明.md']
    }
    await writeFile(join(metaDir, 'file-meta.json'), JSON.stringify(meta), 'utf-8')

    const count = await createBackup(vault, '2026-11-16')
    const snapshot = join(
      vault,
      '.workrecord',
      'backups',
      '2026-11-16',
      'projects',
      '项目A',
      '.workrecord',
      'file-meta.json'
    )
    expect(JSON.parse(await readFile(snapshot, 'utf-8')).files['需求/说明.md'].tags).toEqual([
      '重要'
    ])
    expect(count).toBe(5)

    await writeFile(join(metaDir, 'file-meta.json'), JSON.stringify({ ...meta, files: {} }), 'utf-8')
    await restoreBackup(vault, '2026-11-16')

    expect(
      JSON.parse(await readFile(join(metaDir, 'file-meta.json'), 'utf-8')).files['需求/说明.md']
    ).toBeTruthy()
  })

  it('重复备份会覆盖当天快照', async () => {
    await createBackup(vault, '2026-11-16')
    await writeFile(join(vault, 'todo.md'), '# 待办清单（已修改）', 'utf-8')
    await createBackup(vault, '2026-11-16')

    const snapshot = await readFile(
      join(vault, '.workrecord', 'backups', '2026-11-16', 'todo.md'),
      'utf-8'
    )
    expect(snapshot).toBe('# 待办清单（已修改）')
  })

  it('只保留最近 7 份快照', async () => {
    const root = join(vault, '.workrecord', 'backups')
    for (let day = 1; day <= 9; day++) {
      await mkdir(join(root, `2026-11-0${day}`), { recursive: true })
    }

    await createBackup(vault, '2026-11-10')

    const dirs = (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)

    expect(dirs).toHaveLength(7)
    expect(dirs).toContain('2026-11-10')
    expect(dirs).not.toContain('2026-11-01')
  })
})

describe('备份列表与恢复', () => {
  it('按日期倒序列出备份', async () => {
    await createBackup(vault, '2026-11-15')
    await createBackup(vault, '2026-11-16')

    const list = await listBackups(vault)
    expect(list.map((item) => item.date)).toEqual(['2026-11-16', '2026-11-15'])
    expect(list[0].files).toBeGreaterThan(0)
  })

  it('恢复会用快照覆盖当前文件', async () => {
    await createBackup(vault, '2026-11-16')
    await writeFile(join(vault, 'todo.md'), '# 改过了', 'utf-8')

    const count = await restoreBackup(vault, '2026-11-16')

    expect(count).toBeGreaterThan(0)
    expect(await readFile(join(vault, 'todo.md'), 'utf-8')).toBe('# 待办清单')
  })

  it('不存在的备份会报错', async () => {
    await expect(restoreBackup(vault, '2020-01-01')).rejects.toThrow()
  })
})
