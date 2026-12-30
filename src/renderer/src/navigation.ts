/**
 * 渲染层共享约定：路由状态、Toast 接口、全局弹窗参数与应用级上下文。
 * 各页面通过 useAppActions() 跳转、提示、打开通用弹窗与订阅数据版本。
 */
import { createContext, useContext, type ReactNode } from 'react'
import type {
  AppSettings,
  ProjectSummary,
  ReportKind,
  TodoInput,
  TodoItem,
  WorkRecordInput,
  WorkRecordItem
} from '@shared/api'

export type ProjectTab = 'overview' | 'records' | 'assets' | 'files' | 'settings'

/** 跳转到工作台时带入「写日报」的内容 */
export interface ComposePrefill {
  /** 每次跳转都不同，工作台据此重新应用预填 */
  key: number
  projectName: string
  files: { id: number; name: string; projectId: number }[]
}

export type SearchTarget = { kind: 'record' | 'todo' | 'file' | 'report' | 'project' | 'asset'; id: number; archived?: boolean }

export type RouteState = { searchTarget?: SearchTarget } & (
  | { page: 'workbench'; compose?: ComposePrefill }
  | { page: 'projects' }
  | { page: 'project-detail'; projectId: number; tab: ProjectTab; assetId?: number }
  | { page: 'reports'; kind?: ReportKind; anchorDate?: string }
  | { page: 'settings' }
)

export interface ToastApi {
  show(message: string, undo?: () => Promise<void>): void
  /** 接受任意异常对象，展示其中文消息 */
  error(error: unknown): void
}

export interface RecordFormOptions {
  moveOnly?: boolean
  title?: string
  /** 传入则为编辑，否则为补录 */
  record?: WorkRecordItem
  defaults?: Partial<
    Pick<WorkRecordInput, 'projectId' | 'date' | 'time' | 'kind' | 'content' | 'fileIds' | 'labels'>
  >
  /** 项目详情内使用时固定归属项目 */
  lockProject?: boolean
  onSaved?: (record: WorkRecordItem) => void
}

export interface TodoFormOptions {
  projectName?: string
  todo?: TodoItem
  defaults?: Partial<Pick<TodoInput, 'projectId' | 'quadrant' | 'content' | 'sourceRecordId'>>
  lockProject?: boolean
  onSaved?: (todo: TodoItem) => void
}

export interface ProjectFormOptions {
  project?: ProjectSummary
  onSaved?: (project: ProjectSummary) => void
}

export interface ConfirmOptions {
  title: string
  message: ReactNode
  confirmLabel?: string
  danger?: boolean
  onConfirm: () => unknown
}

export interface AppActions {
  activeProjectId?: number
  /** 跳转页面并关闭全部弹窗 */
  navigate(route: RouteState): void
  toast: ToastApi
  settings: AppSettings
  updateSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  /** 重新读取设置（切换文件目录、恢复备份后） */
  refreshSettings(): Promise<void>
  /** 任何数据变化后递增，页面以它作为重新查询的依赖 */
  dataVersion: number
  /** 本窗口内完成写操作后调用；主进程不会为普通增删改广播事件 */
  notifyDataChanged(): void
  /** 资产会话每次被锁定时递增 */
  lockVersion: number
  openDailyReport(date: string): void
  openLabelManager(): void
  openRecordTrash(): void
  openGlobalSearch(): void
  openQuickCapture(): void
  openProjectRecord(projectId: number, fileIds?: number[]): void
  openRecordForm(options?: RecordFormOptions): void
  openTodoForm(options?: TodoFormOptions): void
  openProjectForm(options?: ProjectFormOptions): void
  /** linking 为 true 时直接进入「管理记录关联」视图 */
  openFileInfo(target: { projectId: number; fileId: number; linking?: boolean }): void
  /** 手动导入旧版工作库 */
  openMigrationWizard(): void
  confirm(options: ConfirmOptions): void
}

export const AppActionsContext = createContext<AppActions | null>(null)

export function useAppActions(): AppActions {
  const actions = useContext(AppActionsContext)
  if (!actions) throw new Error('缺少 AppActionsContext')
  return actions
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function applyTheme(theme: AppSettings['theme']): void {
  document.documentElement.classList.toggle('dark', theme === 'dark')
}

/** 判断按键事件是否命中 'Ctrl+Shift+Space' 这类快捷键写法 */
export function matchesShortcut(event: KeyboardEvent, shortcut: string): boolean {
  let ctrl = false
  let alt = false
  let shift = false
  let meta = false
  let key = ''
  for (const part of shortcut.toLowerCase().split('+')) {
    const name = part.trim()
    if (['ctrl', 'control', 'cmd', 'command', 'cmdorctrl', 'commandorcontrol'].includes(name)) {
      ctrl = true
    } else if (name === 'alt' || name === 'option') alt = true
    else if (name === 'shift') shift = true
    else if (['meta', 'win', 'super'].includes(name)) meta = true
    else key = name
  }
  if (!key) return false
  if (ctrl !== event.ctrlKey || alt !== event.altKey) return false
  if (shift !== event.shiftKey || meta !== event.metaKey) return false

  const pressed = event.key === ' ' ? 'space' : event.key.toLowerCase()
  if (pressed === key) return true
  // 非拉丁键盘布局、Shift + 数字时按物理键匹配
  const code = event.code.toLowerCase()
  return !/^[a-z]$/.test(pressed) && (code === `key${key}` || code === `digit${key}`)
}
