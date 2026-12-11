import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import {
  BadgeCheck,
  Copy,
  KeyRound,
  Laptop,
  LogOut,
  Monitor,
  RefreshCw,
  ShieldCheck,
  WifiOff
} from 'lucide-react'
import type { LicenseStatus } from '@shared/types'
import { PageHeader } from '../components/PageHeader'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Badge, Notice, Spinner } from '../components/ui'
import { useAppStore } from '../store/app'
import { notify, notifyError } from '../store/toast'
import { formatDate, formatRelative } from '../lib/format'
import { errorMessage } from '../lib/errors'

export function AccountPage(): ReactNode {
  const [license, setLicense] = useState<LicenseStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [keyInput, setKeyInput] = useState('')
  const [activating, setActivating] = useState(false)
  const [revalidating, setRevalidating] = useState(false)
  const [reissuing, setReissuing] = useState(false)
  const [deactivateOpen, setDeactivateOpen] = useState(false)
  const [deactivating, setDeactivating] = useState(false)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const loadDashboard = useAppStore((state) => state.loadDashboard)

  const load = async (): Promise<void> => {
    setLoading(true)
    try {
      setLicense(await window.vex.account.status())
    } catch (error) {
      notifyError('License status could not be read', error)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const copyKey = async (): Promise<void> => {
    if (!license?.key) return
    try {
      await navigator.clipboard.writeText(license.key)
      notify({ title: 'License key copied', tone: 'success' })
    } catch (error) {
      notifyError('The key could not be copied', error)
    }
  }

  const activate = async (): Promise<void> => {
    const key = keyInput.trim()
    if (!key) {
      notify({ title: 'Enter a license key first', tone: 'warn' })
      return
    }
    setActivating(true)
    try {
      const next = await window.vex.account.activate(key)
      setLicense(next)
      setKeyInput('')
      void loadDashboard()
      notify({
        title: next.active ? `${next.plan} license activated` : 'License did not activate',
        description: next.active ? `Bound to ${next.deviceName}.` : 'The key was rejected by the license service.',
        tone: next.active ? 'success' : 'warn'
      })
    } catch (error) {
      notifyError('The license could not be activated', error)
    } finally {
      setActivating(false)
    }
  }

  const revalidate = async (): Promise<void> => {
    setRevalidating(true)
    try {
      const next = await window.vex.account.revalidate()
      setLicense(next)
      notify({
        title: next.active ? 'License confirmed online' : 'License check failed',
        description: next.active
          ? `Cached until ${formatDate(next.cachedUntil)}.`
          : 'The cached license remains valid for its seven-day window; reconnect to revalidate.',
        tone: next.active ? 'success' : 'warn'
      })
    } catch (error) {
      notifyError('The license could not be revalidated', error)
    } finally {
      setRevalidating(false)
    }
  }

  const reissue = async (): Promise<void> => {
    setReissuing(true)
    try {
      const next = await window.vex.account.reissue()
      setLicense(next)
      notify({
        title: 'Device binding reissued',
        description: `This device is now the active binding for ${next.plan}.`,
        tone: 'success'
      })
    } catch (error) {
      notifyError('The binding could not be reissued', error)
    } finally {
      setReissuing(false)
    }
  }

  const deactivate = async (): Promise<void> => {
    setDeactivating(true)
    setDialogError(null)
    try {
      const next = await window.vex.account.deactivate('DEACTIVATE')
      setLicense(next)
      setDeactivateOpen(false)
      void loadDashboard()
      notify({
        title: 'Device deactivated',
        description: 'Extreme Mode and Game Mode are now gated until a license is activated again.',
        tone: 'default'
      })
    } catch (error) {
      setDialogError(errorMessage(error))
    } finally {
      setDeactivating(false)
    }
  }

  const boundPct = license ? Math.round((license.boundDevices / Math.max(1, license.maxDevices)) * 100) : 0

  return (
    <div className="page">
      <PageHeader
        page="account"
        title="Account"
        subtitle="License state, the device this install is bound to and the offline cache window. Extreme Mode and Game Mode stay gated until this license is active."
        actions={
          <>
            <button type="button" className="btn" onClick={() => void load()} disabled={loading}>
              {loading ? <Spinner /> : <RefreshCw aria-hidden="true" />}
              Refresh
            </button>
            <button type="button" className="btn" onClick={() => void revalidate()} disabled={revalidating || !license?.active}>
              {revalidating ? <Spinner /> : <ShieldCheck aria-hidden="true" />}
              Revalidate
            </button>
          </>
        }
      />

      {loading && !license ? (
        <div className="account-grid">
          <div className="skeleton" style={{ height: 280 }} />
          <div className="skeleton" style={{ height: 220 }} />
        </div>
      ) : license ? (
        <div className="account-grid">
          <div className="stack">
            <section className="license-hero">
              <div className="license-head">
                <div>
                  <div className="eyebrow">Current plan</div>
                  <div className="license-plan">
                    VEX OPTI {license.plan} {license.active ? <BadgeCheck size={16} aria-hidden="true" style={{ verticalAlign: '-2px', color: 'var(--success)' }} /> : null}
                  </div>
                  <div className="license-user">
                    {license.user} · checked {formatRelative(license.checkedAt)}
                  </div>
                </div>
                <Badge tone={license.active ? 'success' : 'danger'}>{license.active ? 'Active' : 'Inactive'}</Badge>
              </div>

              <div className="license-key">
                <span>{license.key || 'No key on this device'}</span>
                <button type="button" className="icon-btn" aria-label="Copy license key" onClick={() => void copyKey()}>
                  <Copy aria-hidden="true" />
                </button>
              </div>

              <div className="license-grid">
                <div className="license-field">
                  <div className="license-field-label">Device</div>
                  <div className="license-field-value" title={license.deviceName}>
                    {license.deviceName}
                  </div>
                </div>
                <div className="license-field">
                  <div className="license-field-label">Offline valid until</div>
                  <div className="license-field-value">{formatDate(license.cachedUntil)}</div>
                </div>
                <div className="license-field">
                  <div className="license-field-label">Bindings</div>
                  <div className="license-field-value">
                    {license.boundDevices} of {license.maxDevices} devices
                  </div>
                </div>
                <div className="license-field">
                  <div className="license-field-label">Mode gates</div>
                  <div className="license-field-value">{license.active ? 'Extreme + Game Mode open' : 'Gated'}</div>
                </div>
              </div>

              <div className="mt-16">
                <div className="meter">
                  <div className="meter-fill success" style={{ width: `${Math.min(100, boundPct)}%` }} />
                </div>
                <div className="row-between mt-8">
                  <span className="faint" style={{ fontSize: 9.5 }}>
                    Device binding is checked on activation and reused offline for seven days.
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void reissue()}
                    disabled={!license.canReissue || reissuing}
                  >
                    {reissuing ? <Spinner /> : <Laptop aria-hidden="true" />}
                    Reassign this device
                  </button>
                </div>
              </div>
            </section>

            <section className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">
                    <KeyRound aria-hidden="true" />
                    Activate a key
                  </div>
                  <div className="card-sub">
                    Activation verifies the key and binds this machine. A failed online check never invents a license.
                  </div>
                </div>
              </div>
              <div className="input-row">
                <input
                  className="input mono"
                  placeholder="VEX-XXXX-XXXX-XXXX"
                  value={keyInput}
                  spellCheck={false}
                  autoComplete="off"
                  aria-label="License key"
                  onChange={(event) => setKeyInput(event.target.value.toUpperCase())}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void activate()
                  }}
                />
                <button type="button" className="btn btn-primary" onClick={() => void activate()} disabled={activating}>
                  {activating ? <Spinner /> : <KeyRound aria-hidden="true" />}
                  {activating ? 'Activating…' : 'Activate'}
                </button>
              </div>
              <div className="notice mt-12">
                <WifiOff aria-hidden="true" />
                <div>
                  Offline use is permitted for seven days after a successful check. After that window, revalidation needs
                  a working connection; the app does not silently extend the cache.
                </div>
              </div>
            </section>

            <section className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">
                    <ShieldCheck aria-hidden="true" />
                    Entitlements
                  </div>
                  <div className="card-sub">What this plan unlocks inside VEX OPTI.</div>
                </div>
              </div>
              <div className="stack-sm">
                <div className="setting-row" style={{ padding: '9px 0' }}>
                  <div className="setting-copy">
                    <div className="setting-name">Optimizations, Cleanup, Backup</div>
                    <div className="setting-desc">Available on every plan. Every write remains reversible.</div>
                  </div>
                  <Badge tone="success">Included</Badge>
                </div>
                <div className="setting-row" style={{ padding: '9px 0' }}>
                  <div className="setting-copy">
                    <div className="setting-name">Extreme Mode</div>
                    <div className="setting-desc">Requires an active Premium license and a successful safety snapshot.</div>
                  </div>
                  <Badge tone={license.active ? 'success' : 'neutral'}>{license.active ? 'Unlocked' : 'Gated'}</Badge>
                </div>
                <div className="setting-row" style={{ padding: '9px 0' }}>
                  <div className="setting-copy">
                    <div className="setting-name">Game Mode</div>
                    <div className="setting-desc">Requires an active Premium license. Focus Mode is available without it.</div>
                  </div>
                  <Badge tone={license.active ? 'success' : 'neutral'}>{license.active ? 'Unlocked' : 'Gated'}</Badge>
                </div>
              </div>
            </section>
          </div>

          <div className="stack">
            <section className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">
                    <Monitor aria-hidden="true" />
                    This device
                  </div>
                  <div className="card-sub">Hardware-bound identifier stored by the license service.</div>
                </div>
              </div>
              <div className="device-row">
                <span className="device-icon">
                  <Laptop aria-hidden="true" />
                </span>
                <div className="device-copy">
                  <div className="device-name">{license.deviceName}</div>
                  <div className="device-id" title={license.deviceId}>
                    {license.deviceId}
                  </div>
                </div>
                <Badge tone="accent">Current</Badge>
              </div>
              <div className="device-row">
                <span className="device-icon">
                  <Monitor aria-hidden="true" />
                </span>
                <div className="device-copy">
                  <div className="device-name">Other bound devices</div>
                  <div className="device-id">
                    {Math.max(0, license.boundDevices - 1)} additional device
                    {license.boundDevices - 1 === 1 ? '' : 's'} on this license
                  </div>
                </div>
                <span className="faint" style={{ fontSize: 9.5 }}>
                  not listed
                </span>
              </div>
              <div className="notice mt-12">
                <ShieldCheck aria-hidden="true" />
                <div>
                  VEX OPTI does not display other machines' names because the license API only returns their count. Use
                  reassignment to move the active binding to this install.
                </div>
              </div>
            </section>

            <section className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">
                    <RefreshCw aria-hidden="true" />
                    Cache &amp; session
                  </div>
                  <div className="card-sub">Last successful check and the local expiry.</div>
                </div>
              </div>
              <div className="version-card">
                <div className="version-line">
                  <span>Last checked</span>
                  <strong>{formatDate(license.checkedAt)}</strong>
                </div>
                <div className="version-line">
                  <span>Cached until</span>
                  <strong>{formatDate(license.cachedUntil)}</strong>
                </div>
                <div className="version-line">
                  <span>Plan</span>
                  <strong>{license.plan}</strong>
                </div>
                <div className="version-line">
                  <span>Can reassign</span>
                  <strong>{license.canReissue ? 'Yes' : 'No'}</strong>
                </div>
              </div>
              <div className="update-actions mt-12">
                <button type="button" className="btn btn-sm" onClick={() => void revalidate()} disabled={revalidating}>
                  {revalidating ? <Spinner /> : <ShieldCheck aria-hidden="true" />}
                  Revalidate now
                </button>
                <button type="button" className="btn btn-sm" onClick={() => void reissue()} disabled={!license.canReissue || reissuing}>
                  {reissuing ? <Spinner /> : <Laptop aria-hidden="true" />}
                  Reassign
                </button>
              </div>
            </section>

            <section className="card danger-card">
              <div className="card-head">
                <div>
                  <div className="card-title">
                    <LogOut aria-hidden="true" />
                    Deactivate this device
                  </div>
                  <div className="card-sub">
                    Releases the binding so another machine can use this license. Local settings and snapshots stay.
                  </div>
                </div>
              </div>
              <div className="notice danger">
                Extreme Mode and Game Mode become gated immediately. Reinstalling the same key requires an online check.
              </div>
              <button
                type="button"
                className="btn btn-danger btn-block mt-12"
                onClick={() => {
                  setDialogError(null)
                  setDeactivateOpen(true)
                }}
                disabled={!license.active}
              >
                <LogOut aria-hidden="true" />
                Deactivate device
              </button>
            </section>

            <div className="notice">
              <KeyRound aria-hidden="true" />
              <div>
                Looking for update channel, data folder or tray behavior? Those live in{' '}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ padding: 0, height: 'auto', display: 'inline', color: 'var(--accent-bright)' }}
                  onClick={() => useAppStore.getState().setPage('settings')}
                >
                  Settings
                </button>
                .
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="notice warn">License status is unavailable. Refresh the page or reopen the app.</div>
      )}

      <ConfirmDialog
        open={deactivateOpen}
        title="Deactivate this device?"
        description="The license binding is released and this install returns to the Free plan. Extreme Mode and Game Mode are gated until a key is activated again."
        phrase="DEACTIVATE"
        confirmLabel="Deactivate device"
        busy={deactivating}
        error={dialogError}
        onConfirm={() => void deactivate()}
        onClose={() => {
          if (!deactivating) setDeactivateOpen(false)
        }}
      />
    </div>
  )
}
