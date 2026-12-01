import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createFolder, createProject, importFiles, readProject, resolveInsideCategory } from './projects'
import { applyMetaPatch, markRecent, togglePinnedFolder, updateFileMeta } from './fileMeta'
import { transferItems } from './transfer'

let vault: string
let sourceDir: string

beforeEach(async () => {
  vault = await mkdtemp(join(tmpdir(), 'workrecord-transfer-'))
  sourceDir = await mkdtemp(join(tmpdir(), 'workrecord-transfer-src-'))
  await mkdir(join(vault, 'projects'), { recursive: true })
  await createProject(vault, '项目A', '2026-12-01')
  await createProject(vault, '项目B', '2026-12-01')
})

afterEach(async () => {
  await rm(vault, { recursive: true, force: true })
  await rm(sourceDir, { recursive: true, force: true })
})

async function makeFile(name: string, content: string): Promise<string> {
  const path = join(sourceDir, name)
  await writeFile(path, content, 'utf-8')
  return path
}

async function seedProjectA(): Promise<void> {
  await createFolder(vault, '项目A', '需求', '', '草图')
  const a = await makeFile('a.md', 'a')
  const b = await makeFile('b.md', 'b')
  const c = await makeFile('c.md', 'c')
  await importFiles(vault, '项目A', '需求', '', [a, b])
  await importFiles(vault, '项目A', '需求', '草图', [c])

  await updateFileMeta(vault, '项目A', (doc) => {
    applyMetaPatch(doc, [{ category: '需求', path: 'a.md' }], {
      addTags: ['重要'],
      color: 'green',
      favorite: true
    })
    applyMetaPatch(doc, [{ category: '需求', path: '草图/c.md' }], {
      addTags: ['流程'],
      color: 'blue'
    })
    markRecent(doc, '需求', 'a.md')
    togglePinnedFolder(doc, '需求', '草图')
  })
}

describe('transferItems', () => {
  it('跨项目复制文件保留标签颜色，不复制收藏和最近', async () => {
    await seedProjectA()

    await transferItems(
      vault,
      '项目A',
      [{ kind: 'file', category: '需求', path: 'a.md' }],
      '项目B',
      '资料',
      '',
      'copy'
    )

    const source = await readProject(vault, '项目A')
    const target = await readProject(vault, '项目B')
    const copied = target.files.find((file) => file.path === 'a.md')

    expect(source.files.some((file) => file.path === 'a.md')).toBe(true)
    expect(copied).toMatchObject({ tags: ['重要'], color: 'green', favorite: false })
    expect(target.recent).toEqual([])
  })

  it('跨项目剪切文件迁移收藏与最近记录', async () => {
    await seedProjectA()

    await transferItems(
      vault,
      '项目A',
      [{ kind: 'file', category: '需求', path: 'a.md' }],
      '项目B',
      '资料',
      '',
      'cut'
    )

    const source = await readProject(vault, '项目A')
    const target = await readProject(vault, '项目B')

    expect(source.files.some((file) => file.path === 'a.md')).toBe(false)
    expect(source.recent).toEqual([])
    expect(target.files.find((file) => file.path === 'a.md')).toMatchObject({
      tags: ['重要'],
      color: 'green',
      favorite: true
    })
    expect(target.recent).toEqual(['资料/a.md'])
  })

  it('跨项目剪切文件夹连同标签、最近和固定目录一起迁移', async () => {
    await seedProjectA()

    await transferItems(
      vault,
      '项目A',
      [{ kind: 'folder', category: '需求', path: '草图' }],
      '项目B',
      '资料',
      '',
      'cut'
    )

    const source = await readProject(vault, '项目A')
    const target = await readProject(vault, '项目B')

    expect(source.folders.some((folder) => folder.path === '草图')).toBe(false)
    expect(source.files.some((file) => file.path === '草图/c.md')).toBe(false)
    expect(target.folders.find((folder) => folder.path === '草图')?.pinned).toBe(true)
    expect(target.files.find((file) => file.path === '草图/c.md')).toMatchObject({
      tags: ['流程'],
      color: 'blue'
    })
  })

  it('嵌套选中项去重，文件夹只移动一次', async () => {
    await seedProjectA()

    await transferItems(
      vault,
      '项目A',
      [
        { kind: 'folder', category: '需求', path: '草图' },
        { kind: 'file', category: '需求', path: '草图/c.md' }
      ],
      '项目B',
      '资料',
      '',
      'copy'
    )

    const target = await readProject(vault, '项目B')
    const paths = target.files.filter((file) => file.path.startsWith('草图/')).map((file) => file.path)
    expect(paths).toEqual(['草图/c.md'])
  })

  it('重名时自动编号', async () => {
    await seedProjectA()
    const existing = await makeFile('a.md', 'existing')
    await importFiles(vault, '项目B', '资料', '', [existing])

    await transferItems(
      vault,
      '项目A',
      [{ kind: 'file', category: '需求', path: 'a.md' }],
      '项目B',
      '资料',
      '',
      'copy'
    )

    const names = (await readProject(vault, '项目B'))
      .files.filter((file) => file.category === '资料')
      .map((file) => file.name)
      .sort()
    expect(names).toEqual(['a (1).md', 'a.md'])
  })

  it('拒绝把文件夹复制到自身后代，且不创建目标目录', async () => {
    await seedProjectA()
    const target = resolveInsideCategory(vault, '项目A', '需求', '草图/子目录')

    await expect(
      transferItems(
        vault,
        '项目A',
        [{ kind: 'folder', category: '需求', path: '草图' }],
        '项目A',
        '需求',
        '草图/子目录',
        'copy'
      )
    ).rejects.toThrow(/自身或子目录/)

    expect(existsSync(target)).toBe(false)
  })

  it('同项目复制不复制收藏与固定目录', async () => {
    await seedProjectA()

    await transferItems(
      vault,
      '项目A',
      [{ kind: 'folder', category: '需求', path: '草图' }],
      '项目A',
      '需求',
      '',
      'copy'
    )

    const project = await readProject(vault, '项目A')
    const copied = project.files.find((file) => file.path === '草图 (1)/c.md')
    expect(copied).toMatchObject({ tags: ['流程'], color: 'blue', favorite: false })
    expect(project.folders.find((folder) => folder.path === '草图 (1)')?.pinned).toBe(false)
  })
})
