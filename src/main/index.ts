import { app, BrowserWindow, dialog, Menu, Tray, globalShortcut, nativeImage, shell } from 'electron'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { formatDateKey } from '@shared/date'
import windowIcon from '../../resources/icon.png?asset'
import trayIcon from '../../resources/tray.png?asset'
import { openCapture } from './capture'
import { resolveDataPaths, resolveDatabasePaths } from './dataPaths'
import { createAppContext, registerIpc, type AppContext } from './ipc/index'
import { notifyBackupReminder, notifyDueTodos } from './reminders'

app.setName('WorkRecord')
app.setAppUserModelId('com.workrecord.app')

/**
 * 安装版：配置放 %APPDATA%，缓存/更新包放 %LOCALAPPDATA%，更新或卸载应用不会丢失；
 * 便携版：继续使用 exe 旁的 data 目录；开发态沿用系统默认位置。
 */
const legacyUserData = app.getPath('userData')
const dataPaths = resolveDataPaths({
  env: process.env,
  isPackaged: app.isPackaged,
  appData: app.getPath('appData'),
  localAppData: process.env.LOCALAPPDATA ?? app.getPath('appData')
})

if (dataPaths) {
  try {
    mkdirSync(dataPaths.userData, { recursive: true })
    app.setPath('userData', dataPaths.userData)
    mkdirSync(dataPaths.sessionData, { recursive: true })
    app.setPath('sessionData', dataPaths.sessionData)
    mkdirSync(dataPaths.crashDumps, { recursive: true })
    app.setPath('crashDumps', dataPaths.crashDumps)
  } catch (err) {
    console.error('无法在用户目录写入数据，回退到系统默认位置：', err)
  }

  // 旧版本把配置放在安装目录或 %APPDATA%，首次启动时复制过来，避免丢失数据目录选择
  try {
    const target = join(dataPaths.userData, 'config.json')
    if (!existsSync(target)) {
      const candidates = [
        join(dirname(app.getPath('exe')), 'data', 'config.json'),
        join(legacyUserData, 'config.json')
      ]
      for (const candidate of candidates) {
        if (existsSync(candidate)) {
          copyFileSync(candidate, target)
          break
        }
      }
    }
  } catch (err) {
    console.error('迁移旧配置失败：', err)
  }
}

// 只允许一个实例：重复启动时把已有窗口唤到前台
const isPrimaryInstance = app.requestSingleInstanceLock()
if (!isPrimaryInstance) {
  app.quit()
}

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let isQuitting = false
let context: AppContext | null = null

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }
  mainWindow.show()
  mainWindow.focus()
}

function createTray(): void {
  if (tray) return

  tray = new Tray(nativeImage.createFromPath(trayIcon))
  tray.setToolTip('WorkRecord')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '打开 WorkRecord', click: showMainWindow },
      { label: '快速记录', click: () => openCapture() },
      { type: 'separator' },
      {
        label: '退出',
        click: () => {
          isQuitting = true
          app.quit()
        }
      }
    ])
  )
  tray.on('click', showMainWindow)
}

