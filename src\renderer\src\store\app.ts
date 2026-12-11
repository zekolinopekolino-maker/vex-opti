import { create } from 'zustand'
import type { DashboardData, PageId, SystemInfo } from '@shared/types'

interface AppStore {
  page: PageId
  paletteOpen: boolean
  dashboard: DashboardData | null
  systemInfo: SystemInfo | null
  booted: boolean
  focusActive: boolean
  gameActive: boolean
  setPage: (page: PageId) => void
  setPaletteOpen: (open: boolean) => void
  loadDashboard: () => Promise<void>
  loadSystemInfo: () => Promise<void>
  loadModes: () => Promise<void>
  markBooted: () => void
}

export const useAppStore = create<AppStore>((set, get) => ({
  page: 'home',
  paletteOpen: false,
  dashboard: null,
  systemInfo: null,
  booted: false,
  focusActive: false,
  gameActive: false,
  setPage: (page) => set({ page, paletteOpen: false }),
  setPaletteOpen: (open) => set({ paletteOpen: open }),
  loadDashboard: async () => {
    try {
      const dashboard = await window.vex.dashboard.get()
      set({ dashboard })
    } catch (error) {
      console.warn('dashboard load failed', error)
    }
  },
  loadSystemInfo: async () => {
    if (get().systemInfo) return
    try {
      const systemInfo = await window.vex.system.info()
      set({ systemInfo })
    } catch (error) {
      console.warn('system info load failed', error)
    }
  },
  loadModes: async () => {
    const [focusResult, gameResult] = await Promise.allSettled([
      window.vex.focus.state(),
      window.vex.gameMode.state()
    ])
    set({
      focusActive: focusResult.status === 'fulfilled' && focusResult.value.active,
      gameActive: gameResult.status === 'fulfilled' && gameResult.value.active
    })
  },
  markBooted: () => set({ booted: true })
}))

export function navigate(page: PageId): void {
  useAppStore.getState().setPage(page)
}
