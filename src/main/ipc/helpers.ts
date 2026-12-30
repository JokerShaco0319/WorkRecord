import {
  dialog,
  ipcMain,
  type IpcMainInvokeEvent,
  type OpenDialogOptions,
  type OpenDialogReturnValue,
  type SaveDialogOptions,
  type SaveDialogReturnValue
} from 'electron'
import { isAbsolute } from 'node:path'
import type { AppContext } from './context'

const SYSTEM_ERRORS: Record<string, string> = {
  EPERM: '没有操作权限，或文件正被其他程序占用',
  EACCES: '没有操作权限，或文件正被其他程序占用',
  EBUSY: '文件正被其他程序占用',
  ENOENT: '文件或目录不存在',
  ENOSPC: '磁盘空间不足'
}

/** 把系统错误码转成中文提示；业务错误原样抛出 */
function toUserError(error: unknown): unknown {
  const { code, path } = (error ?? {}) as NodeJS.ErrnoException
  const message = code ? SYSTEM_ERRORS[code] : undefined
  if (!message) return error
  return new Error(path ? `${message}：${path}` : message)
}

/** 注册 IPC 处理器；通道名与 WorkRecordApi 的「命名空间:方法」一一对应 */
export function handle<A extends unknown[]>(
  channel: string,
  listener: (event: IpcMainInvokeEvent, ...args: A) => unknown
): void {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      return await listener(event, ...(args as A))
    } catch (error) {
      throw toUserError(error)
    }
  })
}

export function assertId(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) throw new Error('参数错误：无效的编号')
  return value as number
}

export function assertIds(value: unknown): number[] {
  if (!Array.isArray(value)) throw new Error('参数错误：应为编号列表')
  return value.map(assertId)
}

export function assertString(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new Error(`参数错误：${label}应为文本`)
  return value
}

export function assertStrings(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) throw new Error(`参数错误：${label}应为列表`)
  return value.map((item) => assertString(item, label))
}

export function assertPaths(value: unknown): string[] {
  const paths = assertStrings(value, '文件路径')
  if (!paths.every((path) => isAbsolute(path))) throw new Error('文件路径必须是绝对路径')
  return paths
}

export function assertOneOf<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
  if (!allowed.includes(value as T)) throw new Error(`${label}无效`)
  return value as T
}

export function showOpenDialog(
  context: AppContext,
  options: OpenDialogOptions,
  owner?: ReturnType<AppContext['getMainWindow']> | null
): Promise<OpenDialogReturnValue> {
  const parent = owner ?? context.getMainWindow()
  return parent && !parent.isDestroyed()
    ? dialog.showOpenDialog(parent, options)
    : dialog.showOpenDialog(options)
}

export function showSaveDialog(
  context: AppContext,
  options: SaveDialogOptions
): Promise<SaveDialogReturnValue> {
  const parent = context.getMainWindow()
  return parent && !parent.isDestroyed()
    ? dialog.showSaveDialog(parent, options)
    : dialog.showSaveDialog(options)
}

/** 选择单个目录；取消返回 null */
export async function chooseDirectory(context: AppContext, title: string): Promise<string | null> {
  const result = await showOpenDialog(context, {
    title,
    properties: ['openDirectory', 'createDirectory']
  })
  return result.canceled ? null : (result.filePaths[0] ?? null)
}
