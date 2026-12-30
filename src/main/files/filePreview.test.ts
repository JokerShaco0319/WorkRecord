import { beforeEach, afterEach, it, expect } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile, truncate, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readPreview } from './filePreview'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'wr-preview-'))
  await mkdir(join(root, 'project'))
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

it('文本限制按字节截断，不破坏末尾中文或执行 HTML', async () => {
  const path = join(root, 'project', 'notes.HTML')
  const value = '<script>test</script>' + '中'.repeat(50000)
  await writeFile(path, value)
  const result = await readPreview(root, path)
  expect(result).toMatchObject({ kind: 'text', truncated: true })
  if (result.kind === 'text') {
    expect(value.startsWith(result.text)).toBe(true)
    expect(Buffer.byteLength(result.text)).toBeGreaterThan(131068)
  }
  await writeFile(path, Buffer.from('\ufeff中文', 'utf16le'))
  expect(await readPreview(root, path)).toMatchObject({ text: '中文', truncated: false })
})

it('缺失、伪装 PDF、二进制文本与超限文件均不返回原始内容', async () => {
  const path = join(root, 'project', 'example.pdf')
  expect((await readPreview(root, path)).kind).toBe('missing')
  await writeFile(path, 'invalid')
  expect((await readPreview(root, path)).kind).toBe('unsupported')
  await writeFile(path, '%PDF-1.4')
  expect((await readPreview(root, path)).kind).toBe('pdf')
  await truncate(path, 16 * 1024 * 1024 + 1)
  expect((await readPreview(root, path)).kind).toBe('large')
  await writeFile(path + '.txt', 'a\0b')
  expect((await readPreview(root, path + '.txt')).kind).toBe('unsupported')
})

it('不读取项目目录链接下的文件，图片返回正确类型', async () => {
  const dir = join(root, 'project')
  await writeFile(join(dir, 'image.PNG'), 'sample')
  await symlink(dir, join(root, 'alias'), 'junction')
  expect((await readPreview(root, join(root, 'alias', 'image.PNG'))).kind).toBe('unsupported')
  expect(await readPreview(root, join(dir, 'image.PNG'))).toMatchObject({ kind: 'image', mime: 'image/png' })
})
