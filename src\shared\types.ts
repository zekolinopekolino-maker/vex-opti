export type PageId =
  | 'home'
  | 'backup'
  | 'optimizations'
  | 'cleanup'
  | 'games'
  | 'additional'
  | 'extreme'
  | 'focus'
  | 'gameMode'
  | 'resources'
  | 'account'
  | 'settings'

export type OptimizationGroup =
  | 'Memory'
  | 'CPU'
  | 'GPU'
  | 'Latency'
  | 'Windows'
  | 'Network'
  | 'Storage'

export type Risk = 'Safe' | 'Moderate' | 'Extreme'

export type CleanupCategoryId =
  | 'user-temp'
  | 'windows-temp'
  | 'update-cache'
  | 'shader-cache'
  | 'crash-dumps'
  | 'windows-logs'
  | 'browser-cache'
  | 'old-installers'

export type RoadmapStepId =
  | 'restore-point'
  | 'optimizations'
  | 'cleanup'
  | 'debloat'
  | 'services'
  | 'game-profile'

export interface TelemetrySample {
  ts: number
  cpuPct: number
  ramPct: number
  ramUsedBytes: number
  ramTotalBytes: number
  gpuPct: number | null
  diskPct: number | null
  netDownMbps: number | null
  netUpMbps: number | null
  cpuTempC: number | null
  cpuClockMHz: number | null
}

export interface SystemInfo {
  cpuModel: string
  cpuCores: number
  cpuThreads: number
  ramTotalBytes: number
  gpuModel: string | null
  gpuDriver: string | null
  osName: string
  hostname: string
  appVersion: string
  monitorPaused: boolean
}

export interface RoadmapStep {
  id: RoadmapStepId
  title: string
  subtitle: string
  completed: boolean
  completedAt: string | null
}

export interface DashboardData {
  backups: number
  tweaksApplied: number
  cleanupBytes: number
  cleanupScannedAt: string | null
  username: string
  plan: string
  roadmap: RoadmapStep[]
  selectedProfile: ProfileId
}

export type ProfileId = 'balanced' | 'performance' | 'aggressive'

export interface SnapshotContents {
  restorePoint: boolean
  registry: boolean
  services: boolean
  powerPlans: boolean
  tasks: boolean
  drivers: boolean
  bootConfig: boolean
}

export interface SnapshotInfo {
  id: string
  label: string
  createdAt: string
  sizeBytes: number
  contents: string[]
  kind: 'manual' | 'scheduled' | 'auto' | 'imported'
  restorePointCreated: boolean
  notes?: string[]
}

export interface BackupSchedule {
  enabled: boolean
  frequency: 'daily' | 'weekly'
  time: string
  retention: number
  lastRunAt: string | null
}

export interface BackupCreateOptions {
  label: string
  contents: SnapshotContents
}

export interface RestoreResult {
  restored: string[]
  errors: string[]
}

export interface FullRevertResult {
  optimizations: number
  additional: number
  extreme: number
  apps: number
  snapshotRestored: string | null
  errors: string[]
}

export interface OptimizationCard {
  id: string
  group: OptimizationGroup
  name: string
  mechanism: string
  risk: Risk
  measured: boolean
  enabled: boolean
  current: string
  target: string
  requiresAdmin: boolean
  requiresReboot: boolean
}

export interface OptimizationPreview {
  id: string
  group: OptimizationGroup
  name: string
  risk: Risk
  before: string
  after: string
  command: string
  undo: string
  requiresAdmin: boolean
  requiresReboot: boolean
}

export interface OptimizationApplyResult {
  applied: string[]
  failed: { id: string; name: string; error: string }[]
  snapshotId: string | null
}

export interface LogEntry {
  id: number
  createdAt: string
  action: string
  detail: string
  reverted: boolean
  undoAvailable: boolean
  risk: Risk | null
}

export interface CleanupCategory {
  id: CleanupCategoryId
  name: string
  description: string
  sizeBytes: number
  itemCount: number
  safe: boolean
  requiresAdmin: boolean
}

export interface CleanupScan {
  categories: CleanupCategory[]
  totalBytes: number
  scannedAt: string
}

export interface CleanupResult {
  freedBytes: number
  removed: string[]
  skipped: { id: string; reason: string }[]
}

export interface DebloatPreviewItem {
  id: string
  name: string
  packageName: string
}

export interface DebloatResult {
  removed: string[]
  failed: { name: string; error: string }[]
}

export interface GameProfile {
  baseClass: 'Competitive' | 'Balanced' | 'Cinematic'
  configTemplate: 'esports' | 'balanced' | 'quality'
  frameCap: number
  resolutionGuidance: string
  appliedTweaks: string[]
}

export interface DetectedGame {
  id: string
  name: string
  source: 'steam' | 'epic' | 'registry'
  installDir: string
  executable: string | null
  launchUri: string
  profile: GameProfile | null
}

export interface GameLaunchResult {
  launched: boolean
  game: string
  message: string
}

