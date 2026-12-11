import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { ArrowRight, KeyRound, Lock, ShieldCheck } from 'lucide-react'
import { PAGE_LICENSE_REQUIRED, SHORTCUT_PAGES } from '@shared/constants'
import type { LicenseStatus } from '@shared/types'
import { Titlebar } from './components/Titlebar'
import { Sidebar } from './components/Sidebar'
import { CommandPalette } from './components/CommandPalette'
import { Toasts } from './components/Toasts'
import { navigate, useAppStore } from './store/app'
import { startTelemetry } from './store/telemetry'
import { notifyError } from './store/toast'
import { HomePage } from './pages/HomePage'
import { BackupPage } from './pages/BackupPage'
import { OptimizationsPage } from './pages/OptimizationsPage'
import { CleanupPage } from './pages/CleanupPage'
import { GamesPage } from './pages/GamesPage'
import { AdditionalPage } from './pages/AdditionalPage'
import { ExtremePage } from './pages/ExtremePage'
import { FocusPage } from './pages/FocusPage'
import { GameModePage } from './pages/GameModePage'
import { ResourcesPage } from './pages/ResourcesPage'
import { AccountPage } from './pages/AccountPage'
import { SettingsPage } from './pages/SettingsPage'

const PAGE_COMPONENTS = {
  home: HomePage,
  backup: BackupPage,
  optimizations: OptimizationsPage,
  cleanup: CleanupPage,
  games: GamesPage,
  additional: AdditionalPage,
  extreme: ExtremePage,
  focus: FocusPage,
  gameMode: GameModePage,
  resources: ResourcesPage,
  account: AccountPage,
  settings: SettingsPage
} as const

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  if (!element) return false
  const tag = element.tagName.toLowerCase()
  return (
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    element.isContentEditable === true
  )
}

export function App(): ReactNode {
  const page = useAppStore((state) => state.page)
  const setPaletteOpen = useAppStore((state) => state.setPaletteOpen)
  const loadDashboard = useAppStore((state) => state.loadDashboard)
  const loadSystemInfo = useAppStore((state) => state.loadSystemInfo)
  const loadModes = useAppStore((state) => state.loadModes)
  const [license, setLicense] = useState<LicenseStatus | null>(null)
  const [licenseChecked, setLicenseChecked] = useState(false)

  useEffect(() => {
    void loadDashboard()
    void loadSystemInfo()
    void loadModes()
    void startTelemetry()

    const offNavigate = window.vex.app.onNavigate((next) => navigate(next))
    const offModes = window.vex.app.onModesChanged(() => {
      void loadModes()
    })
    return () => {
      offNavigate()
      offModes()
    }
  }, [loadDashboard, loadSystemInfo, loadModes])

  useEffect(() => {
    const container = document.getElementById('page-scroll')
    if (container) container.scrollTop = 0
  }, [page])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const modifier = event.ctrlKey || event.metaKey
      if (modifier && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen(!useAppStore.getState().paletteOpen)
        return
      }
      if (event.key === 'Escape') {
        if (useAppStore.getState().paletteOpen) {
          event.preventDefault()
          setPaletteOpen(false)
        }
        return
      }
      if (!modifier || isTypingTarget(event.target)) return
      const digit = Number(event.key)
      if (!Number.isInteger(digit) || digit < 1 || digit > SHORTCUT_PAGES.length) return
      event.preventDefault()
      navigate(SHORTCUT_PAGES[digit - 1])
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [setPaletteOpen])

  useEffect(() => {
    let cancelled = false
    void window.vex.account
      .status()
      .then((status) => {
        if (!cancelled) setLicense(status)
      })
      .catch((error: unknown) => {
        if (!cancelled) notifyError('License status could not be read', error)
      })
      .finally(() => {
        if (!cancelled) setLicenseChecked(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!PAGE_LICENSE_REQUIRED.includes(page)) return
    let cancelled = false
    void window.vex.account
      .status()
      .then((status) => {
        if (!cancelled) setLicense(status)
      })
      .catch(() => {
        // The gate renders from the last known status when the license probe fails.
      })
    return () => {
      cancelled = true
    }
  }, [page])

  const PageComponent = PAGE_COMPONENTS[page]
  const gated = PAGE_LICENSE_REQUIRED.includes(page) && licenseChecked && license?.active !== true

  return (
    <div className="app-root">
      <div className="ambient" aria-hidden="true" />
      <Sidebar />
      <div className="workspace">
        <Titlebar />
        <div className="page-scroll" id="page-scroll">
          {gated ? (
            <LockedGate page={page} license={license} />
          ) : (
            <div key={page}>
              <PageComponent />
            </div>
          )}
        </div>
      </div>
      <CommandPalette />
      <Toasts />
    </div>
  )
}

function LockedGate({ page, license }: { page: string; license: LicenseStatus | null }): ReactNode {
  return (
    <div className="page">
      <div className="locked-gate">
        <div className="gate-icon">
          <Lock aria-hidden="true" />
        </div>
        <h2 className="gate-title">{page === 'extreme' ? 'Extreme Mode needs Premium' : 'Game Mode needs Premium'}</h2>
        <p className="gate-sub">
          {license
            ? `This install is on the ${license.plan} plan${license.active ? '' : ' and has no active license'}. Extreme Mode and Game Mode require an active Premium key with a valid offline cache.`
            : 'An active Premium license is required. The license check could not be completed, so the gate stays closed rather than assuming access.'}
        </p>
        <div className="gate-list">
          <div className="gate-list-item">
            <ShieldCheck aria-hidden="true" />
            Optimizations, Backup, Cleanup, Focus and every reversible tool remain available on this plan.
          </div>
          <div className="gate-list-item">
            <KeyRound aria-hidden="true" />
            Activate a key from Account. The offline cache stays valid for seven days after a successful check.
          </div>
          <div className="gate-list-item">
            <Lock aria-hidden="true" />
            A safety snapshot is still mandatory inside Extreme Mode after the license check passes.
          </div>
        </div>
        <div className="gate-actions">
          <button type="button" className="btn" onClick={() => navigate('home')}>
            Back to Home
          </button>
          <button type="button" className="btn btn-primary" onClick={() => navigate('account')}>
            <KeyRound aria-hidden="true" />
            Open Account
            <ArrowRight aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  )
}
