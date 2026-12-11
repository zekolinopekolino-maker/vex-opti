import { app, BrowserWindow, ipcMain } from 'electron'
import type {
  AppSettings,
  BackupCreateOptions,
  BackupSchedule,
  BenchmarkThresholds,
  CleanupCategoryId,
  DashboardData,
  ExtremeItem,
  FocusOptions,
  FullRevertResult,
  GameProfile,
  PageId,
  ProfileId,
  UpdateState
} from '../shared/types'
import { getDb } from './db'
import { logger } from './logger'
import { additional } from './services/additional'
import { benchmark } from './services/benchmark'
import { cleanup } from './services/cleanup'
import { debloat } from './services/debloat'
import { extreme } from './services/extreme'
import { focus } from './services/focus'
import { gameMode } from './services/gameMode'
import { games } from './services/games'
import { license } from './services/license'
import { optimizations } from './services/optimizations'
import { resources } from './services/resources'
import { settingsService } from './services/settings'
import { snapshots } from './services/snapshot'
import { telemetry } from './services/telemetry'
import { updater } from './services/updater'

type WindowGetter = () => BrowserWindow | null

let registered = false

export function registerIpc(getWindow: WindowGetter): void {
  if (registered) return
  registered = true

  const handle = (channel: string, handler: (...args: never[]) => unknown): void => {
    ipcMain.handle(channel, async (event, ...args) => {
      if (!isTrustedSender(event.senderFrame?.url ?? '')) {
        logger.warn('ipc.untrusted-sender', { channel, url: event.senderFrame?.url ?? '' })
        throw new Error('This request did not come from the VEX OPTI interface.')
      }
      try {
        return await handler(...(args as never[]))
      } catch (error) {
        logger.warn(`ipc.${channel}.failed`, error)
        throw new Error(cleanError(error))
      }
    })
  }

  // ---------------------------------------------------------------- window
  handle('win:minimize', () => {
    getWindow()?.minimize()
  })
  handle('win:maximize', () => {
    const window = getWindow()
    if (!window) return
    if (window.isMaximized()) window.unmaximize()
    else window.maximize()
  })
  handle('win:close', () => {
    getWindow()?.close()
  })
  handle('win:is-maximized', () => Boolean(getWindow()?.isMaximized()))

  // ------------------------------------------------------------------- app
  handle('app:info', () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    platform: process.platform,
    userData: app.getPath('userData')
  }))
  handle('app:quit', () => {
    app.quit()
  })

  // ---------------------------------------------------------------- system
  handle('system:info', async () => await telemetry.getSystemInfo())
  handle('system:latest', () => telemetry.getLatest())
  handle('system:history', (limit?: number) => {
    const count = Number(limit)
    const safe = Number.isFinite(count) ? Math.max(1, Math.min(120, Math.round(count))) : 20
    return telemetry.getHistory().slice(-safe)
  })
  handle('system:set-paused', (paused: boolean) => {
    telemetry.setPaused(Boolean(paused))
    return telemetry.getLatest()
  })

  // ------------------------------------------------------------- dashboard
  handle('dashboard:get', (): DashboardData => {
    const cached = cleanup.getCachedScan()
    const status = license.status()
    return {
      backups: getDb().countSnapshots(),
      tweaksApplied: getDb().countAppliedTweaks(),
      cleanupBytes: cached?.totalBytes ?? 0,
      cleanupScannedAt: cached?.scannedAt ?? null,
      username: getDb().getUsername(),
      plan: status.plan,
      roadmap: getDb().getRoadmap(),
      selectedProfile: optimizations.getProfile()
    }
  })

  // ---------------------------------------------------------------- backup
  handle('backup:list', () => snapshots.list())
  handle('backup:create', async (options: BackupCreateOptions) => await snapshots.create(options))
  handle('backup:restore', async (id: string, confirmation: string) =>
    await snapshots.restore(id, confirmation)
  )
  handle('backup:remove', async (id: string) => await snapshots.delete(id))
  handle('backup:export', async (id: string) => await snapshots.exportToFile(id, getWindow()))
  handle('backup:import', async () => await snapshots.importFromFile(getWindow()))
  handle('backup:schedule-get', () => snapshots.getSchedule())
  handle('backup:schedule-set', (schedule: BackupSchedule) => snapshots.setSchedule(schedule))
  handle('backup:full-revert', async (confirmation: string): Promise<FullRevertResult> => {
    if (String(confirmation ?? '').trim().toUpperCase() !== 'REVERT') {
      throw new Error('Type REVERT to confirm reverting every change.')
    }
    const errors: string[] = []
    let optimisationCount = 0
    let additionalCount = 0
    let extremeCount = 0
    let appCount = 0
    try {
      const result = await optimizations.revertAll()
      optimisationCount = result.reverted
      if (result.failed.length > 0) errors.push(`${result.failed.length} optimization change(s) did not revert.`)
    } catch (error) {
      errors.push(`Optimizations: ${cleanError(error)}`)
    }
    try {
      const result = await additional.revertAll()
      additionalCount = result.reverted
      if (result.failed > 0) errors.push(`${result.failed} Additional change(s) did not revert.`)
    } catch (error) {
      errors.push(`Additional: ${cleanError(error)}`)
    }
    try {
      const result = await extreme.revertAll()
      extremeCount = result.reverted
      if (result.failed > 0) errors.push(`${result.failed} Extreme change(s) did not revert.`)
    } catch (error) {
      errors.push(`Extreme: ${cleanError(error)}`)
    }
    try {
      const result = await debloat.revertAll()
      appCount = result.reverted
      if (result.failed > 0) errors.push(`${result.failed} removed app(s) could not be restored.`)
    } catch (error) {
      errors.push(`Apps: ${cleanError(error)}`)
    }
    getDb().addLog(
      'backup.full-revert',
      `Full revert completed: ${optimisationCount} optimizations, ${additionalCount} additional settings, ${extremeCount} Extreme changes, ${appCount} apps restored.`,
      null,
      'Extreme'
    )
    return {
      optimizations: optimisationCount,
      additional: additionalCount,
      extreme: extremeCount,
      apps: appCount,
      snapshotRestored: null,
      errors
    }
  })

  // --------------------------------------------------------- optimizations
  handle('optimizations:catalog', async () => await optimizations.catalog())
  handle('optimizations:preview', async (ids: string[]) => await optimizations.preview(ids))
  handle('optimizations:apply', async (ids: string[], confirmation?: string) =>
    await optimizations.apply(ids, confirmation)
  )
  handle('optimizations:profile-get', () => optimizations.getProfile())
  handle('optimizations:profile-set', (profile: ProfileId) => optimizations.setProfile(profile))
  handle('optimizations:profile-ids', (profile: ProfileId) => optimizations.profileIds(profile))
  handle('optimizations:revert-log', async (id: number) => await optimizations.revertLog(Number(id)))
  handle('optimizations:revert-all', async () => await optimizations.revertAll())

  // --------------------------------------------------------------- cleanup
  handle('cleanup:scan', async () => await cleanup.scan())
  handle('cleanup:execute', async (ids: CleanupCategoryId[]) => await cleanup.execute(ids))
  handle('cleanup:cached', () => cleanup.getCachedScan())

  // --------------------------------------------------------------- debloat
  handle('debloat:preview', async () => await debloat.preview())
  handle('debloat:apply', async (ids: string[], confirmation: string) =>
    await debloat.apply(ids, confirmation)
  )
  handle('debloat:revert-log', async (id: number) => await debloat.revertLog(Number(id)))

  // ----------------------------------------------------------------- games
  handle('games:list', async (force?: boolean) => await games.list(Boolean(force)))
  handle('games:save-profile', async (gameId: string, profile: GameProfile) =>
    await games.saveProfile(gameId, profile)
  )
  handle('games:launch', async (gameId: string) => await games.launch(gameId))

  // ------------------------------------------------------------ additional
  handle('additional:overview', async (force?: boolean) => await additional.overview(Boolean(force)))
  handle('additional:set-power-plan', async (guid: string) => await additional.setPowerPlan(guid))
  handle(
    'additional:set-network-feature',
    async (feature: 'rss' | 'autotuning' | 'ecn' | 'timestamps', enabled: boolean) =>
      await additional.setNetworkFeature(feature, Boolean(enabled))
  )
  handle('additional:set-dns', async (adapterIndex: number, mode: 'automatic' | 'cloudflare' | 'google') =>
    await additional.setDns(Number(adapterIndex), mode)
  )
  handle('additional:set-task', async (taskPath: string, taskName: string, enabled: boolean) =>
    await additional.setTask(taskPath, taskName, Boolean(enabled))
  )
  handle('additional:verify-trim', async (driveLetter: string) =>
    await additional.verifyTrim(driveLetter)
  )
  handle('additional:start-timer', async (requestedMs: number) =>
    await additional.startTimer(Number(requestedMs))
  )
  handle('additional:stop-timer', async () => await additional.stopTimer())
  handle('additional:set-msi', async (deviceId: string, enabled: boolean) =>
    await additional.setMsi(deviceId, Boolean(enabled))
  )
  handle('additional:run-bufferbloat', async () => await additional.runBufferbloat())

  // --------------------------------------------------------------- extreme
  handle('extreme:state', async () => await extreme.state())
  handle('extreme:unlock', async (confirmation: string) => await extreme.unlock(confirmation))
  handle('extreme:set-item', async (item: ExtremeItem['id'], enabled: boolean, confirmation: string) =>
    await extreme.setItem(item, Boolean(enabled), confirmation)
  )
  handle('extreme:set-service', async (serviceName: string, disabled: boolean, confirmation: string) =>
    await extreme.setService(serviceName, Boolean(disabled), confirmation)
  )

  // ----------------------------------------------------------------- focus
  handle('focus:candidates', async () => await focus.getCandidates())
  handle('focus:state', () => focus.getState())
  handle('focus:start', async (options: FocusOptions) => await focus.start(options))
  handle('focus:stop', async () => await focus.stop())

  // ------------------------------------------------------------- game mode
  handle('gameMode:state', () => gameMode.getState())
  handle(
    'gameMode:start',
    async (input: { gameId: string | null; gameName: string; executable: string | null }) =>
      await gameMode.start(input)
  )
  handle('gameMode:stop', async () => await gameMode.stop())

  // ------------------------------------------------------------- resources
  handle('resources:processes', async () => await resources.processes())
  handle('resources:dpc', async () => await resources.dpc())
  handle('resources:export-report', async () => await resources.exportReport(getWindow()))
  handle('resources:save-png', async (dataUrl: string, defaultName: string) =>
    await resources.savePng(dataUrl, defaultName, getWindow())
  )

  // ------------------------------------------------------------- benchmark
  handle('benchmark:state', async () => await benchmark.state())
  handle('benchmark:choose-presentmon', async () => await benchmark.setPresentMonPath(getWindow()))
  handle('benchmark:capture', async (processName: string, seconds: number) =>
    await benchmark.capture(processName, Number(seconds))
  )
  handle('benchmark:set-thresholds', async (thresholds: Partial<BenchmarkThresholds>) =>
    benchmark.setThresholds(thresholds)
  )

  // --------------------------------------------------------------- account
  handle('account:status', () => license.status())
  handle('account:activate', (key: string) => license.activate(key))
  handle('account:reissue', () => license.reissue())
  handle('account:deactivate', (confirmation: string) => license.deactivate(confirmation))
  handle('account:revalidate', () => license.revalidate())

  // -------------------------------------------------------------- settings
  handle('settings:get', () => settingsService.get())
  handle('settings:update', (patch: Partial<AppSettings>) => settingsService.update(patch))
  handle('settings:choose-data-folder', async () => await settingsService.chooseDataFolder(getWindow()))
  handle('settings:open-data-folder', async () => await settingsService.openDataFolder())
  handle('settings:open-logs', async () => await settingsService.openLogs())

  // --------------------------------------------------------------- updater
  handle('updater:state', () => updater.getState())
  handle('updater:check', async () => await updater.check())
  handle('updater:download', async () => await updater.download())
  handle('updater:install', async () => await updater.install())
  handle('updater:rollback', async () => await updater.rollback())
  handle('updater:set-channel', (channel: 'stable' | 'beta') => updater.setChannel(channel))

  // ------------------------------------------------------------------ logs
  handle('logs:list', (limit?: number) => getDb().listLogs(Number(limit) || 100))
  handle('logs:revert', async (id: number) => {
    const log = getDb().getLog(Number(id))
    if (!log) throw new Error('That activity entry no longer exists.')
    if (log.action.startsWith('optimization.apply:')) return await optimizations.revertLog(log.id)
    if (log.action === 'appx.debloat') return await debloat.revertLog(log.id)
    if (log.action.startsWith('additional.')) return await additional.revertLog(log.id)
    if (log.action.startsWith('extreme.')) return await extreme.revertLog(log.id)
    throw new Error('This activity entry cannot be reverted individually.')
  })

  logger.info('ipc.registered')
}

function isTrustedSender(url: string): boolean {
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl && url.startsWith(devUrl)) return true
  return url.startsWith('file://')
}

function cleanError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '')
}
