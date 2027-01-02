import { expect, it } from 'vitest'
import { fileScope, nodeAt } from './workspace'

it('父目录只展示本层文件，递归搜索不越过目录边界', () => {
  const ids = [1, 2, 3, 4]
  expect(ids.filter(fileScope(1, false, null, false))).toEqual([1])
  expect(ids.filter(fileScope(1, false, new Set([1, 3]), false))).toEqual([1, 3])
  expect(ids.filter(fileScope(1, false, null, true))).toEqual([1])
})

it('根目录与扁平视图分离', () => {
  const ids = [1, 2, 3]
  expect(ids.filter(fileScope(null, false, null, false))).toEqual([])
  expect(ids.filter(fileScope(null, true, null, false))).toEqual(ids)
  expect(ids.filter(fileScope(null, false, null, true))).toEqual(ids)
})

it('画布缩放和平移后仍按节点中心定位', () => {
  for (const z of [0.05, 0.25, 1, 2.5]) {
    const camera = { x: -240, y: 175, z }
    const node = nodeAt({ x: 48, y: 32 }, camera)
    expect((node.x + 87) * z + camera.x).toBeCloseTo(48)
    expect((node.y + 39) * z + camera.y).toBeCloseTo(32)
  }
})
