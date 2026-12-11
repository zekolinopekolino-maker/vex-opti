import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import {
  Activity,
  BatteryCharging,
  CalendarClock,
  Globe,
  HardDrive,
  Monitor,
  Network,
  Play,
  RefreshCw,
  Square,
  Timer,
  Waves,
  Zap
} from 'lucide-react'
import type {
  AdditionalOverview,
  BufferbloatResult,
  DnsAdapter,
  NetworkGlobals,
  PowerPlan,
  ScheduledTaskInfo,
  TimerResolutionStatus
} from '@shared/types'
import { PageHeader } from '../components/PageHeader'
import { Badge, EmptyState, Notice, Spinner, Toggle } from '../components/ui'
import { notify, notifyError } from '../store/toast'
import { formatRelative } from '../lib/format'
import { errorMessage } from '../lib/errors'

function enabledValue(value: string | undefined): boolean {
  if (!value) return false
  const normalized = value.trim().toLowerCase()
  return normalized === 'enabled' || normalized === '1' || normalized === 'yes' || normalized === 'on'
}

function taskEnabled(task: ScheduledTaskInfo): boolean {
  return task.state.toLowerCase() !== 'disabled'
}

export function AdditionalPage(): ReactNode {
  const [overview, setOverview] = useState<AdditionalOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [bufferbloatRunning, setBufferbloatRunning] = useState(false)
  const [bufferbloat, setBufferbloat] = useState<BufferbloatResult | null>(null)
  const [timerMs, setTimerMs] = useState(0.5)
  const [trimOutput, setTrimOutput] = useState<{ drive: string; output: string } | null>(null)

  const load = async (force = false): Promise<void> => {
    setLoading(true)
    try {
      const result = await window.vex.additional.overview(force)
      setOverview(result)
      setBufferbloat(result.bufferbloat)
      if (result.timer.currentMs !== null) setTimerMs(result.timer.currentMs)
    } catch (error) {
      notifyError('Additional tweaks could not be read', error)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const setPowerPlan = async (plan: PowerPlan): Promise<void> => {
    setBusy(`power:${plan.guid}`)
    try {
      const plans = await window.vex.additional.setPowerPlan(plan.guid)
      setOverview((current) => (current ? { ...current, powerPlans: plans } : current))
      notify({ title: 'Power plan changed', description: plan.name, tone: 'success' })
    } catch (error) {
      notifyError('The power plan could not be activated', error)
    } finally {
      setBusy(null)
    }
  }

  const setNetwork = async (
    feature: 'rss' | 'autotuning' | 'ecn' | 'timestamps',
    enabled: boolean
  ): Promise<void> => {
    setBusy(`net:${feature}`)
    try {
      const network = await window.vex.additional.setNetworkFeature(feature, enabled)
      setOverview((current) => (current ? { ...current, network } : current))
      notify({
        title: 'Network setting updated',
        description: `${feature.toUpperCase()} is now ${enabled ? 'enabled' : 'disabled'}.`,
        tone: 'success'
      })
    } catch (error) {
      notifyError('The network setting could not change', error)
    } finally {
      setBusy(null)
    }
  }

  const setDns = async (adapter: DnsAdapter, mode: 'automatic' | 'cloudflare' | 'google'): Promise<void> => {
    setBusy(`dns:${adapter.id}:${mode}`)
    try {
      await window.vex.additional.setDns(
        overview?.dns.findIndex((entry) => entry.id === adapter.id) ?? 0,
        mode
      )
      const refreshed = await window.vex.additional.overview(true)
      setOverview(refreshed)
      notify({
        title: mode === 'automatic' ? 'DNS returned to DHCP' : 'DNS servers updated',
        description:
          mode === 'automatic'
            ? adapter.name
            : `${adapter.name} · ${mode === 'cloudflare' ? '1.1.1.1 / 1.0.0.1' : '8.8.8.8 / 8.8.4.4'}`,
        tone: 'success'
      })
    } catch (error) {
      notifyError('DNS could not be changed', error)
    } finally {
      setBusy(null)
    }
  }

  const toggleTask = async (task: ScheduledTaskInfo, enabled: boolean): Promise<void> => {
    setBusy(`task:${task.path}\\${task.name}`)
    try {
      const tasks = await window.vex.additional.setTask(task.path, task.name, enabled)
      setOverview((current) => (current ? { ...current, tasks } : current))
      notify({
        title: enabled ? 'Scheduled task enabled' : 'Scheduled task disabled',
        description: task.name,
        tone: 'success'
      })
    } catch (error) {
      notifyError('The scheduled task could not change', error)
    } finally {
      setBusy(null)
    }
  }

  const toggleTrim = async (drive: string): Promise<void> => {
    setBusy(`trim:${drive}`)
    try {
      const result = await window.vex.additional.verifyTrim(drive)
      setTrimOutput({ drive, output: result.output })
      notify({
        title: result.trimEnabled ? `TRIM verified on ${drive}` : `TRIM is disabled on ${drive}`,
        description: result.trimEnabled ? 'Windows reports TRIM support for this volume.' : 'Check the output below.',
        tone: result.trimEnabled ? 'success' : 'warn'
      })
    } catch (error) {
      notifyError('TRIM could not be verified', error)
    } finally {
      setBusy(null)
    }
  }

  const startTimer = async (): Promise<void> => {
    setBusy('timer:start')
    try {
      const timer = await window.vex.additional.startTimer(timerMs)
      setOverview((current) => (current ? { ...current, timer } : current))
      notify({
        title: timer.available ? 'Timer resolution requested' : 'High-resolution timer unavailable',
        description: timer.available
          ? `${timer.requestedMs?.toFixed(2)} ms requested · ${timer.currentMs?.toFixed(2)} ms reported.`
          : 'This Windows build does not expose the NT timer resolution interface.',
        tone: timer.available ? 'success' : 'warn'
      })
    } catch (error) {
      notifyError('Timer resolution could not be changed', error)
    } finally {
      setBusy(null)
    }
  }

  const stopTimer = async (): Promise<void> => {
    setBusy('timer:stop')
    try {
      const timer = await window.vex.additional.stopTimer()
      setOverview((current) => (current ? { ...current, timer } : current))
      notify({ title: 'Timer request released', tone: 'default' })
    } catch (error) {
      notifyError('Timer resolution could not be restored', error)
    } finally {
      setBusy(null)
    }
  }

  const toggleMsi = async (enabled: boolean): Promise<void> => {
    const deviceId = overview?.msi.deviceId
    if (!deviceId) return
    setBusy('msi')
    try {
      const msi = await window.vex.additional.setMsi(deviceId, enabled)
      setOverview((current) => (current ? { ...current, msi } : current))
      notify({
        title: enabled ? 'MSI mode enabled' : 'MSI mode disabled',
        description: msi.deviceName ?? msi.detail,
        tone: 'success'
      })
    } catch (error) {
      notifyError('MSI mode could not change', error)
    } finally {
      setBusy(null)
    }
  }

  const runBufferbloat = async (): Promise<void> => {
    setBufferbloatRunning(true)
    try {
      const result = await window.vex.additional.runBufferbloat()
      setBufferbloat(result)
      notify({
        title: result.available ? `Bufferbloat grade ${result.grade ?? '—'}` : 'Bufferbloat test unavailable',
        description: result.available
          ? `Idle ${result.idleMs?.toFixed(1)} ms · loaded ${result.loadedMs?.toFixed(1)} ms · +${result.increaseMs?.toFixed(1)} ms`
          : result.reason ?? 'The test could not run.',
        tone: result.available ? (result.grade === 'A' || result.grade === 'B' ? 'success' : 'warn') : 'warn'
      })
    } catch (error) {
      notifyError('The bufferbloat test failed', error)
    } finally {
      setBufferbloatRunning(false)
    }
  }

  const network: NetworkGlobals | null = overview?.network ?? null
  const timer: TimerResolutionStatus | null = overview?.timer ?? null
  const grade = bufferbloat?.grade ?? null
  const gradeClass = grade === 'C' ? ' grade-c' : grade === 'D' || grade === 'F' ? ' grade-d' : ''

  return (
    <div className="page">
      <PageHeader
        page="additional"
        title="Additional tweaks"
        subtitle="Power plans, TCP globals, DNS, TRIM, scheduled tasks, timer resolution and MSI mode. Every write records its prior state where Windows exposes it."
        actions={
          <button type="button" className="btn" onClick={() => void load(true)} disabled={loading}>
            {loading ? <Spinner /> : <RefreshCw aria-hidden="true" />}
            Refresh state
          </button>
        }
      />

      {loading && !overview ? (
        <div className="additional-grid">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="skeleton" style={{ height: 210 }} />
          ))}
        </div>
      ) : !overview ? (
        <div className="card">
          <EmptyState
            icon={Activity}
            title="No additional state available"
            text="Windows did not return power, network or storage data. Refresh to retry; individual probe errors are listed when they occur."
          />
        </div>
      ) : (
        <>
          {overview.errors.length > 0 ? (
            <Notice tone="warn">
              Some probes failed: {overview.errors.join(' · ')}
            </Notice>
          ) : null}

          <div className="additional-grid">
            <section className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">
                    <BatteryCharging aria-hidden="true" />
                    Power plan
                  </div>
                  <div className="card-sub">Active scheme comes from powercfg; activating one writes the OS setting.</div>
                </div>
              </div>
              {overview.powerPlans.length === 0 ? (
                <div className="empty-text faint">No power schemes were returned by powercfg.</div>
              ) : (
                <div className="power-list" role="radiogroup" aria-label="Power plan">
                  {overview.powerPlans.map((plan) => (
                    <button
                      key={plan.guid}
                      type="button"
                      role="radio"
                      aria-checked={plan.active}
                      className={`power-option${plan.active ? ' active' : ''}`}
                      disabled={busy === `power:${plan.guid}`}
                      onClick={() => void setPowerPlan(plan)}
                    >
                      <span className="power-radio" />
                      <span className="power-name">{plan.name}</span>
                      {busy === `power:${plan.guid}` ? <Spinner /> : plan.active ? <Badge tone="accent">Active</Badge> : null}
                    </button>
                  ))}
                </div>
              )}
            </section>

            <section className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">
                    <Network aria-hidden="true" />
                    TCP / IP stack
                  </div>
                  <div className="card-sub">Netsh global settings for this machine. Applies to all adapters.</div>
                </div>
                <span className="badge badge-neutral">netsh</span>
              </div>
              {network ? (
                <div>
                  <div className="setting-row">
                    <div className="setting-copy">
                      <div className="setting-name">Receive-side scaling</div>
                      <div className="setting-desc">Spreads inbound processing across CPU cores.</div>
                    </div>
                    <Toggle
                      checked={enabledValue(network.receiveSideScaling)}
                      label="Receive-side scaling"
                      disabled={busy === 'net:rss'}
                      onChange={(enabled) => void setNetwork('rss', enabled)}
                    />
                  </div>
                  <div className="setting-row">
                    <div className="setting-copy">
                      <div className="setting-name">Receive window auto-tuning</div>
                      <div className="setting-desc">
                        Current: <span className="mono">{network.autotuning || 'unknown'}</span>
                      </div>
                    </div>
                    <Toggle
                      checked={network.autotuning.toLowerCase() !== 'disabled'}
                      label="Receive window auto-tuning"
                      disabled={busy === 'net:autotuning'}
                      onChange={(enabled) => void setNetwork('autotuning', enabled)}
                    />
                  </div>
                  <div className="setting-row">
                    <div className="setting-copy">
                      <div className="setting-name">Explicit congestion notification</div>
                      <div className="setting-desc">ECN can reduce retransmissions on supporting networks.</div>
                    </div>
                    <Toggle
                      checked={network.ecn.toLowerCase() !== 'disabled'}
                      label="Explicit congestion notification"
                      disabled={busy === 'net:ecn'}
                      onChange={(enabled) => void setNetwork('ecn', enabled)}
                    />
                  </div>
                  <div className="setting-row">
                    <div className="setting-copy">
                      <div className="setting-name">TCP timestamps</div>
                      <div className="setting-desc">Useful for RTT measurement; some networks strip them.</div>
                    </div>
                    <Toggle
                      checked={network.timestamps.toLowerCase() !== 'disabled'}
                      label="TCP timestamps"
                      disabled={busy === 'net:timestamps'}
                      onChange={(enabled) => void setNetwork('timestamps', enabled)}
                    />
                  </div>
                </div>
              ) : (
                <EmptyState
                  icon={Network}
                  title="TCP globals unavailable"
                  text="netsh did not return a global TCP configuration. The remaining Additional cards still work."
                />
              )}
            </section>

            <section className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">
                    <Globe aria-hidden="true" />
                    DNS resolvers
                  </div>
                  <div className="card-sub">Per-adapter server list. Automatic returns the adapter to DHCP.</div>
                </div>
              </div>
              {overview.dns.length === 0 ? (
                <EmptyState
                  icon={Globe}
                  title="No active adapters"
                  text="No network adapter reported a DNS configuration. Connect an adapter and refresh."
                />
              ) : (
                <div className="dns-list">
                  {overview.dns.map((adapter) => (
                    <div key={adapter.id} className="dns-row">
                      <div className="dns-copy">
                        <div className="dns-name">
                          {adapter.name} {adapter.active ? <Badge tone="success">Up</Badge> : null}
                        </div>
                        <div className="dns-servers">
                          {adapter.servers.length > 0 ? adapter.servers.join(' · ') : 'DHCP-provided'}
                        </div>
                      </div>
                      <div className="dns-actions">
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          disabled={busy?.startsWith(`dns:${adapter.id}`)}
                          onClick={() => void setDns(adapter, 'automatic')}
                        >
                          Auto
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={busy?.startsWith(`dns:${adapter.id}`)}
                          onClick={() => void setDns(adapter, 'cloudflare')}
                        >
                          Cloudflare
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={busy?.startsWith(`dns:${adapter.id}`)}
                          onClick={() => void setDns(adapter, 'google')}
                        >
                          Google
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">
                    <HardDrive aria-hidden="true" />
                    Storage maintenance
                  </div>
                  <div className="card-sub">TRIM health and the delete-notification notification setting.</div>
                </div>
              </div>
              {overview.trim ? (
                <>
                  <div className="setting-row">
                    <div className="setting-copy">
                      <div className="setting-name">Disable delete notifications</div>
                      <div className="setting-desc">
                        {overview.trim.disabledDeleteNotify
                          ? 'Delete notifications are disabled. TRIM should still be verified per volume below.'
                          : 'Delete notifications are enabled, so TRIM hints reach the drive.'}
                      </div>
                    </div>
                    <Badge tone={overview.trim.disabledDeleteNotify ? 'warn' : 'success'}>
                      {overview.trim.disabledDeleteNotify ? 'Disabled' : 'Enabled'}
                    </Badge>
                  </div>
                  <div className="stack-sm mt-8">
                    {overview.trim.volumes.length === 0 ? (
                      <div className="empty-text faint">No fixed volumes were returned.</div>
                    ) : (
                      overview.trim.volumes.map((volume) => (
                        <div key={volume.drive} className="row-between">
                          <div className="row">
                            <span className="chip">
                              <HardDrive aria-hidden="true" />
                              {volume.drive}
                            </span>
                            <span className="faint" style={{ fontSize: 10 }}>
                              {volume.trimSupported === null
                                ? 'TRIM support not reported'
                                : volume.trimSupported
                                  ? 'TRIM supported'
                                  : 'TRIM not supported'}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={busy === `trim:${volume.drive}`}
                            onClick={() => void toggleTrim(volume.drive)}
                          >
                            {busy === `trim:${volume.drive}` ? <Spinner /> : <Zap aria-hidden="true" />}
                            Verify
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                  {trimOutput ? (
                    <pre className="payload-code mt-12" aria-label={`TRIM output for ${trimOutput.drive}`}>
                      {trimOutput.output}
                    </pre>
                  ) : null}
                </>
              ) : (
                <EmptyState
                  icon={HardDrive}
                  title="Storage status unavailable"
                  text="The TRIM probe requires fsutil and administrator rights for a full retrim report."
                />
              )}
            </section>

            <section className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">
                    <Timer aria-hidden="true" />
                    Timer resolution
                  </div>
                  <div className="card-sub">
                    Requests a higher NT timer resolution while this app runs. Released when you stop it.
                  </div>
                </div>
                {timer?.available ? <Badge tone="neutral">{timer.currentMs?.toFixed(2) ?? '—'} ms</Badge> : null}
              </div>
              {timer?.available ? (
                <>
                  <div className="setting-row">
                    <div className="setting-copy">
                      <div className="setting-name">Requested resolution</div>
                      <div className="setting-desc">
                        Supported range {timer.minMs?.toFixed(2) ?? '—'} – {timer.maxMs?.toFixed(2) ?? '—'} ms.
                        {timer.requestedMs !== null ? ' A request is currently active.' : ''}
                      </div>
                    </div>
                    <select
                      className="select"
                      style={{ width: 120 }}
                      value={timerMs}
                      aria-label="Requested timer resolution"
                      onChange={(event) => setTimerMs(Number(event.target.value))}
                    >
                      <option value={0.5}>0.5 ms</option>
                      <option value={1}>1.0 ms</option>
                      <option value={1.5}>1.5 ms</option>
                      <option value={2}>2.0 ms</option>
                      <option value={5}>5.0 ms</option>
                    </select>
                  </div>
                  <div className="row mt-12">
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={busy?.startsWith('timer')}
                      onClick={() => void startTimer()}
                    >
                      {busy === 'timer:start' ? <Spinner /> : <Play aria-hidden="true" />}
                      Request timer
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy?.startsWith('timer') || timer.requestedMs === null}
                      onClick={() => void stopTimer()}
                    >
                      {busy === 'timer:stop' ? <Spinner /> : <Square aria-hidden="true" />}
                      Release
                    </button>
                  </div>
                </>
              ) : (
                <EmptyState
                  icon={Timer}
                  title="High-resolution timer unavailable"
                  text="Windows did not expose NtSetTimerResolution on this build. The request is skipped rather than faked."
                />
              )}
            </section>

            <section className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">
                    <Monitor aria-hidden="true" />
                    MSI mode
                  </div>
                  <div className="card-sub">Message-signaled interrupts reduce DPC overhead on supporting GPUs.</div>
                </div>
                <Badge tone={overview.msi.available ? 'info' : 'neutral'}>
                  {overview.msi.available ? 'Detected' : 'Unavailable'}
                </Badge>
              </div>
              {overview.msi.available && overview.msi.deviceId ? (
                <>
                  <div className="setting-row">
                    <div className="setting-copy">
                      <div className="setting-name">{overview.msi.deviceName ?? 'Display adapter'}</div>
                      <div className="setting-desc">{overview.msi.detail}</div>
                    </div>
                    <Toggle
                      checked={overview.msi.msiEnabled === true}
                      label="MSI mode"
                      disabled={busy === 'msi'}
                      onChange={(enabled) => void toggleMsi(enabled)}
                    />
                  </div>
                  <div className="notice mt-12">
                    A reboot is required for MSI mode changes. If the display does not return after reboot, use Windows
                    safe mode to restore the prior interrupt setting.
                  </div>
                </>
              ) : (
                <EmptyState
                  icon={Monitor}
                  title="No MSI-capable display adapter found"
                  text="The probe reads the interrupt properties of the primary display device. Laptops with hybrid graphics may not expose them."
                />
              )}
            </section>

            <section className="card" style={{ gridColumn: 'span 2' }}>
              <div className="card-head">
                <div>
                  <div className="card-title">
                    <CalendarClock aria-hidden="true" />
                    Third-party scheduled tasks
                  </div>
                  <div className="card-sub">
                    Tasks outside the Microsoft namespace, with their current state. Disabling is reversible.
                  </div>
                </div>
                <button type="button" className="btn btn-sm" onClick={() => void load(true)}>
                  <RefreshCw aria-hidden="true" />
                  Refresh tasks
                </button>
              </div>
              {overview.tasks.length === 0 ? (
                <EmptyState
                  icon={CalendarClock}
                  title="No third-party tasks found"
                  text="Only tasks whose author or path indicates a non-Microsoft publisher are listed here."
                />
              ) : (
                <div className="task-list">
                  {overview.tasks.map((task) => {
                    const id = `task:${task.path}\\${task.name}`
                    return (
                      <div key={`${task.path}\\${task.name}`} className="task-row">
                        <div className="task-copy">
                          <div className="task-name">{task.name}</div>
                          <div className="task-path" title={task.path}>
                            {task.path} · {task.state}
                            {task.author ? ` · ${task.author}` : ''}
                          </div>
                        </div>
                        {busy === id ? (
                          <Spinner />
                        ) : (
                          <Toggle
                            checked={taskEnabled(task)}
                            label={`Toggle ${task.name}`}
                            onChange={(enabled) => void toggleTask(task, enabled)}
                          />
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </section>

            <section className="card" style={{ gridColumn: 'span 2' }}>
              <div className="card-head">
                <div>
                  <div className="card-title">
                    <Waves aria-hidden="true" />
                    Bufferbloat test
                  </div>
                  <div className="card-sub">
                    Measures latency while downloading and uploading through a real HTTP test, then grades the
                    increase.
                  </div>
                </div>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => void runBufferbloat()} disabled={bufferbloatRunning}>
                  {bufferbloatRunning ? <Spinner /> : <Activity aria-hidden="true" />}
                  {bufferbloatRunning ? 'Measuring…' : 'Run test'}
                </button>
              </div>
              {bufferbloat ? (
                bufferbloat.available ? (
                  <div className="bufferbloat">
                    <div className={`bufferbloat-grade${gradeClass}`}>{grade ?? '—'}</div>
                    <div className="bufferbloat-stats">
                      <div>
                        <div className="bb-stat-label">Idle latency</div>
                        <div className="bb-stat-value">{bufferbloat.idleMs?.toFixed(1) ?? '—'} ms</div>
                      </div>
                      <div>
                        <div className="bb-stat-label">Loaded latency</div>
                        <div className="bb-stat-value">{bufferbloat.loadedMs?.toFixed(1) ?? '—'} ms</div>
                      </div>
                      <div>
                        <div className="bb-stat-label">Increase</div>
                        <div className="bb-stat-value">+{bufferbloat.increaseMs?.toFixed(1) ?? '—'} ms</div>
                      </div>
                      <div>
                        <div className="bb-stat-label">Download</div>
                        <div className="bb-stat-value">{bufferbloat.downMbps?.toFixed(1) ?? '—'} Mbps</div>
                      </div>
                      <div>
                        <div className="bb-stat-label">Upload</div>
                        <div className="bb-stat-value">{bufferbloat.upMbps?.toFixed(1) ?? '—'} Mbps</div>
                      </div>
                      <div>
                        <div className="bb-stat-label">Tested</div>
                        <div className="bb-stat-value">{formatRelative(new Date().toISOString())}</div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <Notice tone="warn">
                    {bufferbloat.reason ?? 'The bufferbloat test requires an active internet connection.'}
                  </Notice>
                )
              ) : (
                <div className="empty-text faint">
                  No bufferbloat test has run in this session. The test transfers real data and can use several hundred
                  megabytes on fast connections.
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  )
}
