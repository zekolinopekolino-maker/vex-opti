import { app, BrowserWindow, dialog, shell } from 'electron'
import type { OpenDialogOptions } from 'electron'
import { mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import type { AppSettings } from '../../shared/types'
import { getDb } from '../db'
import { logger } from '../logger'
import { getMachineIdentity } from '../util/machine'

const TRAY_BEHAVIORS = ['minimize', 'close', 'quit'] as const
const UPDATE_CHANNELS = ['stable', 'beta'] as const
const LOG_LEVELS = ['error', 'warn', 'info', 'debug'] as const

export class SettingsService {
  get(): AppSettings {
    const defaultData = join(app.getPath('userData'), 'storage')
    const settings = getDb().getSettings(defaultData)
    mkdirSync(settings.dataFolder, { recursive: true })
    return settings
  }

  update(patch: Partial<AppSettings>): AppSettings {
    const current = this.get()
    const next: AppSettings = { ...current }
    if (typeof patch.autostart === 'boolean') next.autostart = patch.autostart
    if (TRAY_BEHAVIORS.includes(patch.trayBehavior as (typeof TRAY_BEHAVIORS)[number])) {
      next.trayBehavior = patch.trayBehavior as AppSettings['trayBehavior']
    }
    if (UPDATE_CHANNELS.includes(patch.updateChannel as (typeof UPDATE_CHANNELS)[number])) {
      next.updateChannel = patch.updateChannel as AppSettings['updateChannel']
    }
    if (typeof patch.telemetryOptIn === 'boolean') next.telemetryOptIn = patch.telemetryOptIn
    if (LOG_LEVELS.includes(patch.logLevel as (typeof LOG_LEVELS)[number])) {
      next.logLevel = patch.logLevel as AppSettings['logLevel']
    }
    if (next.autostart !== current.autostart) {
      try {
        if (app.isPackaged) {
          app.setLoginItemSettings({
            openAtLogin: next.autostart,
            path: process.execPath,
            args: ['--hidden']
          })
        }
        logger.info('settings.autostart', { enabled: next.autostart, packaged: app.isPackaged })
      } catch (error) {
        logger.warn('settings.autostart-failed', error)
      }
    }
    getDb().setSetting('autostart', String(next.autostart))
    getDb().setSetting('trayBehavior', next.trayBehavior)
    getDb().setSetting('updateChannel', next.updateChannel)
    getDb().setSetting('telemetryOptIn', String(next.telemetryOptIn))
    getDb().setSetting('logLevel', next.logLevel)
    logger.setLevel(next.logLevel)
    getDb().addLog(
      'settings.update',
      `Settings updated: autostart ${next.autostart ? 'on' : 'off'}, tray ${next.trayBehavior}, ${next.updateChannel} updates, ${next.logLevel} logs.`,
      null,
      null
    )
    return next
  }

  async chooseDataFolder(owner: BrowserWindow | null): Promise<AppSettings> {
    const current = this.get()
    const options: OpenDialogOptions = {
      title: 'Choose VEX OPTI data folder',
      defaultPath: current.dataFolder,
      properties: ['openDirectory', 'createDirectory']
    }
    const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return current
    const selected = result.filePaths[0]
    if (!existsSync(selected)) throw new Error('That folder is not accessible.')
    getDb().setSetting('dataFolder', selected)
    getDb().addLog('settings.data-folder', `Data folder changed to ${selected}.`, null, null)
    return this.get()
  }

  async openDataFolder(): Promise<void> {
    const settings = this.get()
    const error = await shell.openPath(settings.dataFolder)
    if (error) throw new Error(error)
  }

  async openLogs(): Promise<void> {
    const logs = join(app.getPath('userData'), 'logs')
    mkdirSync(logs, { recursive: true })
    const error = await shell.openPath(logs)
    if (error) throw new Error(error)
  }

  identity(): { deviceId: string; deviceName: string } {
    return getMachineIdentity()
  }
}

export const settingsService = new SettingsService()
