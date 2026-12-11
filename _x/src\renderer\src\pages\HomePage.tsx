import type { ReactNode } from 'react'
import { useEffect, useMemo, useState } from 'react'
import {
  ArrowRight,
  Check,
  Cpu,
  Flame,
  Gauge,
  HardDrive,
  MemoryStick,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  Rocket,
  Scale,
  ShieldCheck,
  Sparkles,
  Thermometer,
  Zap
} from 'lucide-react'
import { ROADMAP_DEFINITION } from '@shared/constants'
import type { OptimizationPreview, ProfileId } from '@shared/types'
import { PageHeader } from '../components/PageHeader'
import { LineChart } from '../components/LineChart'
import { Modal } from '../components/Modal'
import { RiskBadge, Spinner } from '../components/ui'
import { navigate, useAppStore } from '../store/app'
import { setMonitoringPaused, useTelemetryStore } from '../store/telemetry'
import { notify, notifyError } from '../store/toast'
import { clampPercent, formatBytesShort, formatGb, formatRelative } from '../lib/format'
import { errorMessage, isTypedConfirmation } from '../lib/errors'

const PROFILE_INFO: Record<ProfileId, { description: string; icon: typeof Scale; nav: string }> = {
  balanced: { description: 'Safe daily defaults', icon: Scale, nav: 'Low risk' },
  performance: { description: 'Deeper gaming tuning', icon: Rocket, nav: 'Moderate' },
  aggressive: { description: 'Every non-extreme tweak', icon: Flame, nav: 'Full suite' }
}

const PROFILE_ORDER: ProfileId[] = ['balanced', 'performance', 'aggressive']

