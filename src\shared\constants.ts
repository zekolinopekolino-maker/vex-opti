import type { PageId, RoadmapStepId, ProfileId } from './types'

export const APP_NAME = 'VEX OPTI'

export const PAGE_META: Record<PageId, { label: string; crumb: string }> = {
  home: { label: 'Home', crumb: 'Overview' },
  backup: { label: 'Backup', crumb: 'Backup' },
  optimizations: { label: 'Optimizations', crumb: 'Optimizations' },
  cleanup: { label: 'Cleanup', crumb: 'Cleanup' },
  games: { label: 'Games', crumb: 'Games' },
  additional: { label: 'Additional', crumb: 'Additional' },
  extreme: { label: 'Extreme Mode', crumb: 'Extreme Mode' },
  focus: { label: 'Focus Mode', crumb: 'Focus Mode' },
  gameMode: { label: 'Game Mode', crumb: 'Game Mode' },
  resources: { label: 'Resources', crumb: 'Resources' },
  account: { label: 'Account', crumb: 'Account' },
  settings: { label: 'Settings', crumb: 'Settings' }
}

export const ROADMAP_DEFINITION: { id: RoadmapStepId; title: string; subtitle: string }[] = [
  { id: 'restore-point', title: 'Create Restore Point', subtitle: 'Secure current system state' },
  { id: 'optimizations', title: 'Apply Optimizations', subtitle: 'Tune Windows for performance' },
  { id: 'cleanup', title: 'Cleanup Files', subtitle: 'Remove junk and temp files' },
  { id: 'debloat', title: 'Debloat System', subtitle: 'Remove unnecessary apps' },
  { id: 'services', title: 'Disable Services', subtitle: 'Stop useless background services' },
  { id: 'game-profile', title: 'Configure Game Profile', subtitle: 'Prepare per-title settings' }
]

export const SHORTCUT_PAGES: PageId[] = [
  'home',
  'backup',
  'optimizations',
  'cleanup',
  'games',
  'additional',
  'extreme',
  'focus',
  'gameMode'
]

export const PROFILE_LABELS: Record<ProfileId, string> = {
  balanced: 'Balanced',
  performance: 'Performance',
  aggressive: 'Aggressive'
}

export const PAGE_LICENSE_REQUIRED: PageId[] = ['extreme', 'gameMode']
