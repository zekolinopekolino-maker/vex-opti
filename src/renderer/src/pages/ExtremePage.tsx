import type { ReactNode } from 'react'
import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Check,
  DatabaseBackup,
  Lock,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Zap
} from 'lucide-react'
import type { ExtremeItem, ExtremeState, ServiceItem } from '@shared/types'
import { PageHeader } from '../components/PageHeader'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Badge, EmptyState, Notice, Spinner, Toggle } from '../components/ui'
import { useAppStore } from '../store/app'
import { notify, notifyError } from '../store/toast'
import { formatRelative } from '../lib/format'
import { errorMessage } from '../lib/errors'

type PendingAction =
  | { kind: 'unlock' }
  | { kind: 'item'; item: ExtremeItem; enabled: boolean }
  | { kind: 'service'; service: ServiceItem; disabled: boolean }

export function ExtremePage(): ReactNode {
  const [state, setState] = useState<ExtremeState | null>(null)
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [busy, setBusy] = useState(false)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [serviceQuery, setServiceQuery] = useState('')
  const loadDashboard = useAppStore((store) => store.loadDashboard)

  const load = async (): Promise<void> => {
    setLoading(true)
    try {
      setState(await window.vex.extreme.state())
    } catch (error) {
      notifyError('Extreme Mode state could not be read', error)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const confirm = async (): Promise<void> => {
    if (!pending) return
    setBusy(true)
    setDialogError(null)
    try {
      if (pending.kind === 'unlock') {
        const next = await window.vex.extreme.unlock('EXTREME')
        setState(next)
        setPending(null)
        notify({
          title: 'Extreme Mode unlocked',
          description: next.safetySnapshotId
            ? `Safety snapshot ${next.safetySnapshotId.slice(0, 18)}… was written before unlocking.`
            : 'Unlocked. Create a snapshot manually before enabling items.',
          tone: 'success'
        })
      } else if (pending.kind === 'item') {
        const items = await window.vex.extreme.setItem(pending.item.id, pending.enabled, 'EXTREME')
        setState((current) => (current ? { ...current, items } : current))
        setPending(null)
        notify({
          title: `${pending.item.name} ${pending.enabled ? 'enabled' : 'restored'}`,
          description: pending.enabled
            ? pending.item.requiresReboot
              ? 'Reboot required for this change to take effect.'
              : 'The change is active and recorded in the activity log.'
            : 'The captured prior state was restored.',
          tone: 'success'
        })
        void loadDashboard()
      } else {
        const services = await window.vex.extreme.setService(pending.service.name, pending.disabled, 'EXTREME')
        setState((current) => (current ? { ...current, services } : current))
        setPending(null)
        notify({
          title: `${pending.service.displayName} ${pending.disabled ? 'disabled' : 'restored'}`,
          description: pending.disabled
            ? `Service was ${pending.service.status}; a restart or reboot may be needed.`
            : `Start type restored to ${pending.service.startType}.`,
          tone: 'success'
        })
      }
    } catch (error) {
      setDialogError(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const services = useMemo(() => {
    if (!state) return []
    const value = serviceQuery.trim().toLowerCase()
    if (!value) return state.services
    return state.services.filter((service) =>
      `${service.displayName} ${service.name} ${service.startType} ${service.status}`.toLowerCase().includes(value)
    )
  }, [state, serviceQuery])

  const appliedCount = state?.items.filter((item) => item.applied).length ?? 0
  const disabledServices = state?.services.filter((service) => service.startType === 'Disabled').length ?? 0

  return (
    <div className="page">
      <PageHeader
        page="extreme"
        title="Extreme Mode"
        subtitle="High-impact changes for experienced users: boot timeout, fast startup, memory integrity, driver updates and non-critical service states. A safety snapshot is mandatory."
        actions={
          <>
            <button type="button" className="btn" onClick={() => void load()} disabled={loading}>
              {loading ? <Spinner /> : <RotateCcw aria-hidden="true" />}
              Refresh
            </button>
            <span className={state?.unlocked ? 'badge badge-danger' : 'badge badge-neutral'}>
              {state?.unlocked ? 'Unlocked' : 'Locked'}
            </span>
          </>
        }
      />

      {loading && !state ? (
        <div className="stack">
          <div className="skeleton" style={{ height: 240 }} />
          <div className="skeleton" style={{ height: 260 }} />
        </div>
      ) : !state ? (
        <div className="card">
          <EmptyState
            icon={ShieldAlert}
            title="Extreme Mode state unavailable"
            text="The registry and service probes could not be read. Reopen the app or refresh; no Extreme change can run while state is unknown."
          />
        </div>
      ) : !state.unlocked ? (
        <section className="extreme-gate">
          <div className="gate-icon">
            <Lock aria-hidden="true" />
          </div>
          <h2 className="gate-title">Extreme Mode is locked</h2>
          <p className="gate-sub">
            These changes trade a measurable amount of Windows resilience for latency or boot time. Read each item before
            unlocking. A full safety snapshot is created first and must succeed.
          </p>
          <div className="gate-list">
            <div className="gate-list-item">
              <AlertTriangle aria-hidden="true" />
              Boot timeout and fast startup alter how Windows resumes; a failed resume can require recovery media.
            </div>
            <div className="gate-list-item">
              <AlertTriangle aria-hidden="true" />
              Disabling memory integrity (HVCI) lowers driver-level protection for the whole machine.
            </div>
            <div className="gate-list-item">
              <AlertTriangle aria-hidden="true" />
              Disabling driver updates stops Windows Update from delivering GPU and chipset fixes automatically.
            </div>
            <div className="gate-list-item">
              <AlertTriangle aria-hidden="true" />
              Service state changes can break printing, Bluetooth audio, Xbox features or notifications. Each writes an
              undo record.
            </div>
          </div>
          <div className="gate-actions">
            <button type="button" className="btn" onClick={() => useAppStore.getState().setPage('backup')}>
              <DatabaseBackup aria-hidden="true" />
              Open Backup
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                setDialogError(null)
                setPending({ kind: 'unlock' })
              }}
            >
              <Zap aria-hidden="true" />
              Snapshot &amp; unlock
            </button>
          </div>
          <div className="gate-sub" style={{ marginTop: 14 }}>
            {state.safetySnapshotId
              ? `A prior unlock used safety snapshot ${state.safetySnapshotId.slice(0, 18)}…`
              : 'No safety snapshot has been created by Extreme Mode yet.'}
          </div>
        </section>
      ) : (
        <>
          <section className="safety-banner">
            <ShieldCheck aria-hidden="true" />
            <div className="safety-banner-copy">
              <div className="safety-banner-title">Safety snapshot recorded</div>
              <div className="safety-banner-sub">
                {state.safetySnapshotId
                  ? `${state.safetySnapshotId.slice(0, 22)}… · unlocked ${state.unlockedAt ? formatRelative(state.unlockedAt) : 'this session'}`
                  : 'Unlock succeeded without a snapshot id. Create a manual snapshot before enabling items.'}
              </div>
            </div>
            <button type="button" className="btn btn-sm" onClick={() => useAppStore.getState().setPage('backup')}>
              View snapshots
            </button>
          </section>

          <div className="extreme-grid">
            <section className="extreme-list">
              {state.items.map((item) => (
                <article key={item.id} className="extreme-item">
                  <div className="extreme-item-head">
                    <div>
                      <div className="extreme-name">
                        {item.name} {item.applied ? <Badge tone="danger">Applied</Badge> : null}
                      </div>
                      <div className="extreme-mechanism">{item.mechanism}</div>
                    </div>
                    {busy && pending?.kind === 'item' && pending.item.id === item.id ? (
                      <Spinner />
                    ) : (
                      <Toggle
                        checked={item.applied}
                        label={`Toggle ${item.name}`}
                        onChange={(enabled) => {
                          setDialogError(null)
                          setPending({ kind: 'item', item, enabled })
                        }}
                      />
                    )}
                  </div>
                  <div className="extreme-flow">
                    <span>{item.before}</span>
                    <ArrowRight aria-hidden="true" />
                    <span className="after">{item.after}</span>
                    {item.requiresReboot ? <Badge tone="warn">Reboot</Badge> : null}
                    {item.requiresAdmin ? <Badge tone="neutral">Admin</Badge> : null}
                  </div>
                  <div className="extreme-warning">
                    <AlertTriangle aria-hidden="true" />
                    {item.warning}
                  </div>
                </article>
              ))}
            </section>

            <section className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">
                    <ShieldAlert aria-hidden="true" />
                    Services
                  </div>
                  <div className="card-sub">
                    Non-critical services only. {disabledServices} currently disabled by policy.
                  </div>
                </div>
                <Badge tone={disabledServices > 0 ? 'warn' : 'neutral'}>{disabledServices}</Badge>
              </div>
              <div style={{ position: 'relative', marginBottom: 10 }}>
                <Search
                  aria-hidden="true"
                  size={13}
                  style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text-faint)' }}
                />
                <input
                  className="input"
                  style={{ paddingLeft: 30 }}
                  placeholder="Filter services…"
                  value={serviceQuery}
                  aria-label="Filter services"
                  onChange={(event) => setServiceQuery(event.target.value)}
                />
              </div>
              {services.length === 0 ? (
                <EmptyState
                  icon={Check}
                  title={state.services.length === 0 ? 'No editable services returned' : 'No service matches'}
                  text={
                    state.services.length === 0
                      ? 'Windows did not return the allowlisted service set. Service editing stays unavailable rather than guessing names.'
                      : 'Clear the filter to see the allowlisted services.'
                  }
                />
              ) : (
                <div className="service-list">
                  {services.map((service) => {
                    const disabled = service.startType.toLowerCase() === 'disabled'
                    const isBusy =
                      busy && pending?.kind === 'service' && pending.service.name === service.name
                    return (
                      <div key={service.name} className="service-row">
                        <div className="service-copy">
                          <div className="service-name">{service.displayName}</div>
                          <div className="service-detail">
                            {service.name} · {service.status} · {service.startType}
                          </div>
                        </div>
                        {isBusy ? (
                          <Spinner />
                        ) : (
                          <Toggle
                            checked={!disabled}
                            label={`Toggle ${service.displayName}`}
                            onChange={(enabled) => {
                              setDialogError(null)
                              setPending({ kind: 'service', service, disabled: !enabled })
                            }}
                          />
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
              <Notice tone="danger" icon={AlertTriangle}>
                Disabling services can remove printing, Bluetooth audio, Xbox integration or notification features. Do not
                disable services you do not recognize outside this allowlist.
              </Notice>
            </section>
          </div>

          {appliedCount > 0 ? (
            <Notice tone="warn" icon={AlertTriangle}>
              {appliedCount} Extreme item{appliedCount === 1 ? '' : 's'} active. Reboot before benchmarking so timer,
              boot and driver changes are measured in their actual state.
            </Notice>
          ) : null}
        </>
      )}

      <ConfirmDialog
        open={pending !== null}
        title={
          pending?.kind === 'unlock'
            ? 'Unlock Extreme Mode?'
            : pending?.kind === 'item'
              ? `${pending.enabled ? 'Enable' : 'Restore'} ${pending.item.name}?`
              : pending?.kind === 'service'
                ? `${pending.disabled ? 'Disable' : 'Enable'} ${pending.service.displayName}?`
                : ''
        }
        description={
          pending?.kind === 'unlock'
            ? 'A full safety snapshot is created first. If the snapshot fails, unlocking stops. Type EXTREME to acknowledge the risk.'
            : pending?.kind === 'item'
              ? `${pending.item.mechanism} ${pending.enabled ? 'A reboot may be required.' : 'The captured prior value is restored.'}`
              : pending?.kind === 'service'
                ? `${pending.service.name} is currently ${pending.service.status} with start type ${pending.service.startType}. The prior start type is stored for undo.`
                : ''
        }
        phrase="EXTREME"
        confirmLabel={
          pending?.kind === 'unlock'
            ? 'Create snapshot & unlock'
            : pending?.kind === 'item'
              ? pending.enabled
                ? 'Apply change'
                : 'Restore value'
              : pending?.kind === 'service'
                ? pending.disabled
                  ? 'Disable service'
                  : 'Restore service'
                : 'Confirm'
        }
        busy={busy}
        error={dialogError}
        onConfirm={() => void confirm()}
        onClose={() => {
          if (!busy) setPending(null)
        }}
      />
    </div>
  )
}
