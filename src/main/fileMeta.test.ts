import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyFileMeta, metaKey } from '@shared/fileMeta'
import {
  applyMetaPatch,
  markRecent,
  moveMetaKey,
  moveMetaPrefix,
  readFileMeta,
  removeMetaPrefix,
  togglePinnedFolder,
  transferMetaEntries,
  updateFileMeta,
  writeFileMeta
} from './fileMeta'

let vault: string
let project: string

beforeEach(async () => {
  vault = await mkdtemp(join(tmpdir(), 'workrecord-file-meta-'))
  project = '项目A'
  await mkdir(join(vault, 'projects', project, '.workrecord'), { recursive: true })
})

afterEach(async () => {
  await rm(vault, { recursive: true, force: true })
})

describe('readFileMeta / writeFileMeta', () => {
  it('缺少文件或坏 JSON 时返回空元数据', async () => {
    expect(await readFileMeta(vault, project)).toEqual(emptyFileMeta())

    await writeFile(
      join(vault, 'projects', project, '.workrecord', 'file-meta.json'),
      '{bad json',
      'utf-8'
    )
    expect(await readFileMeta(vault, project)).toEqual(emptyFileMeta())
  })

  it('清洗非法颜色、重复标签和重复最近记录', async () => {
    await writeFile(
      join(vault, 'projects', project, '.workrecord', 'file-meta.json'),
      JSON.stringify({
        version: 1,
        files: {
          '需求/a.md': { tags: ['#重要', '重要', ' 紧急 '], color: 'pink', favorite: true }
        },
        folders: { '需求/草图': { pinned: false }, '需求/资料': { pinned: true } },
        recent: ['需求/a.md', '需求/a.md']
      }),
      'utf-8'
    )

    const doc = await readFileMeta(vault, project)
    expect(doc.files['需求/a.md']).toEqual({
      tags: ['重要', '紧急'],
      color: null,
      favorite: true
    })
    expect(doc.folders).toEqual({ '需求/资料': { pinned: true } })
    expect(doc.recent).toEqual(['需求/a.md'])
  })

  it('写入后可重新读取', async () => {
    const doc = await updateFileMeta(vault, project, (current) => {
      applyMetaPatch(current, [{ category: '需求', path: 'a.md' }], {
        addTags: ['重要'],
        color: 'green',
        favorite: true
      })
      markRecent(current, '需求', 'a.md')
    })

    expect(doc.files['需求/a.md']).toEqual({
      tags: ['重要'],
      color: 'green',
      favorite: true
    })
    expect(doc.recent).toEqual(['需求/a.md'])
    expect(await readFileMeta(vault, project)).toEqual(doc)
  })
})

describe('applyMetaPatch', () => {
  it('追加/移除标签、设置颜色与收藏', async () => {
    await updateFileMeta(vault, project, (doc) => {
      applyMetaPatch(doc, [{ category: '需求', path: 'a.md' }], { addTags: ['重要', '紧急'] })
    })
    await updateFileMeta(vault, project, (doc) => {
      applyMetaPatch(doc, [{ category: '需求', path: 'a.md' }], {
        addTags: ['跟进'],
        removeTags: ['紧急'],
        color: 'blue',
        favorite: true
      })
    })

    expect((await readFileMeta(vault, project)).files['需求/a.md']).toEqual({
      tags: ['重要', '跟进'],
      color: 'blue',
      favorite: true
    })
  })

  it('清空后删除文件条目', async () => {
    await updateFileMeta(vault, project, (doc) => {
      applyMetaPatch(doc, [{ category: '需求', path: 'a.md' }], { addTags: ['重要'], color: 'red' })
      applyMetaPatch(doc, [{ category: '需求', path: 'a.md' }], {
        removeTags: ['重要'],
        color: null,
        favorite: false
      })
    })

    expect((await readFileMeta(vault, project)).files['需求/a.md']).toBeUndefined()
  })
})

