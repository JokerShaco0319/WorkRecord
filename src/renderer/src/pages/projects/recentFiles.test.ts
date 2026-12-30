import { expect, it } from 'vitest'
import { recentFiles } from './recentFiles'

it('最近文件排除缺失项，时间相同按编号倒序，不改变目录顺序', () => {
  const files = Array.from({ length: 24 }, (_, id) => ({
    id, missing: id === 23, updatedAt: id === 0 ? '2026-12-31' : '2026-12-30'
  }))
  const result = recentFiles(files)
  expect(result).toHaveLength(20)
  expect(result.map(file => file.id).slice(0, 3)).toEqual([0, 22, 21])
  expect(files[1].id).toBe(1)
})
