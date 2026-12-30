import { beforeEach, expect, it } from 'vitest'
import { labelChanged } from '../../labelChanges'
import { visitAsset, clearRecentAssets, recentProjects, visitProject, clearProjectPositions, initialRecords, leavingProject, positionOf, projectList } from './projectBrowsing'

beforeEach(clearProjectPositions)

it('最近项目去重、限制六个、清除工作库状态后不残留', () => {
  for (const id of [1, 2, 3, 4, 5, 6, 7, 3]) visitProject(id)
  expect(recentProjects).toEqual([3, 7, 6, 5, 4, 2])
  clearProjectPositions()
  expect(recentProjects).toEqual([])
})

it('项目标签页、滚动位置和相机按项目隔离', () => {
  const a = positionOf(1)
  a.tab = 'assets'
  a.scroll.files = 500
  a.mode = 'graph'
  a.camera = { x: -90, y: 27, z: 0.8, fit: false }
  expect(positionOf(1)).toEqual(a)
  expect(positionOf(2)).toEqual({ tab: 'overview', scroll: {} })
})

it('标签改名同步未打开的筛选，恢复工作库后清除项目和列表位置', () => {
  projectList.keyword = '测试'
  projectList.top = 123
  positionOf(1).records = { ...initialRecords, label: '旧标签', day: '2026-01-10' }
  labelChanged('旧标签', '新标签')
  expect(positionOf(1).records).toMatchObject({ label: '新标签', day: '2026-01-10' })
  clearProjectPositions()
  expect(positionOf(1).records).toBeUndefined()
  expect(projectList).toMatchObject({ keyword: '', top: 0 })
})

it('离开项目和直接跨项目跳转需要锁定，同项目切换标签页不重复锁定', () => {
  const assets = { page: 'project-detail', projectId: 1, tab: 'assets' } as const
  expect(leavingProject(assets, { page: 'projects' })).toBe(true)
  expect(leavingProject({ ...assets, tab: 'files' }, { page: 'workbench' })).toBe(true)
  expect(leavingProject(assets, { ...assets, projectId: 2 })).toBe(true)
  expect(leavingProject(assets, { ...assets, tab: 'records' })).toBe(false)
  expect(leavingProject({ page: 'projects' }, assets)).toBe(false)
})

it('最近资产按项目仅保留五个编号，锁定清空历史但保留视图', () => {
  for (const id of [1, 2, 3, 4, 5, 6, 3]) visitAsset(1, id)
  visitAsset(2, 8)
  positionOf(1).mode = 'graph'
  expect(positionOf(1).recentAssetIds).toEqual([3, 6, 5, 4, 2])
  expect(positionOf(2).recentAssetIds).toEqual([8])
  clearRecentAssets()
  expect(positionOf(1).recentAssetIds).toBeUndefined()
  expect(positionOf(2).recentAssetIds).toBeUndefined()
  expect(positionOf(1).mode).toBe('graph')
})
