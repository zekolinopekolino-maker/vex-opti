import type {
  AdditionalOverview,
  AppInfo,
  AppSettings,
  BackupCreateOptions,
  BackupSchedule,
  BenchmarkCapture,
  BenchmarkState,
  BenchmarkThresholds,
  BufferbloatResult,
  CleanupCategoryId,
  CleanupResult,
  CleanupScan,
  DashboardData,
  DebloatPreviewItem,
  DebloatResult,
  DetectedGame,
  DpcSample,
  ExtremeItem,
  ExtremeState,
  FocusCandidate,
  FocusOptions,
  FocusState,
  FullRevertResult,
  GameLaunchResult,
  GameModeState,
  GameProfile,
  LicenseStatus,
  LogEntry,
  MsiStatus,
  NetworkGlobals,
  OptimizationApplyResult,
  OptimizationCard,
  OptimizationPreview,
  PageId,
  PowerPlan,
  ProfileId,
  ReportSaveResult,
  ResourceSnapshot,
  RestoreResult,
  ScheduledTaskInfo,
  ServiceItem,
  SnapshotInfo,
  SystemInfo,
  TelemetrySample,
  TimerResolutionStatus,
  UpdateState
} from './types'

export type Unsubscribe = () => void

export interface VexWindowApi {
  minimize(): Promise<void>
  maximize(): Promise<void>
  close(): Promise<void>
  isMaximized(): Promise<boolean>
  onMaximizedChange(callback: (maximized: boolean) => void): Unsubscribe
}

export interface VexAppApi {
  info(): Promise<AppInfo>
  quit(): Promise<void>
  onNavigate(callback: (page: PageId) => void): Unsubscribe
  onModesChanged(callback: () => void): Unsubscribe
  onUpdaterState(callback: (state: UpdateState) => void): Unsubscribe
}

export interface VexSystemApi {
  info(): Promise<SystemInfo>
  latest(): Promise<TelemetrySample | null>
  history(limit?: number): Promise<TelemetrySample[]>
  setPaused(paused: boolean): Promise<TelemetrySample | null>
  onTelemetry(callback: (sample: TelemetrySample) => void): Unsubscribe
}

export interface VexBackupApi {
  list(): Promise<SnapshotInfo[]>
  create(options: BackupCreateOptions): Promise<SnapshotInfo>
  restore(id: string, confirmation: string): Promise<RestoreResult>
  remove(id: string): Promise<{ deleted: boolean }>
  export(id: string): Promise<{ path: string | null }>
  import(): Promise<SnapshotInfo | null>
  getSchedule(): Promise<BackupSchedule>
  setSchedule(schedule: BackupSchedule): Promise<BackupSchedule>
  fullRevert(confirmation: string): Promise<FullRevertResult>
}

export interface VexOptimizationsApi {
  catalog(): Promise<OptimizationCard[]>
  preview(ids: string[]): Promise<OptimizationPreview[]>
  apply(ids: string[], confirmation?: string): Promise<OptimizationApplyResult>
  getProfile(): Promise<ProfileId>
  setProfile(profile: ProfileId): Promise<ProfileId>
  profileIds(profile: ProfileId): Promise<string[]>
  revertLog(id: number): Promise<{ reverted: string }>
  revertAll(): Promise<{ reverted: number; failed: LogEntry[] }>
}

export interface VexCleanupApi {
  scan(): Promise<CleanupScan>
  execute(ids: CleanupCategoryId[]): Promise<CleanupResult>
  cached(): Promise<CleanupScan | null>
}

export interface VexDebloatApi {
  preview(): Promise<DebloatPreviewItem[]>
  apply(ids: string[], confirmation: string): Promise<DebloatResult>
  revertLog(id: number): Promise<{ reverted: string }>
}

export interface VexGamesApi {
  list(force?: boolean): Promise<DetectedGame[]>
  saveProfile(gameId: string, profile: GameProfile): Promise<GameProfile>
  launch(gameId: string): Promise<GameLaunchResult>
}

