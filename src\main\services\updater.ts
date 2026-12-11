import { app, BrowserWindow } from 'electron'
import { autoUpdater, type UpdateInfo } from 'electron-updater'
import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { UpdateState } from '../../shared/types'
import { getDb } from '../db'
import { logger } from '../logger'

interface RollbackMetadata {
  version: string
  executable: string
  createdAt: string
}

export class UpdaterService {
  private state: UpdateState = {
    status: 'idle',
    currentVersion: app.getVersion(),
    availableVersion: null,
    progress: 0,
    error: null,
    canRollback: this.hasRollback(),
    channel: 'stable'
  }
  private initialized = false

  init(): void {
    if (this.initialized) return
    this.initialized = true
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.logger = {
      info: (message?: unknown) => logger.info('updater.info', message),
      warn: (message?: unknown) => logger.warn('updater.warn', message),
      error: (message?: unknown) => logger.error('updater.error', message),
      debug: (message?: unknown) => logger.debug('updater.debug', message)
    }
    autoUpdater.on('checking-for-update', () => this.set({ status: 'checking', error: null }))
    autoUpdater.on('update-available', (info: UpdateInfo) =>
      this.set({ status: 'available', availableVersion: info.version, error: null })
    )
    autoUpdater.on('update-not-available', () =>
      this.set({ status: 'current', availableVersion: null, error: null })
    )
    autoUpdater.on('download-progress', (progress) =>
      this.set({ status: 'downloading', progress: Math.round(progress.percent) })
    )
    autoUpdater.on('update-downloaded', () => this.set({ status: 'ready', progress: 100, error: null }))
    autoUpdater.on('error', (error) => {
      logger.warn('updater.error', error)
      this.set({ status: 'error', error: error.message })
    })
    this.state.channel = channelSetting()
    autoUpdater.channel = this.state.channel === 'beta' ? 'beta' : 'latest'
    autoUpdater.allowPrerelease = this.state.channel === 'beta'
    if (app.isPackaged) {
      setTimeout(() => void this.check(), 30_000).unref?.()
    }
  }

  getState(): UpdateState {
    return { ...this.state, currentVersion: app.getVersion(), canRollback: this.hasRollback() }
  }

  setChannel(channel: 'stable' | 'beta'): UpdateState {
    this.state.channel = channel
    autoUpdater.channel = channel === 'beta' ? 'beta' : 'latest'
    autoUpdater.allowPrerelease = channel === 'beta'
    return this.getState()
  }

  async check(): Promise<UpdateState> {
    if (!app.isPackaged) {
      this.set({
        status: 'current',
        error: 'Update checks run in installed builds. The development build is already current.'
      })
      return this.getState()
    }
    try {
      await autoUpdater.checkForUpdates()
      return this.getState()
    } catch (error) {
      this.set({ status: 'error', error: error instanceof Error ? error.message : String(error) })
      return this.getState()
    }
  }

  async download(): Promise<UpdateState> {
    if (!app.isPackaged) throw new Error('Updates are not available in development builds.')
    if (this.state.status !== 'available') throw new Error('No update is ready to download.')
    await autoUpdater.downloadUpdate()
    return this.getState()
  }

  async install(): Promise<void> {
    if (this.state.status !== 'ready') throw new Error('No downloaded update is ready to install.')
    try {
      this.createRollbackBackup()
    } catch (error) {
      logger.warn('updater.rollback-backup-failed', error)
    }
    autoUpdater.quitAndInstall(false, true)
  }

  async rollback(): Promise<{ launched: boolean; message: string }> {
    const metadata = getDb().getJsonSetting<RollbackMetadata | null>('rollbackBuild', null)
    if (!metadata || !existsSync(metadata.executable)) {
      throw new Error('No previous build is cached on this device.')
    }
    if (!app.isPackaged) {
      throw new Error('Rollback is only available in installed builds.')
    }
    const scriptPath = join(app.getPath('temp'), `vex-opti-rollback-${Date.now()}.cmd`)
    writeFileSync(
      scriptPath,
      `@echo off\r\ntimeout /t 2 /nobreak >nul\r\nstart "" "${metadata.executable}"\r\nexit\r\n`,
      'utf8'
    )
    spawn('cmd.exe', ['/c', scriptPath], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
    setTimeout(() => app.quit(), 300)
    return { launched: true, message: `Rolling back to ${metadata.version}.` }
  }

  private createRollbackBackup(): void {
    if (!app.isPackaged) return
    const exePath = app.getPath('exe')
    const executableDir = dirname(exePath)
    const version = app.getVersion()
    const root = join(app.getPath('userData'), 'rollback')
    const target = join(root, version)
    if (existsSync(join(target, basename(exePath)))) return
    mkdirSync(root, { recursive: true })
    try {
      const existing = existsSync(root) ? readdirSync(root) : []
      for (const entry of existing) {
        if (entry !== version) {
          try {
            rmSync(join(root, entry), { recursive: true, force: true })
          } catch {
            // Keep any previous build that cannot be removed.
          }
        }
      }
      cpSync(executableDir, target, { recursive: true, force: true })
      const metadata: RollbackMetadata = {
        version,
        executable: join(target, basename(exePath)),
        createdAt: new Date().toISOString()
      }
      getDb().setJsonSetting('rollbackBuild', metadata)
    } catch (error) {
      logger.warn('updater.backup-failed', error)
      throw error
    }
  }

  private hasRollback(): boolean {
    const metadata = getDb().getJsonSetting<RollbackMetadata | null>('rollbackBuild', null)
    return Boolean(metadata && existsSync(metadata.executable))
  }

  private set(patch: Partial<UpdateState>): void {
    this.state = { ...this.state, ...patch }
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send('updater:state', this.getState())
    }
  }
}

function channelSetting(): 'stable' | 'beta' {
  const value = getDb().getSetting('updateChannel')
  return value === 'beta' ? 'beta' : 'stable'
}

export const updater = new UpdaterService()