function createWindow(): void {
  const startHidden = process.argv.includes('--hidden')

  mainWindow = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 820,
    minHeight: 560,
    show: !startHidden,
    title: 'WorkRecord',
    icon: windowIcon,
    backgroundColor: context?.settingsRepo.getAll().theme === 'dark' ? '#1b1a18' : '#f7f6f3',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // 只把网页链接交给系统，拒绝 file: 等其他协议
    try {
      if (/^https?:$/.test(new URL(url).protocol)) void shell.openExternal(url)
    } catch {
      // 无法解析的地址直接忽略
    }
    return { action: 'deny' }
  })

  mainWindow.on('close', (event) => {
    if (isQuitting) return
    event.preventDefault()
    mainWindow?.hide()
  })

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  // 仅用于自动化截图验证，设置 WORKRECORD_CAPTURE 后渲染完成即截图退出
  const capturePath = process.env.WORKRECORD_CAPTURE
  if (capturePath) {
    mainWindow.webContents.once('did-finish-load', async () => {
      mainWindow?.show()
      const captureDelay = Number(process.env.WORKRECORD_CAPTURE_DELAY ?? 1500)
      await new Promise((resolve) => setTimeout(resolve, Number.isFinite(captureDelay) ? captureDelay : 1500))

      const clickSelectors = process.env.WORKRECORD_CAPTURE_CLICK?.split('|') ?? []
      for (const selector of clickSelectors) {
        await mainWindow?.webContents.executeJavaScript(
          `document.querySelector(${JSON.stringify(selector)})?.click()`
        )
        await new Promise((resolve) => setTimeout(resolve, 600))
      }

      if (process.env.WORKRECORD_CAPTURE_INPUT) {
        const value = JSON.stringify(process.env.WORKRECORD_CAPTURE_INPUT)
        const pressEnter = process.env.WORKRECORD_CAPTURE_NO_ENTER ? 'false' : 'true'
        const inputSelector = process.env.WORKRECORD_CAPTURE_INPUT_SELECTOR
        const resolveInput = inputSelector
          ? `document.querySelector(${JSON.stringify(inputSelector)})`
          : `(document.activeElement && document.activeElement.tagName === 'INPUT' ? document.activeElement : document.querySelector('input'))`
        await mainWindow?.webContents.executeJavaScript(`(() => {
          const input = ${resolveInput}
          if (!input) return
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
          setter.call(input, ${value})
          input.dispatchEvent(new Event('input', { bubbles: true }))
          if (${pressEnter}) {
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
          }
        })()`)
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }

      const fillPayload = process.env.WORKRECORD_CAPTURE_FILL
      if (fillPayload) {
        const steps = JSON.parse(fillPayload) as Array<{
          click?: string
          script?: string
          selector?: string
          index?: number
          value?: string
          enter?: boolean
        }>

        for (const step of steps) {
          if (step.click) {
            await mainWindow?.webContents.executeJavaScript(
              `document.querySelector(${JSON.stringify(step.click)})?.click()`
            )
          } else if (step.script) {
            await mainWindow?.webContents.executeJavaScript(step.script)
          } else if (step.value !== undefined) {
            const selector = step.selector ?? 'input'
            const index = step.index ?? 0
            const pressEnter = step.enter
              ? "el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))"
              : ''

            await mainWindow?.webContents.executeJavaScript(`(() => {
              const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}]
              if (!el) return
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
              setter.call(el, ${JSON.stringify(step.value)})
              el.dispatchEvent(new Event('input', { bubbles: true }))
              ${pressEnter}
            })()`)
          }

          await new Promise((resolve) => setTimeout(resolve, 600))
        }
      }

      const image = await mainWindow?.webContents.capturePage()
      if (image) await writeFile(capturePath, image.toPNG())
      app.quit()
    })
  }
}

function startReminders(services: AppContext): void {
  const run = (check: () => void): void => {
    try {
      check()
    } catch (err) {
      console.error('提醒检查失败：', err)
    }
  }
  const dueTodos = (): void =>
    run(() => notifyDueTodos(services, formatDateKey(new Date()), showMainWindow))
  const backup = (): void => run(() => notifyBackupReminder(services, new Date(), showMainWindow))

  const archive = (): void => run(() => {
    if (services.settingsRepo.get('autoArchiveTodos', false) &&
        services.todosRepo.autoArchive(formatDateKey(new Date()))) {
      services.broadcastDataChanged()
    }
  })
  archive()
  setInterval(archive, 60 * 1000)
  dueTodos()
  setInterval(dueTodos, 4 * 60 * 60 * 1000)
  backup()
  setInterval(backup, 60 * 1000)
}

app.whenReady().then(() => {
  if (!isPrimaryInstance) return

  try {
    context = createAppContext({
      ...resolveDatabasePaths(app.getPath('userData'), process.env),
      legacyConfigPath: join(app.getPath('userData'), 'config.json'),
      getMainWindow: () => mainWindow,
      onQuickCapture: openCapture
    })
  } catch (err) {
    dialog.showErrorBox('WorkRecord 启动失败', `无法打开数据库：${(err as Error).message}`)
    app.quit()
    return
  }

  // 用户可能在系统设置里改过开机启动项，以系统实际状态为准
  context.settingsRepo.set(
    'launchAtLogin',
    app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin
  )
  registerIpc(context)
  createTray()
  createWindow()

  try {
    context.rebindGlobalShortcuts()
  } catch (err) {
    console.error(err)
  }
  void context.startFileSync()
  startReminders(context)

  if (process.env.WORKRECORD_OPEN_CAPTURE) openCapture()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('second-instance', () => {
  showMainWindow()
})

app.on('before-quit', () => {
  isQuitting = true
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  context?.dispose()
  context = null
})

app.on('window-all-closed', () => {
  // 常驻托盘：关掉窗口不退出，从托盘菜单或快捷键继续使用
})
