import { useLayoutEffect, useRef } from 'react'
import type { ProjectStatus } from '@shared/api'
import type { ProjectTab, RouteState } from '../../navigation'
import { onLabelChange } from '../../labelChanges'

export const initialRecords = {
  keyword: '', label: '', kind: '', dateFrom: '', dateTo: '', day: '', calendar: false
}

interface ProjectPosition {
  tab: ProjectTab
  scroll: Partial<Record<ProjectTab, number>>
  records?: typeof initialRecords
  files?: {
    folderId: number | null
    query: string
    page?: number
    focusId?: number
    recent?: boolean
    onlyFavorites: boolean
    tag: string
    collapsed: number[]
    treeTop: number
    tableLeft: number
  }
  recentAssetIds?: number[]
  mode?: 'list' | 'graph'
  camera?: { x: number; y: number; z: number; fit: boolean }
}

// 仅限当前渲染进程。资产只记编号、视图、画布参数和页面位置，不缓存查询词、条目或解锁凭据。
const positions = new Map<number, ProjectPosition>()
export const projectList = { keyword: '', status: undefined as ProjectStatus | undefined, top: 0 }

export function positionOf(id: number): ProjectPosition {
  let state = positions.get(id)
  if (!state) {
    state = { tab: 'overview', scroll: {} }
    positions.set(id, state)
  }
  return state
}

// 只保留项目编号，展示时重新取名称，避免留下资产内容和旧名称。
export const recentProjects: number[] = []
export function visitProject(id: number) {
  const index = recentProjects.indexOf(id)
  if (index >= 0) recentProjects.splice(index, 1)
  recentProjects.unshift(id)
  recentProjects.splice(6)
}

export function visitAsset(projectId: number, id: number) {
  const state = positionOf(projectId)
  return state.recentAssetIds = [id, ...(state.recentAssetIds ?? []).filter(item => item !== id)].slice(0, 5)
}

export function clearRecentAssets() {
  for (const state of positions.values()) delete state.recentAssetIds
}

export function clearProjectPositions() {
  recentProjects.length = 0
  positions.clear()
  Object.assign(projectList, { keyword: '', status: undefined, top: 0 })
}

export function leavingProject(from: RouteState, to: RouteState): boolean {
  return from.page === 'project-detail' && (to.page !== 'project-detail' || from.projectId !== to.projectId)
}

onLabelChange((previous, next) => {
  for (const state of positions.values()) {
    if (state.records?.label === previous) state.records = { ...state.records, label: next }
  }
})

/** 等异步内容挂载后只恢复一次。刷新数据或改变筛选时不强行拉回原位置。 */
export function useProjectScroll(id: number, tab: ProjectTab, ready = true) {
  const restored = useRef(false)
  useLayoutEffect(() => {
    if (!ready || restored.current) return
    const main = document.querySelector<HTMLElement>('.app-main')
    if (!main) return
    main.scrollTop = positionOf(id).scroll[tab] ?? 0
    restored.current = true
  }, [ready, id, tab])
  useLayoutEffect(() => {
    const main = document.querySelector<HTMLElement>('.app-main')
    const state = positionOf(id)
    if (!main) return
    // 卸载时页头可能已被移除，浏览器会调整 scrollTop，故在滚动过程中记录。
    const remember = () => {
      if (restored.current) state.scroll[tab] = main.scrollTop
    }
    main.addEventListener('scroll', remember)
    return () => {
      main.removeEventListener('scroll', remember)
      if (restored.current) main.scrollTop = 0
      restored.current = false
    }
  }, [id, tab])
}
