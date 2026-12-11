import { app, BrowserWindow, Menu, Tray, nativeImage } from 'electron'
import type { PageId } from '../../shared/types'
import { logger } from '../logger'
import { createIconPng } from '../util/png'
import { focus } from './focus'
import { gameMode } from './gameMode'
import { telemetry } from './telemetry'

interface TrayActions {
  show: () => void
  navigate: (page: PageId) => void
  quit: () => void
  notifyStateChanged: () => void
}

let tray: Tray | null = null
let actions: TrayActions | null = null
let lastAccent = ''

export function initTray(trayActions: TrayActions): void {
  actions = trayActions
  refreshTray()
  focus.onChange = () => notifyModeChange()
  gameMode.onChange = () => notifyModeChange()
}

export function refreshTray(): void {
  if (!actions) return
  const focusActive = focus.getState().active
  const gameActive = gameMode.getState().active
  const accent = focusActive ? '#fbbf24' : gameActive ? '#34d399' : '#8b5cf6'
  if (!tray) {
    tray = new Tray(nativeImage.createFromBuffer(createIconPng(32, accent, true)))
    tray.setIgnoreDoubleClickEvents(false)
    tray.on('click', () => actions?.show())
    tray.on('double-click', () => actions?.show())
  } else if (accent !== lastAccent) {
    tray.setImage(nativeImage.createFromBuffer(createIconPng(32, accent, true)))
  }
  lastAccent = accent
  const modeLabel = focusActive ? 'Focus Mode' : gameActive ? 'Game Mode' : 'Monitoring'
  tray.setToolTip(`VEX OPTI — ${modeLabel}`)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: 'Open VEX OPTI',
        click: () => actions?.show()
      },
      { type: 'separator' },
      {
        label: 'Focus Mode',
        submenu: [
          {
            label: focusActive ? 'End Focus Mode' : 'Start 60 minute focus',
            click: async () => {
              try {
                if (focusActive) {
                  await focus.stop('Tray menu')
                } else {
                  await focus.start({
                    minutes: 60,
                    killProcessNames: [],
                    suppressNotifications: true,
                    pauseUpdates: false
                  })
                }
                notifyModeChange()
              } catch (error) {
                logger.warn('tray.focus-action-failed', error)
              }
            }
          },
          {
            label: 'Open Focus Mode',
            click: () => {
              actions?.show()
              actions?.navigate('focus')
            }
          }
        ]
      },
      {
        label: 'Game Mode',
        submenu: [
          {
            label: gameActive ? 'Revert Game Mode now' : 'Open Game Mode',
            click: async () => {
              if (gameActive) {
                try {
                  await gameMode.stop('Tray menu')
                  notifyModeChange()
                } catch (error) {
                  logger.warn('tray.game-action-failed', error)
                }
              } else {
                actions?.show()
                actions?.navigate('gameMode')
              }
            }
          }
        ]
      },
      { type: 'separator' },
      {
        label: 'Pause monitoring',
        type: 'checkbox',
        checked: telemetry.isPaused(),
        click: () => {
          telemetry.setPaused(!telemetry.isPaused())
          refreshTray()
          notifyModeChange()
        }
      },
      { type: 'separator' },
      {
        label: 'Settings',
        click: () => {
          actions?.show()
          actions?.navigate('settings')
        }
      },
      {
        label: 'Quit VEX OPTI',
        click: () => actions?.quit()
      }
    ])
  )
}

export function destroyTray(): void {
  if (tray) tray.destroy()
  tray = null
}

export function showWindow(): void {
  const windows = BrowserWindow.getAllWindows()
  if (windows.length === 0) return
  const window = windows[0]
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

function notifyModeChange(): void {
  refreshTray()
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('modes:changed', {})
  }
  actions?.notifyStateChanged()
}

void app