export type TimerResolutionStatus = {
  available: boolean
  minMs: number | null
  maxMs: number | null
  currentMs: number | null
  requestedMs: number | null
}

export interface PowerPlan {
  guid: string
  name: string
  active: boolean
}

export interface NetworkGlobals {
  receiveSideScaling: string
  autotuning: string
  ecn: string
  timestamps: string
  rss: string
  raw: string
}

export interface DnsAdapter {
  id: string
  name: string
  servers: string[]
  active: boolean
}

export interface TrimStatus {
  disabledDeleteNotify: boolean
  raw: string
  volumes: { drive: string; trimSupported: boolean | null; retrimText: string | null }[]
}

export interface ScheduledTaskInfo {
  name: string
  path: string
  state: string
  author: string | null
  thirdParty: boolean
}

export interface MsiStatus {
  available: boolean
  deviceName: string | null
  deviceId: string | null
  msiEnabled: boolean | null
  detail: string
}

export interface BufferbloatResult {
  available: boolean
  reason: string | null
  idleMs: number | null
  loadedMs: number | null
  increaseMs: number | null
  grade: 'A' | 'B' | 'C' | 'D' | 'F' | null
  downMbps: number | null
  upMbps: number | null
}

export interface AdditionalOverview {
  powerPlans: PowerPlan[]
  network: NetworkGlobals | null
  dns: DnsAdapter[]
  trim: TrimStatus | null
  tasks: ScheduledTaskInfo[]
  timer: TimerResolutionStatus
  msi: MsiStatus
  bufferbloat: BufferbloatResult | null
  errors: string[]
}

export interface ExtremeItem {
  id: 'boot-timeout' | 'fast-startup' | 'hvci' | 'driver-updates'
  name: string
  mechanism: string
  applied: boolean
  before: string
  after: string
  requiresReboot: boolean
  requiresAdmin: boolean
  warning: string
}

export interface ServiceItem {
  name: string
  displayName: string
  status: string
  startType: string
  selected?: boolean
}

export interface ExtremeState {
  unlocked: boolean
  unlockedAt: string | null
  safetySnapshotId: string | null
  items: ExtremeItem[]
  services: ServiceItem[]
}

export interface FocusOptions {
  minutes: number
  killProcessNames: string[]
  suppressNotifications: boolean
  pauseUpdates: boolean
}

export interface FocusCandidate {
  pid: number
  name: string
  label: string
  safeToKill: boolean
}

export interface FocusState {
  active: boolean
  startedAt: string | null
  endsAt: string | null
  options: FocusOptions | null
  killed: string[]
  warnings: string[]
}

export interface GameModeState {
  active: boolean
  startedAt: string | null
  gameId: string | null
  gameName: string | null
  watchingExecutable: string | null
  seenRunning: boolean
  revertsAt: string | null
  appliedTweaks: string[]
}

export interface ProcessRow {
  pid: number
  name: string
  cpuPct: number
  ramMB: number
  diskMBps: number
}

export interface ResourceSnapshot {
  ts: number
  processes: ProcessRow[]
}

export interface DpcSample {
  ts: number
  currentMs: number
  maxMs: number
  trace: number[]
}

export interface ReportSaveResult {
  path: string | null
}

export interface LicenseStatus {
  active: boolean
  plan: 'Premium' | 'Free'
  key: string
  user: string
  deviceId: string
  deviceName: string
  boundDevices: number
  maxDevices: number
  checkedAt: string
  cachedUntil: string
  canReissue: boolean
}

export interface AppSettings {
  autostart: boolean
  trayBehavior: 'minimize' | 'close' | 'quit'
  updateChannel: 'stable' | 'beta'
  telemetryOptIn: boolean
  dataFolder: string
  logLevel: 'error' | 'warn' | 'info' | 'debug'
}

export interface UpdateState {
  status: 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'error' | 'current'
  currentVersion: string
  availableVersion: string | null
  progress: number
  error: string | null
  canRollback: boolean
  channel: 'stable' | 'beta'
}

export interface BenchmarkThresholds {
  onePercentLowFps: number
  pointOnePercentLowFps: number
  p99Ms: number
  p999Ms: number
}

export interface FrameMetrics {
  averageFps: number
  onePercentLowFps: number
  pointOnePercentLowFps: number
  p99Ms: number
  p999Ms: number
  sampleCount: number
}

export interface BenchmarkCapture {
  id: string
  capturedAt: string
  processName: string
  seconds: number
  metrics: FrameMetrics
  dpc: DpcSample
  cpuTempC: number | null
  verdict: 'PASS' | 'FAIL' | 'UNAVAILABLE'
  reasons: string[]
}

export interface BenchmarkState {
  presentmonPath: string | null
  captures: BenchmarkCapture[]
  thresholds: BenchmarkThresholds
  lastError: string | null
}

export interface ToastInput {
  title: string
  description?: string
  tone?: 'default' | 'success' | 'warn' | 'danger'
}

export interface SavePngResult {
  path: string | null
}

export interface AppInfo {
  version: string
  electron: string
  platform: string
  userData: string
}