export interface VexAdditionalApi {
  overview(force?: boolean): Promise<AdditionalOverview>
  setPowerPlan(guid: string): Promise<PowerPlan[]>
  setNetworkFeature(feature: 'rss' | 'autotuning' | 'ecn' | 'timestamps', enabled: boolean): Promise<NetworkGlobals>
  setDns(adapterIndex: number, mode: 'automatic' | 'cloudflare' | 'google'): Promise<unknown>
  setTask(taskPath: string, taskName: string, enabled: boolean): Promise<ScheduledTaskInfo[]>
  verifyTrim(driveLetter: string): Promise<{ output: string; trimEnabled: boolean }>
  startTimer(requestedMs: number): Promise<TimerResolutionStatus>
  stopTimer(): Promise<TimerResolutionStatus>
  setMsi(deviceId: string, enabled: boolean): Promise<MsiStatus>
  runBufferbloat(): Promise<BufferbloatResult>
}

export interface VexExtremeApi {
  state(): Promise<ExtremeState>
  unlock(confirmation: string): Promise<ExtremeState>
  setItem(item: ExtremeItem['id'], enabled: boolean, confirmation: string): Promise<ExtremeItem[]>
  setService(serviceName: string, disabled: boolean, confirmation: string): Promise<ServiceItem[]>
}

export interface VexFocusApi {
  candidates(): Promise<FocusCandidate[]>
  state(): Promise<FocusState>
  start(options: FocusOptions): Promise<FocusState>
  stop(): Promise<FocusState>
}

export interface VexGameModeApi {
  state(): Promise<GameModeState>
  start(input: { gameId: string | null; gameName: string; executable: string | null }): Promise<GameModeState>
  stop(): Promise<GameModeState>
}

export interface VexResourcesApi {
  processes(): Promise<ResourceSnapshot>
  dpc(): Promise<DpcSample>
  exportReport(): Promise<ReportSaveResult>
  savePng(dataUrl: string, defaultName: string): Promise<{ path: string | null }>
}

export interface VexBenchmarkApi {
  state(): Promise<BenchmarkState>
  choosePresentMon(): Promise<BenchmarkState>
  capture(processName: string, seconds: number): Promise<BenchmarkCapture>
  setThresholds(thresholds: Partial<BenchmarkThresholds>): Promise<BenchmarkThresholds>
}

export interface VexAccountApi {
  status(): Promise<LicenseStatus>
  activate(key: string): Promise<LicenseStatus>
  reissue(): Promise<LicenseStatus>
  deactivate(confirmation: string): Promise<LicenseStatus>
  revalidate(): Promise<LicenseStatus>
}

export interface VexSettingsApi {
  get(): Promise<AppSettings>
  update(patch: Partial<AppSettings>): Promise<AppSettings>
  chooseDataFolder(): Promise<AppSettings>
  openDataFolder(): Promise<void>
  openLogs(): Promise<void>
}

export interface VexUpdaterApi {
  state(): Promise<UpdateState>
  check(): Promise<UpdateState>
  download(): Promise<UpdateState>
  install(): Promise<void>
  rollback(): Promise<{ launched: boolean; message: string }>
  setChannel(channel: 'stable' | 'beta'): Promise<UpdateState>
}

export interface VexLogsApi {
  list(limit?: number): Promise<LogEntry[]>
  revert(id: number): Promise<{ reverted: string }>
}

export interface VexApi {
  win: VexWindowApi
  app: VexAppApi
  system: VexSystemApi
  dashboard: { get(): Promise<DashboardData> }
  backup: VexBackupApi
  optimizations: VexOptimizationsApi
  cleanup: VexCleanupApi
  debloat: VexDebloatApi
  games: VexGamesApi
  additional: VexAdditionalApi
  extreme: VexExtremeApi
  focus: VexFocusApi
  gameMode: VexGameModeApi
  resources: VexResourcesApi
  benchmark: VexBenchmarkApi
  account: VexAccountApi
  settings: VexSettingsApi
  updater: VexUpdaterApi
  logs: VexLogsApi
}
