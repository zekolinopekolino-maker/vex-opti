import { contextBridge, ipcRenderer } from 'electron'
import type { VexApi, Unsubscribe } from '../shared/api'
import type { PageId, TelemetrySample, UpdateState } from '../shared/types'

function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  return ipcRenderer.invoke(channel, ...args).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(
      message.replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '')
    )
  }) as Promise<T>
}

function subscribe<T>(channel: string, callback: (payload: T) => void): Unsubscribe {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api: VexApi = {
  win: {
    minimize: () => invoke<void>('win:minimize'),
    maximize: () => invoke<void>('win:maximize'),
    close: () => invoke<void>('win:close'),
    isMaximized: () => invoke<boolean>('win:is-maximized'),
    onMaximizedChange: (callback) => subscribe<boolean>('window:maximized', callback)
  },
  app: {
    info: () => invoke('app:info'),
    quit: () => invoke<void>('app:quit'),
    onNavigate: (callback) => subscribe<PageId>('app:navigate', callback),
    onModesChanged: (callback) => subscribe<unknown>('modes:changed', () => callback()),
    onUpdaterState: (callback) => subscribe<UpdateState>('updater:state', callback)
  },
  system: {
    info: () => invoke('system:info'),
    latest: () => invoke('system:latest'),
    history: (limit) => invoke('system:history', limit),
    setPaused: (paused) => invoke('system:set-paused', paused),
    onTelemetry: (callback) => subscribe<TelemetrySample>('telemetry:sample', callback)
  },
  dashboard: {
    get: () => invoke('dashboard:get')
  },
  backup: {
    list: () => invoke('backup:list'),
    create: (options) => invoke('backup:create', options),
    restore: (id, confirmation) => invoke('backup:restore', id, confirmation),
    remove: (id) => invoke('backup:remove', id),
    export: (id) => invoke('backup:export', id),
    import: () => invoke('backup:import'),
    getSchedule: () => invoke('backup:schedule-get'),
    setSchedule: (schedule) => invoke('backup:schedule-set', schedule),
    fullRevert: (confirmation) => invoke('backup:full-revert', confirmation)
  },
  optimizations: {
    catalog: () => invoke('optimizations:catalog'),
    preview: (ids) => invoke('optimizations:preview', ids),
    apply: (ids, confirmation) => invoke('optimizations:apply', ids, confirmation),
    getProfile: () => invoke('optimizations:profile-get'),
    setProfile: (profile) => invoke('optimizations:profile-set', profile),
    profileIds: (profile) => invoke('optimizations:profile-ids', profile),
    revertLog: (id) => invoke('optimizations:revert-log', id),
    revertAll: () => invoke('optimizations:revert-all')
  },
  cleanup: {
    scan: () => invoke('cleanup:scan'),
    execute: (ids) => invoke('cleanup:execute', ids),
    cached: () => invoke('cleanup:cached')
  },
  debloat: {
    preview: () => invoke('debloat:preview'),
    apply: (ids, confirmation) => invoke('debloat:apply', ids, confirmation),
    revertLog: (id) => invoke('debloat:revert-log', id)
  },
  games: {
    list: (force) => invoke('games:list', force),
    saveProfile: (gameId, profile) => invoke('games:save-profile', gameId, profile),
    launch: (gameId) => invoke('games:launch', gameId)
  },
  additional: {
    overview: (force) => invoke('additional:overview', force),
    setPowerPlan: (guid) => invoke('additional:set-power-plan', guid),
    setNetworkFeature: (feature, enabled) => invoke('additional:set-network-feature', feature, enabled),
    setDns: (adapterIndex, mode) => invoke('additional:set-dns', adapterIndex, mode),
    setTask: (taskPath, taskName, enabled) => invoke('additional:set-task', taskPath, taskName, enabled),
    verifyTrim: (driveLetter) => invoke('additional:verify-trim', driveLetter),
    startTimer: (requestedMs) => invoke('additional:start-timer', requestedMs),
    stopTimer: () => invoke('additional:stop-timer'),
    setMsi: (deviceId, enabled) => invoke('additional:set-msi', deviceId, enabled),
    runBufferbloat: () => invoke('additional:run-bufferbloat')
  },
  extreme: {
    state: () => invoke('extreme:state'),
    unlock: (confirmation) => invoke('extreme:unlock', confirmation),
    setItem: (item, enabled, confirmation) => invoke('extreme:set-item', item, enabled, confirmation),
    setService: (serviceName, disabled, confirmation) =>
      invoke('extreme:set-service', serviceName, disabled, confirmation)
  },
  focus: {
    candidates: () => invoke('focus:candidates'),
    state: () => invoke('focus:state'),
    start: (options) => invoke('focus:start', options),
    stop: () => invoke('focus:stop')
  },
  gameMode: {
    state: () => invoke('gameMode:state'),
    start: (input) => invoke('gameMode:start', input),
    stop: () => invoke('gameMode:stop')
  },
  resources: {
    processes: () => invoke('resources:processes'),
    dpc: () => invoke('resources:dpc'),
    exportReport: () => invoke('resources:export-report'),
    savePng: (dataUrl, defaultName) => invoke('resources:save-png', dataUrl, defaultName)
  },
  benchmark: {
    state: () => invoke('benchmark:state'),
    choosePresentMon: () => invoke('benchmark:choose-presentmon'),
    capture: (processName, seconds) => invoke('benchmark:capture', processName, seconds),
    setThresholds: (thresholds) => invoke('benchmark:set-thresholds', thresholds)
  },
  account: {
    status: () => invoke('account:status'),
    activate: (key) => invoke('account:activate', key),
    reissue: () => invoke('account:reissue'),
    deactivate: (confirmation) => invoke('account:deactivate', confirmation),
    revalidate: () => invoke('account:revalidate')
  },
  settings: {
    get: () => invoke('settings:get'),
    update: (patch) => invoke('settings:update', patch),
    chooseDataFolder: () => invoke('settings:choose-data-folder'),
    openDataFolder: () => invoke('settings:open-data-folder'),
    openLogs: () => invoke('settings:open-logs')
  },
  updater: {
    state: () => invoke('updater:state'),
    check: () => invoke('updater:check'),
    download: () => invoke('updater:download'),
    install: () => invoke('updater:install'),
    rollback: () => invoke('updater:rollback'),
    setChannel: (channel) => invoke('updater:set-channel', channel)
  },
  logs: {
    list: (limit) => invoke('logs:list', limit),
    revert: (id) => invoke('logs:revert', id)
  }
}

contextBridge.exposeInMainWorld('vex', api)
