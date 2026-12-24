import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { FileIndex } from './fileIndex'
import { serializeEntry, updateEntry } from '@shared/md/month'

it('keeps attachment backlinks through external moves, rebuilds and vault copies', async () => {
  const root = await mkdtemp(join(tmpdir(), 'workrecord-timeline-'))
  const vault = join(root, 'original')
  const copy = join(root, 'copy')
  const index = new FileIndex()
  try {
    const category = join(vault, 'projects', '门户', '设计')
    const other = join(vault, 'projects', '交接', '文档')
    const daily = join(vault, 'daily', '2026', '2026-11.md')
    await mkdir(category, { recursive: true })
    await mkdir(other, { recursive: true })
    await mkdir(join(vault, 'daily', '2026'), { recursive: true })
    await writeFile(join(category, '清单.md'), '用户故事')
    index.setVault(vault)
    const attachment = await index.bind('门户', '设计', '清单.md')
    const id = randomUUID()
    const line = serializeEntry({ id, project: '门户', content: '确认范围', attachmentIds: [attachment] })
    await writeFile(daily, ['## 11-16 ~ 11-22', '### 11-16 周一', line].join('\n'))
    await vi.waitFor(async () => expect(await index.timeline('门户')).toHaveLength(1))
    const [original] = await index.timeline('门户')
    const edit = updateEntry(await readFile(daily,'utf8'), '2026-11', original.date, original, '- [[门户]] 范围已确认')
    await writeFile(daily, edit)
    await rename(join(category,'清单.md'), join(other,'交付清单.md'))
    await vi.waitFor(async () => {
      expect(await index.search('用户故事')).toEqual([expect.objectContaining({ project:'交接', path:'交付清单.md' })])
      expect(await index.timeline('交接')).toEqual([expect.objectContaining({
        id, content:'范围已确认', project:'门户',
        attachments:[expect.objectContaining({ id:attachment, name:'交付清单.md', missing:false })]
      })])
    })
    index.dispose()
    await cp(vault, copy, { recursive: true })
    await rm(join(copy,'.workrecord','search.sqlite'))
    index.setVault(copy)
    expect((await index.timeline('门户'))[0].attachments[0].missing).toBe(false)
    const moved = join(copy,'projects','交接','文档','交付清单.md')
    await rename(moved, moved+'.txt')
    await vi.waitFor(async () => expect((await index.timeline('门户'))[0].attachments[0].name).toBe('交付清单.md.txt'))
    await rm(moved+'.txt')
    await writeFile(moved+'.txt','另一个文件')
    await vi.waitFor(async () => expect((await index.timeline('门户'))[0].attachments[0].missing).toBe(true))
  } finally {
    index.dispose()
    await rm(root, {recursive:true,force:true})
  }
})
