import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import {
  BellOff,
  Check,
  Clock,
  Coffee,
  DownloadCloud,
  ShieldCheck,
  Square,
  Timer,
  Zap
} from 'lucide-react'
import type { FocusCandidate, FocusState } from '@shared/types'
import { PageHeader } from '../components/PageHeader'
import { Badge, CheckBox, EmptyState, Notice, Spinner, Toggle } from '../components/ui'
import { useAppStore } from '../store/app'
import { notify, notifyError } from '../store/toast'
import { clampPercent, formatDurationMs } from '../lib/format'

const DURATIONS = [15, 25, 45, 60, 90, 120]

export function FocusPage(): ReactNode {
  const [state, setState] = useState<FocusState | null>(null)
  const [candidates, setCandidates] = useState<FocusCandidate[] | null>(null)
  const [minutes, setMinutes] = useState(25)
  const [selectedApps, setSelectedApps] = useState<Set<string>>(new Set())
  const [suppressNotifications, setSuppressNotifications] = useState(true)
  const [pauseUpdates, setPauseUpdates] = useState(false)
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(Date.now())
  const stoppedAtZero = useRef(false)
  const loadModes = useAppStore((store) => store.loadModes)

  const load = async (): Promise<void> => {
    try {
      const [focusState, detected] = await Promise.all([window.vex.focus.state(), window.vex.focus.candidates()])
      setState(focusState)
      setCandidates(detected)
      if (focusState.options) {
        setMinutes(focusState.options.minutes)
        setSelectedApps(new Set(focusState.options.killProcessNames))
        setSuppressNotifications(focusState.options.suppressNotifications)
        setPauseUpdates(focusState.options.pauseUpdates)
      }
    } catch (error) {
      notifyError('Focus Mode state could not be read', error)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  useEffect(() => {
    if (!state?.active) return
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [state?.active])

  const endsAt = state?.endsAt ? new Date(state.endsAt).getTime() : null
  const remaining = state?.active && endsAt ? Math.max(0, endsAt - now) : 0
  const total = state?.options ? state.options.minutes * 60_000 : 0
  const fraction = state?.active && total > 0 ? clampPercent((remaining / total) * 100) / 100 : 0
  const radius = 96
  const circumference = 2 * Math.PI * radius

  useEffect(() => {
    if (!state?.active) {
      stoppedAtZero.current = false
      return
    }
    if (remaining > 0 || stoppedAtZero.current) return
    stoppedAtZero.current = true
    void window.vex.focus
      .stop()
      .then((next) => {
        setState(next)
        void loadModes()
        notify({ title: 'Focus session complete', description: 'Suspended apps and settings were restored.', tone: 'success' })
      })
      .catch((error: unknown) => notifyError('Focus Mode could not restore automatically', error))
  }, [remaining, state?.active, loadModes])

  const start = async (): Promise<void> => {
    setBusy(true)
    try {
      const next = await window.vex.focus.start({
        minutes,
        killProcessNames: [...selectedApps],
        suppressNotifications,
        pauseUpdates
      })
      setState(next)
      setNow(Date.now())
      stoppedAtZero.current = false
      void loadModes()
      notify({
        title: 'Focus session started',
        description: `${minutes} minutes${selectedApps.size > 0 ? ` · ${selectedApps.size} apps closed` : ''}${
          suppressNotifications ? ' · notifications suppressed' : ''
        }`,
        tone: 'success'
      })
    } catch (error) {
      notifyError('Focus Mode could not start', error)
    } finally {
      setBusy(false)
    }
  }

  const stop = async (): Promise<void> => {
    setBusy(true)
    try {
      const next = await window.vex.focus.stop()
      setState(next)
      void loadModes()
      notify({
        title: 'Focus session ended',
        description: next.warnings.length > 0 ? next.warnings.join(' · ') : 'All Focus changes were restored.',
        tone: next.warnings.length > 0 ? 'warn' : 'success'
      })
    } catch (error) {
      notifyError('Focus Mode could not be stopped cleanly', error)
    } finally {
      setBusy(false)
    }
  }

  const safeCandidates = candidates?.filter((candidate) => candidate.safeToKill) ?? []
  const protectedCandidates = candidates?.filter((candidate) => !candidate.safeToKill) ?? []

  return (
    <div className="page">
      <PageHeader
        page="focus"
        title="Focus Mode"
        subtitle="A timed session that closes only safe background apps, suppresses notification toasts and pauses update installs, then restores every captured setting."
        actions={
          state?.active ? (
            <button type="button" className="btn btn-danger" onClick={() => void stop()} disabled={busy}>
              {busy ? <Spinner /> : <Square aria-hidden="true" />}
              End session
            </button>
          ) : (
            <span className="badge badge-neutral">Idle</span>
          )
        }
      />

      <div className="focus-layout">
        <section className="card focus-stage">
          <div className="focus-ring">
            <svg viewBox="0 0 218 218" aria-hidden="true">
              <circle className="ring-bg" cx="109" cy="109" r={radius} />
              <circle
                className="ring-fg"
                cx="109"
                cy="109"
                r={radius}
                strokeDasharray={circumference}
                strokeDashoffset={circumference * (1 - fraction)}
              />
            </svg>
            <div className="focus-time">
              <div className="focus-clock">{state?.active ? formatDurationMs(remaining) : formatDurationMs(minutes * 60_000)}</div>
              <div className="focus-clock-label">{state?.active ? 'Remaining' : 'Planned session'}</div>
            </div>
          </div>

          {state?.active ? (
            <>
              <div className="focus-stage-title">Focus session in progress</div>
              <div className="focus-stage-sub">
                {state.killed.length > 0
                  ? `Closed ${state.killed.join(', ')}. Settings revert when the timer ends or you stop the session.`
                  : 'No app was closed. Notification and update changes remain active until the timer ends.'}
              </div>
              <button type="button" className="btn btn-danger mt-16" onClick={() => void stop()} disabled={busy}>
                {busy ? <Spinner /> : <Square aria-hidden="true" />}
                Stop and restore
              </button>
            </>
          ) : (
            <>
              <div className="focus-stage-title">Ready when you are</div>
              <div className="focus-stage-sub">Pick a length, choose apps to close, and start. Nothing changes before then.</div>
              <div className="focus-duration mt-16" role="radiogroup" aria-label="Focus duration">
                {DURATIONS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={minutes === value}
                    className={`filter-chip${minutes === value ? ' active' : ''}`}
                    onClick={() => setMinutes(value)}
                  >
                    {value} min
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="btn btn-primary btn-block mt-16"
                onClick={() => void start()}
                disabled={busy || minutes <= 0}
              >
                {busy ? <Spinner /> : <Zap aria-hidden="true" />}
                {busy ? 'Starting…' : `Start ${minutes}-minute session`}
              </button>
            </>
          )}

          <div className="focus-meta">
            <div className="focus-meta-item">
              <div className="focus-meta-label">Notifications</div>
              <div className="focus-meta-value">{state?.options?.suppressNotifications ? 'Suppressed' : 'Normal'}</div>
            </div>
            <div className="focus-meta-item">
              <div className="focus-meta-label">Updates</div>
              <div className="focus-meta-value">{state?.options?.pauseUpdates ? 'Paused' : 'Normal'}</div>
            </div>
            <div className="focus-meta-item">
              <div className="focus-meta-label">Apps closed</div>
              <div className="focus-meta-value">{state?.killed.length ?? 0}</div>
            </div>
          </div>
        </section>

        <div className="stack">
          <section className="card">
            <div className="card-head">
              <div>
                <div className="card-title">
                  <Clock aria-hidden="true" />
                  Session options
                </div>
                <div className="card-sub">These settings are captured and reverted automatically.</div>
              </div>
            </div>
            <div className="settings-row">
              <div className="settings-copy">
                <div className="settings-label">Suppress notifications</div>
                <div className="settings-desc">
                  Enables the Focus Assist style suppression through the supported Windows notification setting.
                </div>
              </div>
              <div className="settings-control">
                <Toggle
                  checked={state?.active ? (state.options?.suppressNotifications ?? false) : suppressNotifications}
                  onChange={setSuppressNotifications}
                  disabled={state?.active || busy}
                  label="Suppress notifications"
                />
              </div>
            </div>
            <div className="settings-row">
              <div className="settings-copy">
                <div className="settings-label">Pause update installs</div>
                <div className="settings-desc">
                  Pauses Windows Update installs while the session runs, then restores the prior pause state.
                </div>
              </div>
              <div className="settings-control">
                <Toggle
                  checked={state?.active ? (state.options?.pauseUpdates ?? false) : pauseUpdates}
                  onChange={setPauseUpdates}
                  disabled={state?.active || busy}
                  label="Pause update installs"
                />
              </div>
            </div>
            <div className="notice mt-16">
              <ShieldCheck aria-hidden="true" />
              <div>
                Closing an app is not a kill of protected processes. Focus Mode only offers apps the process probe marks
                safe to close, and game launchers plus tools such as VEX OPTI itself are never listed.
              </div>
            </div>
          </section>

          <section className="card">
            <div className="card-head">
              <div>
                <div className="card-title">
                  <Coffee aria-hidden="true" />
                  Apps to close
                </div>
                <div className="card-sub">
                  {safeCandidates.length} safe candidates · {protectedCandidates.length} protected
                </div>
              </div>
              {!state?.active ? (
                <div className="row">
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() =>
                      setSelectedApps(
                        selectedApps.size === safeCandidates.length
                          ? new Set()
                          : new Set(safeCandidates.map((candidate) => candidate.name))
                      )
                    }
                  >
                    {selectedApps.size === safeCandidates.length && safeCandidates.length > 0 ? 'Clear' : 'Select all'}
                  </button>
                </div>
              ) : (
                <Badge tone="success">Locked</Badge>
              )}
            </div>

            {!candidates ? (
              <div className="stack-sm">
                <div className="skeleton" style={{ height: 28 }} />
                <div className="skeleton" style={{ height: 28 }} />
                <div className="skeleton" style={{ height: 28 }} />
              </div>
            ) : candidates.length === 0 ? (
              <EmptyState
                icon={Check}
                title="Nothing to close"
                text="No matching background apps are currently running. Focus Mode will still suppress notifications and pause updates for the session."
              />
            ) : (
              <div className="focus-apps">
                {candidates.slice(0, 10).map((candidate) => {
                  const active = state?.active ? state.killed.includes(candidate.name) : selectedApps.has(candidate.name)
                  return (
                    <div key={`${candidate.pid}-${candidate.name}`} className={`focus-app${candidate.safeToKill ? '' : ' unsafe'}`}>
                      {!state?.active ? (
                        <CheckBox
                          checked={selectedApps.has(candidate.name)}
                          label={`Select ${candidate.label}`}
                          disabled={!candidate.safeToKill}
                          onChange={(checked) => {
                            setSelectedApps((current) => {
                              const next = new Set(current)
                              if (checked) next.add(candidate.name)
                              else next.delete(candidate.name)
                              return next
                            })
                          }}
                        />
                      ) : (
                        <span className={`live-dot${active ? '' : ' '}`} style={{ background: active ? 'var(--success)' : 'var(--text-faint)' }} />
                      )}
                      <div className="focus-app-copy">
                        <div className="focus-app-name">{candidate.label}</div>
                        <div className="focus-app-status">
                          {candidate.safeToKill ? (active ? 'Currently closed' : 'Safe to close') : 'Protected — never closed'}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            {state?.warnings && state.warnings.length > 0 ? (
              <Notice tone="warn">{state.warnings.join(' · ')}</Notice>
            ) : null}
          </section>

          <div className="notice">
            <Timer aria-hidden="true" />
            <div>
              Focus Mode is a timed convenience, not a security boundary. You can always end it early from this page or
              the tray; the restore runs even if the app is closed normally.
            </div>
          </div>
          <div className="notice">
            <BellOff aria-hidden="true" />
            <div>
              Suppression uses supported Windows registry and notification settings. Some UWP apps may keep their own
              banner behavior; VEX OPTI does not claim otherwise.
            </div>
          </div>
          <div className="notice">
            <DownloadCloud aria-hidden="true" />
            <div>
              Pausing updates never blocks security definitions permanently. The previous pause window is restored when
              the session ends.
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
