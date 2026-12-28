import { app, globalShortcut } from 'electron'
import { execFile } from 'node:child_process'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

const MODIFIERS: Record<string, string> = {
  ctrl: 'CommandOrControl',
  control: 'CommandOrControl',
  cmd: 'CommandOrControl',
  command: 'CommandOrControl',
  cmdorctrl: 'CommandOrControl',
  commandorcontrol: 'CommandOrControl',
  alt: 'Alt',
  option: 'Alt',
  altgr: 'AltGr',
  shift: 'Shift',
  meta: 'Super',
  win: 'Super',
  super: 'Super'
}

const KEY_ALIASES: Record<string, string> = {
  arrowup: 'Up',
  arrowdown: 'Down',
  arrowleft: 'Left',
  arrowright: 'Right',
  escape: 'Esc',
  spacebar: 'Space',
  '+': 'Plus'
}

/** 把 'Ctrl+Shift+Space' 这类界面写法转换为 Electron accelerator */
export function toAccelerator(shortcut: string): string {
  const invalid = new Error(`快捷键「${shortcut}」格式无效，请使用如 Ctrl+Shift+Space 的组合键`)
  const parts = shortcut
    .trim()
    .replace(/\+\s*\+$/, '+Plus')
    .split('+')
    .map((part) => part.trim())

  const modifiers: string[] = []
  const keys: string[] = []
  for (const part of parts) {
    if (!part) throw invalid
    const lower = part.toLowerCase()
    const modifier = MODIFIERS[lower]
    if (modifier) modifiers.push(modifier)
    else keys.push(KEY_ALIASES[lower] ?? part.charAt(0).toUpperCase() + part.slice(1))
  }
  if (keys.length !== 1) throw invalid
  // 只带 Shift 或不带修饰键会劫持正常输入，功能键除外
  const isFunctionKey = /^F([1-9]|1\d|2[0-4])$/.test(keys[0])
  if (!isFunctionKey && !modifiers.some((item) => item !== 'Shift')) throw invalid
  return [...new Set(modifiers), keys[0]].join('+')
}

function tryRegister(accelerator: string, onTrigger: () => void): boolean {
  try {
    return globalShortcut.register(accelerator, onTrigger)
  } catch {
    return false
  }
}

/** 返回全局快捷键绑定函数；新组合注册失败时恢复原组合并抛错 */
export function createShortcutBinder(onTrigger: () => void): (shortcut: string) => void {
  let current: string | null = null
  return (shortcut) => {
    const next = toAccelerator(shortcut)
    if (next === current) return
    const previous = current
    if (previous) globalShortcut.unregister(previous)
    if (tryRegister(next, onTrigger)) {
      current = next
      return
    }
    current = previous && tryRegister(previous, onTrigger) ? previous : null
    throw new Error(`快捷键「${shortcut}」注册失败，可能已被系统或其他程序占用`)
  }
}

/**
 * 在开始菜单创建指向应用本体的快捷方式。
 * 便携版指向外层 exe（PORTABLE_EXECUTABLE_FILE），安装版指向当前 exe。
 */
export async function createStartMenuShortcut(): Promise<string> {
  if (process.platform !== 'win32') throw new Error('仅支持 Windows')
  if (!app.isPackaged) throw new Error('请在安装版或便携版中使用此功能')

  const target = process.env.PORTABLE_EXECUTABLE_FILE || app.getPath('exe')
  const programs = join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs')
  const link = join(programs, 'WorkRecord.lnk')

  const quote = (value: string): string => value.replace(/'/g, "''")
  const script = [
    '$shell = New-Object -ComObject WScript.Shell',
    `$shortcut = $shell.CreateShortcut('${quote(link)}')`,
    `$shortcut.TargetPath = '${quote(target)}'`,
    `$shortcut.WorkingDirectory = '${quote(dirname(target))}'`,
    `$shortcut.IconLocation = '${quote(target)},0'`,
    "$shortcut.Description = 'WorkRecord'",
    '$shortcut.Save()'
  ].join('; ')

  await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], {
    windowsHide: true
  })
  return link
}
