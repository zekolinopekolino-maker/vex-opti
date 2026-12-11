import {
  app,
  BrowserWindow,
  Menu,
  nativeImage,
  session,
  shell
} from 'electron'
import { join } from 'node:path'
import { closeDb, getDb } from './db'
import { registerIpc } from './ipc'
import { logger } from './logger'
import { additional } from './services/additional'
import { focus } from './services/focus'
import { gameMode } from './services/gameMode'
import { snapshots } from './services/snapshot'
import { settingsService } from './services/settings'
import { telemetry } from './services/telemetry'
import { destroyTray, initTray, refreshTray, showWindow } from './services/tray'
import { updater } from './services/updater'
import { createIconPng } from './util/png'

const APP_ID = 'com.vex.opti'
const WINDOW_WIDTH = 1404
const WINDOW_HEIGHT = 808

let mainWindow: BrowserWindow | null = null
let shuttingDown = false
let quitConfirmed = false

app.setAppUserModelId(APP_ID)

const singleInstance = app.requestSingleInstanceLock()
if (!singleInstance) {
  app.quit()
} else {
  app.on('second-instance', () => {
    showWindow()
    if (mainWindow?.isMinimized()) mainWindow.restore()
    mainWindow?.show()
    mainWindow?.focus()
  })

  app.whenReady().then(() => void bootstrap()).catch((error) => {
    logger.error('app.bootstrap-failed', error)
    app.quit()
  })
}

async function bootstrap(): Promise<void> {
  getDb()
  Menu.setApplicationMenu(null)
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)

  createWindow()
  registerIpc(() => mainWindow)
  initTray({
    show: () => {
      showWindow()
      if (mainWindow?.isMinimized()) mainWindow.restore()
      mainWindow?.show()
    },
    navigate: (page) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('app:navigate', page)
      }
    },
    quit: () => app.quit(),
    notifyStateChanged: () => refreshTray()
  })

  uiLog('app.start', `VEX OPTI ${app.getVersion()} started.`)

  try {
    await telemetry.start()
  } catch (error) {
    logger.warn('telemetry.start-failed', error)
  }
  try {
    await focus.recoverIfNeeded()
    await gameMode.recoverIfNeeded()
  } catch (error) {
    logger.warn('modes.recovery-failed', error)
  }
  snapshots.startScheduler()
  updater.init()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
    else showWindow()
  })
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
    minWidth: 1180,
    minHeight: 720,
    show: false,
    frame: false,
    transparent: false,
    backgroundColor: '#07070b',
    resizable: true,
    maximizable: true,
    fullscreenable: false,
    autoHideMenuBar: true,
    icon: nativeImage.createFromBuffer(createIconPng(64, '#8b5cf6', false)),
    title: 'VEX OPTI',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      backgroundThrottling: false
    }
  })
  mainWindow = window

  window.once('ready-to-show', () => {
    if (!process.argv.includes('--hidden')) window.show()
    window.focus()
  })

  window.on('maximize', () => window.webContents.send('window:maximized', true))
  window.on('unmaximize', () => window.webContents.send('window:maximized', false))

  window.on('close', (event) => {
    if (shuttingDown) return
    const behavior = settingsService.get().trayBehavior
    if (behavior === 'quit') {
      shuttingDown = true
      app.quit()
      return
    }
    event.preventDefault()
    window.hide()
    refreshTray()
  })

  window.on('closed', () => {
    mainWindow = null
  })

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternal(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  window.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedRendererUrl(url)) event.preventDefault()
  })

  const rendererUrl = process.env.ELECTRON_RENDERER_URL
  if (rendererUrl) {
    void window.loadURL(rendererUrl)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.on('before-quit', (event) => {
  if (quitConfirmed) return
  event.preventDefault()
  if (shuttingDown && mainWindow) {
    void finishQuit()
    return
  }
  shuttingDown = true
  void finishQuit()
})

async function finishQuit(): Promise<void> {
  try {
    await focus.shutdown()
  } catch (error) {
    logger.warn('app.focus-shutdown-failed', error)
  }
  try {
    await gameMode.shutdown()
  } catch (error) {
    logger.warn('app.gamemode-shutdown-failed', error)
  }
  try {
    additional.stopTimerInternal()
  } catch (error) {
    logger.warn('app.timer-shutdown-failed', error)
  }
  telemetry.stop()
  snapshots.stopScheduler()
  uiLog('app.quit', 'VEX OPTI shut down cleanly.')
  destroyTray()
  closeDb()
  quitConfirmed = true
  app.quit()
}

function uiLog(action: string, detail: string): void {
  try {
    getDb().addLog(action, detail, null, null)
  } catch (error) {
    logger.warn('app.ui-log-failed', error)
  }
}

function isAllowedRendererUrl(url: string): boolean {
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl && url.startsWith(devUrl)) return true
  return url.startsWith('file://')
}

function isSafeExternal(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'steam:' || parsed.protocol === 'com.epicgames.launcher:'
  } catch {
    return false
  }
}