export function HomePage(): ReactNode {
  const dashboard = useAppStore((state) => state.dashboard)
  const loadDashboard = useAppStore((state) => state.loadDashboard)
  const systemInfo = useAppStore((state) => state.systemInfo)
  const loadSystemInfo = useAppStore((state) => state.loadSystemInfo)
  const latest = useTelemetryStore((state) => state.latest)
  const samples = useTelemetryStore((state) => state.samples)
  const paused = useTelemetryStore((state) => state.paused)
  const [profile, setProfile] = useState<ProfileId>('balanced')
  const [previews, setPreviews] = useState<OptimizationPreview[] | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [applying, setApplying] = useState(false)
  const [confirmation, setConfirmation] = useState('')
  const [modalError, setModalError] = useState<string | null>(null)
  const [optimizing, setOptimizing] = useState(false)

  useEffect(() => {
    void loadDashboard()
    void loadSystemInfo()
  }, [loadDashboard, loadSystemInfo])

  useEffect(() => {
    if (dashboard?.selectedProfile) setProfile(dashboard.selectedProfile)
  }, [dashboard?.selectedProfile])

  const roadmap = dashboard?.roadmap ?? ROADMAP_DEFINITION.map((step) => ({ ...step, completed: false, completedAt: null }))
  const completed = roadmap.filter((step) => step.completed).length
  const currentStep = roadmap.find((step) => !step.completed)?.id ?? null
  const progress = Math.round((completed / roadmap.length) * 100)
  const requiresExtreme = previews?.some((preview) => preview.risk === 'Extreme') ?? false
  const extremeConfirmed = !requiresExtreme || isTypedConfirmation(confirmation, 'EXTREME')

  const specs = useMemo(() => {
    if (!systemInfo) return []
    return [
      { icon: Cpu, text: systemInfo.cpuModel.replace(/\s+/g, ' ').trim() },
      { icon: Monitor, text: systemInfo.gpuModel ?? 'GPU sensor unavailable' },
      { icon: MemoryStick, text: `${formatGb(systemInfo.ramTotalBytes, 0)} RAM` },
      { icon: HardDrive, text: systemInfo.osName.replace('Microsoft ', '') }
    ]
  }, [systemInfo])

  const openPreview = async (): Promise<void> => {
    setPreviewLoading(true)
    setOptimizing(true)
    try {
      await window.vex.optimizations.setProfile(profile)
      const ids = await window.vex.optimizations.profileIds(profile)
      const result = await window.vex.optimizations.preview(ids)
      setPreviews(result)
      setConfirmation('')
      setModalError(null)
      void loadDashboard()
    } catch (error) {
      notifyError('Could not prepare the profile preview', error)
    } finally {
      setPreviewLoading(false)
      setOptimizing(false)
    }
  }

  const applyProfile = async (): Promise<void> => {
    if (!previews) return
    setApplying(true)
    setModalError(null)
    try {
      const result = await window.vex.optimizations.apply(
        previews.map((preview) => preview.id),
        requiresExtreme ? confirmation : undefined
      )
      setPreviews(null)
      setConfirmation('')
      if (result.applied.length > 0) {
        notify({
          title: `${result.applied.length} optimizations applied`,
          description: result.snapshotId
            ? `A safety snapshot was created before the change (${result.snapshotId.slice(0, 18)}…).`
            : 'Every applied change is logged and reversible from Optimizations.',
          tone: 'success'
        })
      }
      if (result.failed.length > 0) {
        notify({
          title: `${result.failed.length} changes failed`,
          description: result.failed.map((entry) => entry.name).join(', '),
          tone: 'warn'
        })
      }
      await loadDashboard()
    } catch (error) {
      setModalError(errorMessage(error))
    } finally {
      setApplying(false)
    }
  }

  const cpu = latest?.cpuPct ?? 0
  const ramPct = latest?.ramPct ?? 0
  const gpuPct = latest?.gpuPct ?? null
  const temp = latest?.cpuTempC ?? null
  const clock = latest?.cpuClockMHz ?? null
  const tempTone = temp === null ? 'success' : temp >= 85 ? 'danger' : temp >= 70 ? 'warn' : 'success'

  return (
    <div className="page">
      <PageHeader
        page="home"
        title="Overview"
        subtitle="Live system health, one-click tuning and the setup path for this machine."
        actions={
          <>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                void setMonitoringPaused(!paused).catch((error: unknown) =>
                  notifyError('Monitoring could not change', error)
                )
              }}
            >
              {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
              {paused ? 'Resume' : 'Pause'}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                void loadDashboard()
                void loadSystemInfo()
                notify({ title: 'Dashboard refreshed', tone: 'default' })
              }}
            >
              <RefreshCw aria-hidden="true" />
              Refresh
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void openPreview()} disabled={optimizing}>
              {optimizing ? <Spinner /> : <Zap aria-hidden="true" />}
              Apply tweaks
            </button>
          </>
        }
      />

      <section className="home-hero">
        <div className="hero-main">
          <div className="hero-status">
            <span className="live-dot" aria-hidden="true" />
            {paused ? 'Monitoring paused' : 'Live monitoring active'}
          </div>
          <h2 className="hero-title">Good {greeting()}, {dashboard?.username ?? 'Milos'}.</h2>
          <p className="hero-sub">
            {paused
              ? 'Live sampling is paused. The last known values remain on screen until monitoring resumes.'
              : 'Every metric on this screen comes from your machine. No synthetic scores, no invented frames.'}
          </p>
          <div className="hero-specs">
            {specs.length > 0 ? (
              specs.map((spec) => (
                <span className="chip" key={spec.text}>
                  <spec.icon aria-hidden="true" />
                  {spec.text}
                </span>
              ))
            ) : (
              <>
                <span className="skeleton" style={{ width: 190, height: 26 }} />
                <span className="skeleton" style={{ width: 150, height: 26 }} />
                <span className="skeleton" style={{ width: 100, height: 26 }} />
              </>
            )}
          </div>
          <div className="hero-stats">
            <div>
              <div className="hero-stat-label">Snapshots</div>
              <div className="hero-stat-value">{dashboard ? dashboard.backups : '—'}</div>
            </div>
            <div>
              <div className="hero-stat-label">Tweaks applied</div>
              <div className="hero-stat-value">{dashboard ? dashboard.tweaksApplied : '—'}</div>
            </div>
            <div>
              <div className="hero-stat-label">Reclaimable</div>
              <div className="hero-stat-value">{dashboard ? formatBytesShort(dashboard.cleanupBytes) : '—'}</div>
            </div>
            <div>
              <div className="hero-stat-label">Plan</div>
              <div className="hero-stat-value">{dashboard?.plan ?? '—'}</div>
            </div>
          </div>
        </div>

        <div className="hero-side">
          <div className="row-between">
            <span className="eyebrow">Optimization profile</span>
            <span className="badge badge-neutral">{PROFILE_INFO[profile].nav}</span>
          </div>
          <div className="profile-options" role="radiogroup" aria-label="Optimization profile">
            {PROFILE_ORDER.map((id) => {
              const info = PROFILE_INFO[id]
              const Icon = info.icon
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={profile === id}
                  className={`profile-option${profile === id ? ' active' : ''}`}
                  onClick={() => setProfile(id)}
                >
                  <Icon aria-hidden="true" />
                  <span className="profile-copy">
                    <span className="profile-name">{id[0].toUpperCase() + id.slice(1)}</span>
                    <span className="profile-desc">{info.description}</span>
                  </span>
                  {profile === id ? <Check size={14} aria-hidden="true" /> : null}
                </button>
              )
            })}
          </div>
          <button
            type="button"
            className="btn btn-primary btn-block"
            onClick={() => void openPreview()}
            disabled={optimizing}
          >
            {previewLoading ? <Spinner /> : <Sparkles aria-hidden="true" />}
            Preview {profile} profile
          </button>
          <button type="button" className="btn btn-ghost btn-block" onClick={() => navigate('optimizations')}>
            Open full catalog
            <ArrowRight aria-hidden="true" />
          </button>
        </div>
      </section>

      <section className="metric-grid" aria-label="Live system metrics">
        <div className="metric-card">
          <div className="metric-head">
            <span>Processor</span>
            <Cpu aria-hidden="true" />
          </div>
          <div className="metric-value">
            {latest ? clampPercent(cpu).toFixed(0) : '—'}
            <span className="metric-unit">%</span>
          </div>
          <div className="meter">
            <div className="meter-fill" style={{ width: `${clampPercent(cpu)}%` }} />
          </div>
          <div className="metric-sub">
            {systemInfo ? `${systemInfo.cpuCores} cores / ${systemInfo.cpuThreads} threads` : 'Reading processor…'}
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-head">
            <span>Memory</span>
            <MemoryStick aria-hidden="true" />
          </div>
          <div className="metric-value">
            {latest ? (latest.ramUsedBytes / 1024 ** 3).toFixed(1) : '—'}
            <span className="metric-unit">GB</span>
          </div>
          <div className="meter">
            <div className="meter-fill info" style={{ width: `${clampPercent(ramPct)}%` }} />
          </div>
          <div className="metric-sub">
            {latest
              ? `${clampPercent(ramPct).toFixed(0)}% of ${formatGb(latest.ramTotalBytes, 0)} in use`
              : 'Reading memory…'}
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-head">
            <span>Graphics</span>
            <Gauge aria-hidden="true" />
          </div>
          <div className="metric-value">
            {gpuPct === null ? '—' : gpuPct.toFixed(0)}
            <span className="metric-unit">%</span>
          </div>
          <div className="meter">
            <div
              className="meter-fill success"
              style={{ width: `${gpuPct === null ? 0 : clampPercent(gpuPct)}%` }}
            />
          </div>
          <div className="metric-sub">
            {gpuPct === null
              ? 'GPU utilization sensor not exposed'
              : systemInfo?.gpuModel?.replace(/^AMD\s+|^NVIDIA\s+|^Intel\s+/, '') ?? 'Live GPU sample'}
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-head">
            <span>Thermals</span>
            <Thermometer aria-hidden="true" />
          </div>
          <div className="metric-value">
            {temp === null ? '—' : temp.toFixed(0)}
            <span className="metric-unit">°C</span>
          </div>
          <div className="meter">
            <div
              className={`meter-fill ${tempTone}`}
              style={{ width: `${temp === null ? 0 : clampPercent((temp / 100) * 100)}%` }}
            />
          </div>
          <div className="metric-sub">
            {temp === null
              ? 'Temperature sensor not exposed by this board'
              : clock
                ? `CPU clock ${(clock / 1000).toFixed(2)} GHz`
                : 'Live board sensor'}
          </div>
        </div>
      </section>

      <div className="home-lower">
        <section className="card chart-card" aria-label="Performance graph">
          <div className="card-head">
            <div>
              <div className="card-title">
                <Gauge aria-hidden="true" />
                Live performance
              </div>
              <div className="card-sub">CPU and memory sampled every second from Windows.</div>
            </div>
            <div className="chart-legend">
              <span className="legend-item">
                <span className="legend-dot cpu" /> CPU
              </span>
              <span className="legend-item">
                <span className="legend-dot ram" /> RAM
              </span>
            </div>
          </div>
          <div className="chart-wrap">
            <LineChart samples={samples} />
          </div>
        </section>

        <section className="card roadmap-card" aria-label="Setup roadmap">
          <div className="card-head">
            <div>
              <div className="card-title">
                <ShieldCheck aria-hidden="true" />
                Setup roadmap
              </div>
              <div className="card-sub">
                {completed} of {roadmap.length} steps complete
              </div>
            </div>
            <span className="badge badge-accent">{progress}%</span>
          </div>
          <div className="roadmap-progress" aria-hidden="true">
            <span style={{ width: `${progress}%` }} />
          </div>
          <div className="roadmap">
            {roadmap.map((step, index) => {
              const state = step.completed ? 'done' : step.id === currentStep ? 'current' : ''
              return (
                <div key={step.id} className={`roadmap-step ${state}`.trim()}>
                  <span className="roadmap-dot">
                    {step.completed ? <Check aria-hidden="true" /> : index + 1}
                  </span>
                  <span className="roadmap-copy">
                    <span className="roadmap-title">{step.title}</span>
                    <span className="roadmap-sub">{step.subtitle}</span>
                  </span>
                  <span className="roadmap-date">
                    {step.completedAt ? formatRelative(step.completedAt) : step.completed ? 'Done' : ''}
                  </span>
                </div>
              )
            })}
          </div>
        </section>
      </div>

      {previews ? (
        <Modal
          title={`Preview ${profile} profile`}
          subtitle="Every command below runs locally through the allowlisted PowerShell runner. Nothing is applied until you confirm."
          onClose={() => {
            if (!applying) setPreviews(null)
          }}
          wide
          footer={
            <>
              <button type="button" className="btn" disabled={applying} onClick={() => setPreviews(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={applying || !extremeConfirmed}
                onClick={() => void applyProfile()}
              >
                {applying ? <Spinner /> : <Zap aria-hidden="true" />}
                {applying ? 'Applying…' : `Apply ${previews.length} changes`}
              </button>
            </>
          }
        >
          {modalError ? <div className="modal-error">{modalError}</div> : null}
          {previews.length === 0 ? (
            <div className="empty-text">This profile has no changes configured.</div>
          ) : (
            <div className="stack-sm">
              {previews.map((preview) => (
                <div key={preview.id} className="preview-risk">
                  <div className="preview-risk-main">
                    <div className="preview-risk-name">{preview.name}</div>
                    <div className="preview-risk-flow">
                      {preview.before} <span className="to">→ {preview.after}</span>
                    </div>
                    <div className="page-sub" style={{ marginTop: 3, fontSize: 10 }}>
                      {preview.requiresAdmin ? 'Administrator required' : 'Standard user'}
                      {preview.requiresReboot ? ' · Reboot required' : ''}
                    </div>
                  </div>
                  <RiskBadge risk={preview.risk} />
                </div>
              ))}
            </div>
          )}
          {requiresExtreme ? (
            <div className="confirm-phrase">
              <div className="notice danger">
                This profile includes an Extreme change. Type EXTREME to continue; a safety snapshot will be created
                first.
              </div>
              <input
                className="input"
                value={confirmation}
                placeholder="EXTREME"
                spellCheck={false}
                aria-label="Type EXTREME to confirm"
                onChange={(event) => setConfirmation(event.target.value)}
              />
            </div>
          ) : null}
          <div className="notice">
            A snapshot is created automatically only when the selected set contains an Extreme change. Individual
            changes stay reversible from the activity log.
          </div>
        </Modal>
      ) : null}
    </div>
  )
}

function greeting(): string {
  const hour = new Date().getHours()
  if (hour < 5) return 'night'
  if (hour < 12) return 'morning'
  if (hour < 18) return 'afternoon'
  return 'evening'
}
