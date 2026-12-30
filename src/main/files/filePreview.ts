import { lstat, open } from 'node:fs/promises'
import { extname, join, relative, sep } from 'node:path'
import type { FilePreview } from '@shared/api'

const images = new Map(Object.entries({
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp', '.avif': 'image/avif'
}))
const textTypes = new Set('txt md markdown log csv tsv json jsonl yaml yml toml ini conf xml html css js jsx ts tsx vue py rs go java c h cpp cs sql sh ps1'.split(' '))
const textLimit = 128 * 1024

/** Only called with a managed path resolved from a database ID. Never follow folder links. */
export async function readPreview(root: string, path: string): Promise<FilePreview> {
  const unsupported = { kind: 'unsupported', message: '暂不支持此格式，可用默认程序打开。' } as const
  try {
    const parts = relative(root, path).split(sep)
    if (parts.includes('..') || parts.length < 2 || parts[0].includes(':')) return unsupported
    let current = root
    for (const part of parts) {
      current = join(current, part)
      const info = await lstat(current)
      if (info.isSymbolicLink() || (!info.isDirectory() && !info.isFile())) return unsupported
    }
    const ext = extname(path).toLowerCase()
    const mime = images.get(ext)
    const text = textTypes.has(ext.slice(1))
    if (!text && !mime && ext !== '.pdf') return unsupported
    const handle = await open(path, 'r')
    try {
      const { size } = await handle.stat()
      if (!text && size > 16 * 1024 * 1024)
        return { kind: 'large', message: '文件超过 16 MiB，请用默认程序打开。' }
      const data = Buffer.alloc(text ? Math.min(size, textLimit) : size)
      let offset = 0
      while (offset < data.length) {
        const { bytesRead } = await handle.read(data, offset, data.length - offset, offset)
        if (!bytesRead) throw new Error()
        offset += bytesRead
      }
      if (text) {
        const truncated = size > textLimit
        const encoding = data[0] === 255 && data[1] === 254 ? 'utf-16le'
          : data[0] === 254 && data[1] === 255 ? 'utf-16be' : 'utf-8'
        const value = new TextDecoder(encoding).decode(data, { stream: truncated })
        if (value.includes('\0')) return unsupported
        return { kind: 'text', text: value, truncated }
      }
      if (!size || (!mime && !data.subarray(0, 1024).includes('%PDF-'))) return unsupported
      return { kind: mime ? 'image' : 'pdf', mime: mime ?? 'application/pdf', bytes: new Uint8Array(data) }
    } finally {
      await handle.close()
    }
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? ''))
      return { kind: 'missing', message: '文件已移动或缺失。请恢复到原位置后刷新目录。' }
    return { kind: 'error', message: '无法读取文件，请检查访问权限或文件是否被占用。' }
  }
}
