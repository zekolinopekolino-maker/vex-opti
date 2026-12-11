import type { LucideIcon } from 'lucide-react'
import {
  Activity,
  Crosshair,
  DatabaseBackup,
  Gamepad2,
  LayoutDashboard,
  Puzzle,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Timer,
  UserRound,
  Zap
} from 'lucide-react'
import type { PageId } from '@shared/types'

export const PAGE_ICONS: Record<PageId, LucideIcon> = {
  home: LayoutDashboard,
  backup: DatabaseBackup,
  optimizations: SlidersHorizontal,
  cleanup: Sparkles,
  games: Gamepad2,
  additional: Puzzle,
  extreme: Zap,
  focus: Timer,
  gameMode: Crosshair,
  resources: Activity,
  account: UserRound,
  settings: Settings
}

export const NAV_GROUPS: PageId[][] = [
  ['home', 'backup', 'optimizations', 'cleanup', 'games', 'additional'],
  ['extreme', 'focus', 'gameMode'],
  ['resources']
]