describe('路径迁移', () => {
  it('单文件移动同步最近记录', async () => {
    const doc = emptyFileMeta()
    doc.files['需求/a.md'] = { tags: ['重要'], color: null, favorite: true }
    doc.recent = ['需求/a.md']

    moveMetaKey(doc, '需求/a.md', '需求/b.md')

    expect(doc.files['需求/b.md']).toEqual({ tags: ['重要'], color: null, favorite: true })
    expect(doc.files['需求/a.md']).toBeUndefined()
    expect(doc.recent).toEqual(['需求/b.md'])
  })

  it('文件夹移动重写文件、最近和固定目录', async () => {
    const doc = emptyFileMeta()
    doc.files['需求/草图/a.md'] = { tags: ['重要'], color: 'green', favorite: false }
    doc.recent = ['需求/草图/a.md']
    doc.folders['需求/草图'] = { pinned: true }

    moveMetaPrefix(doc, '需求/草图', '需求/设计稿')

    expect(doc.files['需求/设计稿/a.md']).toBeTruthy()
    expect(doc.files['需求/草图/a.md']).toBeUndefined()
    expect(doc.recent).toEqual(['需求/设计稿/a.md'])
    expect(doc.folders['需求/设计稿']).toEqual({ pinned: true })
  })

  it('删除前缀会带走后代与固定项', () => {
    const doc = emptyFileMeta()
    doc.files['需求/草图/a.md'] = { tags: [], color: 'red', favorite: false }
    doc.files['需求/草图2/b.md'] = { tags: [], color: null, favorite: true }
    doc.recent = ['需求/草图/a.md', '需求/草图2/b.md']
    doc.folders['需求/草图'] = { pinned: true }

    removeMetaPrefix(doc, '需求/草图')

    expect(doc.files['需求/草图/a.md']).toBeUndefined()
    expect(doc.files['需求/草图2/b.md']).toBeTruthy()
    expect(doc.recent).toEqual(['需求/草图2/b.md'])
    expect(doc.folders['需求/草图']).toBeUndefined()
  })

  it('固定目录可切换', () => {
    const doc = emptyFileMeta()
    togglePinnedFolder(doc, '需求', '草图')
    expect(doc.folders['需求/草图']).toEqual({ pinned: true })
    togglePinnedFolder(doc, '需求', '草图')
    expect(doc.folders['需求/草图']).toBeUndefined()
  })
})

describe('transferMetaEntries', () => {
  const source = () => {
    const doc = emptyFileMeta()
    doc.files['需求/草图/a.md'] = { tags: ['重要'], color: 'green', favorite: true }
    doc.recent = ['需求/草图/a.md']
    doc.folders['需求/草图/子目录'] = { pinned: true }
    return doc
  }

  it('复制只带标签和颜色', () => {
    const src = source()
    const target = emptyFileMeta()

    transferMetaEntries(src, target, '需求/草图', '资料/草图', 'copy')

    expect(target.files['资料/草图/a.md']).toEqual({
      tags: ['重要'],
      color: 'green',
      favorite: false
    })
    expect(target.recent).toEqual([])
    expect(target.folders).toEqual({})
    expect(src.files['需求/草图/a.md']).toBeTruthy()
  })

  it('剪切迁移标签、收藏、最近与固定目录', () => {
    const src = source()
    const target = emptyFileMeta()

    transferMetaEntries(src, target, '需求/草图', '资料/草图', 'cut')

    expect(src.files['需求/草图/a.md']).toBeUndefined()
    expect(src.recent).toEqual([])
    expect(src.folders).toEqual({})
    expect(target.files['资料/草图/a.md']).toEqual({
      tags: ['重要'],
      color: 'green',
      favorite: true
    })
    expect(target.recent).toEqual(['资料/草图/a.md'])
    expect(target.folders['资料/草图/子目录']).toEqual({ pinned: true })
  })
})
