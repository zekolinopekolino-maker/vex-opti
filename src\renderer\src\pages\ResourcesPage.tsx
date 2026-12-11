import type { ReactNode } from 'react'
import { useEffect, useMemo, useState } from 'react'
import {
  Activity,
  Cpu,
  Download,
  FileWarning,
  FlaskConical,
  Gauge,
  HardDrive,
  MemoryStick,
  Monitor,
  RefreshCw,
  Search,
  Thermometer,
  Timer,
  Zap
} from 'lucide-react'
import type {
  BenchmarkState,
  BenchmarkThresholds,
  DpcSample,
  ProcessRow,
  ResourceSnapshot
} from '@shared/types'
import { PageHeader } from '../components/PageHeader'
import { Badge, EmptyState, Notice, Spinner } from '../components/ui'
import { useTelemetryStore } from '../store/telemetry'
import { notify, notifyError } from '../store/toast'
import { formatRelative } from '../lib/format'

export function ResourcesPage(): ReactNode {
  const [snapshot, setSnapshot] = useState<ResourceSnapshot | null>(null)
  const [dpc, setDpc] = useState<DpcSample | null>(null)
  const [benchmark, setBenchmark] = useState<BenchmarkState | null>(null)
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [processName, setProcessName] = useState('')
  const [seconds, setSeconds] = useState(30)
  const [capturing, setCapturing] = useState(false)
  const [canceling, setCanceling] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [savingThresholds, setSavingThresholds] = useState(false)
  const [thresholdDraft, setThresholdDraft] = useState<BenchmarkThresholds | null>(null)
  const latest = useTelemetryStore((state) => state.latest)

  const load = async (quiet = false): Promise<void> => {
    if (!quiet) setLoading(true)
    try {
      const [processes, dpcSample, benchmarkState] = await Promise.all([
        window.vex.resources.processes(),
        window.vex.resources.dpc(),
        window.vex.benchmark.state()
      ])
      setSnapshot(processes)
      setDpc(dpcSample)
      setBenchmark(benchmarkState)
      setThresholdDraft(benchmarkState.thresholds)
    } catch (error) {
      if (!quiet) notifyError('Resource data could not be read', error)
    } finally {
      if (!quiet) setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => void load(true), 4000)
    return () => window.clearInterval(timer)
  }, [])

  const filtered = useMemo(() => {
    if (!snapshot) return []
    const value = query.trim().toLowerCase()
    const rows = value
      ? snapshot.processes.filter((row) => row.name.toLowerCase().includes(value))
      : snapshot.processes
    return rows.slice(0, 40)
  }, [snapshot, query])

  const maxTrace = useMemo(() => {
    if (!dpc) return 1
    return Math.max(dpc.maxMs, ...dpc.trace, 1)
  }, [dpc])

  const exportReport = async (): Promise<void> => {
    try {
      const result = await window.vex.resources.exportReport()
      notify({
        title: result.path ? 'Report saved' : 'Report export cancelled',
        description: result.path ?? 'No file was written.',
        tone: result.path ? 'success' : 'default'
      })
    } catch (error) {
      notifyError('The report could not be written', error)
    }
  }

  const choosePresentMon = async (): Promise<void> => {
    setChoosing(true)
    try {
      const state = await window.vex.benchmark.choosePresentMon()
      setBenchmark(state)
      setThresholdDraft(state.thresholds)
      notify({
        title: state.presentmonPath ? 'PresentMon configured' : 'No PresentMon selected',
        description: state.presentmonPath ?? 'Frame capture stays unavailable until a valid PresentMon executable is chosen.',
        tone: state.presentmonPath ? 'success' : 'default'
      })
    } catch (error) {
      notifyError('PresentMon could not be configured', error)
    } finally {
      setChoosing(false)
    }
  }

  const capture = async (): Promise<void> => {
    if (!processName.trim()) {
      notify({ title: 'Enter a process name', description: 'Example: cs2.exe or game.exe', tone: 'warn' })
      return
    }
    setCapturing(true)
    try {
      const result = await window.vex.benchmark.capture(processName.trim(), seconds)
      setBenchmark((current) =>
        current ? { ...current, captures: [result, ...current.captures].slice(0, 20), lastError: null } : current
      )
      notify({
        title: `Capture ${result.verdict.toLowerCase()}`,
        description:
          result.verdict === 'UNAVAILABLE'
            ? result.reasons.join(' · ') || 'PresentMon did not return frame data.'
            : `${result.metrics.averageFps.toFixed(1)} avg FPS · ${result.metrics.onePercentLowFps.toFixed(1)} 1% low · ${result.metrics.p999Ms.toFixed(1)} ms p99.9`,
        tone: result.verdict === 'PASS' ? 'success' : result.verdict === 'FAIL' ? 'warn' : 'danger'
      })
    } catch (error) {
      notifyError('The benchmark capture failed', error)
    } finally {
      setCapturing(false)
    }
  }

  const saveThresholds = async (): Promise<void> => {
    if (!thresholdDraft) return
    setSavingThresholds(true)
    try {
      const thresholds = await window.vex.benchmark.setThresholds(thresholdDraft)
      setBenchmark((current) => (current ? { ...current, thresholds } : current))
      setThresholdDraft(thresholds)
      notify({ title: 'Benchmark thresholds saved', tone: 'success' })
    } catch (error) {
      notifyError('Thresholds could not be saved', error)
    } finally {
      setSavingThresholds(false)
    }
  }

  const cancelCapture = async (): Promise<void> => {
    setCanceling(true)
    try {
      await window.vex.benchmark.capture('__cancel__', 0)
    } catch {
      // The runner reports cancellation through the capture error; the button is best-effort.
    } finally {
      setCanceling(false)
    }
  }

  return (
    <div className="page">
      <PageHeader
        page="resources"
        title="Resources"
        subtitle="Live process cost, DPC latency, frame-time capture through PresentMon and a text report you can keep. No synthetic benchmark numbers."
        actions={
          <>
            <button type="button" className="btn" onClick={() => void load()} disabled={loading}>
              {loading ? <Spinner /> : <RefreshCw aria-hidden="true" />}
              Refresh
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void exportReport()}>
              <Download aria-hidden="true" />
              Export report
            </button>
          </>
        }
      />

      <div className="resources-layout">
        <div className="stack">
          <section className="card">
            <div className="card-head">
              <div>
                <div className="card-title">
                  <Activity aria-hidden="true" />
                  Top processes
                </div>
                <div className="card-sub">
                  CPU percentage is normalized across all logical processors. RAM is working set.
                </div>
              </div>
              <div className="row">
                <div style={{ position: 'relative', width: 180 }}>
                  <Search
                    aria-hidden="true"
                    size={13}
                    style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text-faint)' }}
                  />
                  <input
                    className="input"
                    style={{ paddingLeft: 30 }}
                    placeholder="Filter processes…"
                    value={query}
                    aria-label="Filter processes"
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </div>
                <Badge tone="neutral">{snapshot?.processes.length ?? 0}</Badge>
              </div>
            </div>

            {!snapshot && loading ? (
              <div className="skeleton" style={{ height: 300 }} />
            ) : filtered.length === 0 ? (
              <EmptyState
                icon={Activity}
                title={query ? 'No process matches this filter' : 'No process data returned'}
                text={
                  query
                    ? 'Clear the filter to see every running process.'
                    : 'The process probe returned an empty list. Windows may be blocking CIM access; try running as administrator.'
                }
              />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Process</th>
                      <th className="num">PID</th>
                      <th className="num">CPU</th>
                      <th className="num">RAM</th>
                      <th className="num">Disk</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((row: ProcessRow) => (
                      <tr key={`${row.pid}-${row.name}`}>
                        <td>
                          {row.name} <span className="pid">· {row.pid}</span>
                        </td>
                        <td className="num pid">{row.pid}</td>
                        <td className="num">{row.cpuPct.toFixed(1)}%</td>
                        <td className="num">{row.ramMB.toFixed(0)} MB</td>
                        <td className="num">{row.diskMBps.toFixed(1)} MB/s</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <div>
                <div className="card-title">
                  <Timer aria-hidden="true" />
                  DPC latency
                </div>
                <div className="card-sub">
                  Deferred procedure call time sampled through the kernel counter. Spikes above 1 ms point at a driver.
                </div>
              </div>
              <Badge tone={dpc && dpc.maxMs > 1 ? 'warn' : 'success'}>
                {dpc ? `${dpc.maxMs.toFixed(2)} ms max` : '—'}
              </Badge>
            </div>
            {dpc ? (
              <>
                <div className="dpc-bars" aria-label="DPC latency trace">
                  {dpc.trace.map((value, index) => {
                    const height = Math.max(2, (value / maxTrace) * 100)
                    const hot = value > maxTrace * 0.66
                    return (
                      <div
                        key={index}
                        className={`dpc-bar${hot ? ' hot' : ''}`}
                        style={{ height: `${height}%` }}
                        title={`${value.toFixed(3)} ms`}
                      />
                    )
                  })}
                </div>
                <div className="row-between mt-8 faint" style={{ fontSize: 9.5 }}>
                  <span>Current {dpc.currentMs.toFixed(3)} ms</span>
                  <span>Window max {dpc.maxMs.toFixed(3)} ms</span>
                  <span>Sampled {formatRelative(new Date(dpc.ts).toISOString())}</span>
                </div>
              </>
            ) : (
              <EmptyState
                icon={Timer}
                title="DPC counter unavailable"
                text="Windows did not expose the DPC time counter. The benchmark can still run; its DPC section will report unavailable."
              />
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <div>
                <div className="card-title">
                  <FlaskConical aria-hidden="true" />
                  Frame-time benchmark
                </div>
                <div className="card-sub">
                  PresentMon captures real present events for the named process. Thresholds decide PASS or FAIL.
                </div>
              </div>
              <div className="row">
                <Badge tone={benchmark?.presentmonPath ? 'success' : 'warn'}>
                  {benchmark?.presentmonPath ? 'PresentMon ready' : 'PresentMon missing'}
                </Badge>
                <button type="button" className="btn btn-sm" onClick={() => void choosePresentMon()} disabled={choosing}>
                  {choosing ? <Spinner /> : <Zap aria-hidden="true" />}
                  Choose
                </button>
              </div>
            </div>

            {!benchmark?.presentmonPath ? (
              <Notice tone="warn" icon={FileWarning}>
                PresentMon was not found automatically and no path is configured. Frame metrics stay unavailable rather
                than shown as zero. Download PresentMon, then choose its executable here.
              </Notice>
            ) : null}

            <div className="row mt-12" style={{ flexWrap: 'wrap' }}>
              <input
                className="input"
                style={{ flex: 1, minWidth: 150 }}
                placeholder="Process name, e.g. cs2.exe"
                value={processName}
                aria-label="Benchmark process name"
                onChange={(event) => setProcessName(event.target.value)}
              />
              <div className="input-row" style={{ flex: 'none' }}>
                <input
                  className="input"
                  type="number"
                  min={5}
                  max={120}
                  value={seconds}
                  aria-label="Capture seconds"
                  style={{ width: 76 }}
                  onChange={(event) => setSeconds(Math.max(5, Math.min(120, Number(event.target.value) || 30)))}
                />
                <span className="input-suffix">sec</span>
              </div>
              <button type="button" className="btn btn-primary" onClick={() => void capture()} disabled={capturing}>
                {capturing ? <Spinner /> : <Gauge aria-hidden="true" />}
                {capturing ? 'Capturing…' : 'Capture'}
              </button>
              {capturing ? (
                <button type="button" className="btn btn-ghost" onClick={() => void cancelCapture()} disabled={canceling}>
                  Cancel
                </button>
              ) : null}
            </div>

            {benchmark?.lastError ? <div className="error-box mt-12">{benchmark.lastError}</div> : null}

            {benchmark && benchmark.captures.length > 0 ? (
              <div className="mt-12">
                {benchmark.captures.slice(0, 5).map((entry) => (
                  <div key={entry.id} className="capture-row">
                    <span className="capture-game">
                      {entry.processName} <span className="faint">· {formatRelative(entry.capturedAt)}</span>
                    </span>
                    <span className="capture-metric">
                      {entry.verdict === 'UNAVAILABLE'
                        ? entry.reasons[0] ?? 'No frames'
                        : `${entry.metrics.averageFps.toFixed(1)} fps · ${entry.metrics.onePercentLowFps.toFixed(1)} 1% · ${entry.metrics.p999Ms.toFixed(1)} ms`}
                    </span>
                    <span
                      className={`verdict ${entry.verdict === 'PASS' ? 'pass' : entry.verdict === 'FAIL' ? 'fail' : 'unavailable'}`}
                    >
                      {entry.verdict}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty-text faint mt-12">
                No captures yet. Launch the game, then capture 30 to 60 seconds of representative gameplay.
              </div>
            )}

            {thresholdDraft ? (
              <div className="mt-16">
                <div className="row-between mb-12">
                  <span className="eyebrow">Pass thresholds</span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => void saveThresholds()}
                    disabled={savingThresholds}
                  >
                    {savingThresholds ? <Spinner /> : null}
                    Save thresholds
                  </button>
                </div>
                <div className="threshold-grid">
                  <label className="field">
                    <span className="field-label">1% low FPS · minimum</span>
                    <input
                      className="input"
                      type="number"
                      step={1}
                      value={thresholdDraft.onePercentLowFps}
                      onChange={(event) =>
                        setThresholdDraft((current) =>
                          current ? { ...current, onePercentLowFps: Number(event.target.value) || 0 } : current
                        )
                      }
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">0.1% low FPS · minimum</span>
                    <input
                      className="input"
                      type="number"
                      step={1}
                      value={thresholdDraft.pointOnePercentLowFps}
                      onChange={(event) =>
                        setThresholdDraft((current) =>
                          current ? { ...current, pointOnePercentLowFps: Number(event.target.value) || 0 } : current
                        )
                      }
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">p99 frame time · maximum (ms)</span>
                    <input
                      className="input"
                      type="number"
                      step={0.1}
                      value={thresholdDraft.p99Ms}
                      onChange={(event) =>
                        setThresholdDraft((current) =>
                          current ? { ...current, p99Ms: Number(event.target.value) || 0 } : current
                        )
                      }
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">p99.9 frame time · maximum (ms)</span>
                    <input
                      className="input"
                      type="number"
                      step={0.1}
                      value={thresholdDraft.p999Ms}
                      onChange={(event) =>
                        setThresholdDraft((current) =>
                          current ? { ...current, p999Ms: Number(event.target.value) || 0 } : current
                        )
                      }
                    />
                  </label>
                </div>
              </div>
            ) : null}
          </section>
        </div>

        <div className="stack">
          <section className="card">
            <div className="card-head">
              <div className="card-title">
                <Cpu aria-hidden="true" />
                Live snapshot
              </div>
              <span className="live-dot" aria-hidden="true" />
            </div>
            <div className="stack-sm">
              <div className="setting-row" style={{ padding: '7px 0' }}>
                <div className="setting-copy">
                  <div className="setting-name">
                    <Cpu size={12} aria-hidden="true" /> Processor
                  </div>
                  <div className="setting-desc">All-core utilization</div>
                </div>
                <div className="value-text">{latest ? `${latest.cpuPct.toFixed(0)}%` : '—'}</div>
              </div>
              <div className="setting-row" style={{ padding: '7px 0' }}>
                <div className="setting-copy">
                  <div className="setting-name">
                    <MemoryStick size={12} aria-hidden="true" /> Memory
                  </div>
                  <div className="setting-desc">Physical RAM in use</div>
                </div>
                <div className="value-text">
                  {latest ? `${(latest.ramUsedBytes / 1024 ** 3).toFixed(1)} GB` : '—'}
                </div>
              </div>
              <div className="setting-row" style={{ padding: '7px 0' }}>
                <div className="setting-copy">
                  <div className="setting-name">
                    <Monitor size={12} aria-hidden="true" /> Graphics
                  </div>
                  <div className="setting-desc">GPU engine utilization</div>
                </div>
                <div className="value-text">{latest?.gpuPct !== null && latest?.gpuPct !== undefined ? `${latest.gpuPct.toFixed(0)}%` : '—'}</div>
              </div>
              <div className="setting-row" style={{ padding: '7px 0' }}>
                <div className="setting-copy">
                  <div className="setting-name">
                    <Thermometer size={12} aria-hidden="true" /> Temperature
                  </div>
                  <div className="setting-desc">Board sensor</div>
                </div>
                <div className="value-text">
                  {latest?.cpuTempC !== null && latest?.cpuTempC !== undefined ? `${latest.cpuTempC.toFixed(0)} °C` : '—'}
                </div>
              </div>
              <div className="setting-row" style={{ padding: '7px 0' }}>
                <div className="setting-copy">
                  <div className="setting-name">
                    <HardDrive size={12} aria-hidden="true" /> Disk
                  </div>
                  <div className="setting-desc">Busy time</div>
                </div>
                <div className="value-text">{latest?.diskPct !== null && latest?.diskPct !== undefined ? `${latest.diskPct.toFixed(0)}%` : '—'}</div>
              </div>
            </div>
            <div className="notice mt-12">
              <Activity aria-hidden="true" />
              <div>Telemetry samples once per second. The process and DPC tables refresh every four seconds.</div>
            </div>
          </section>

          <section className="card">
            <div className="card-title">
              <Download aria-hidden="true" />
              Report contents
            </div>
            <div className="stack-sm mt-12">
              <div className="value-text" style={{ textAlign: 'left', lineHeight: 1.55 }}>
                System identity, hardware, current telemetry, the process table, DPC trace, every saved capture and the
                active benchmark thresholds. Written as a plain-text report through a save dialog.
              </div>
              <button type="button" className="btn btn-block" onClick={() => void exportReport()}>
                <Download aria-hidden="true" />
                Export text report
              </button>
            </div>
          </section>

          <section className="card">
            <div className="card-title">
              <FlaskConical aria-hidden="true" />
              Judging a capture
            </div>
            <div className="stack-sm mt-12">
              <div className="setting-row" style={{ padding: '7px 0' }}>
                <div className="setting-copy">
                  <div className="setting-name">PASS</div>
                  <div className="setting-desc">Every saved threshold is met and PresentMon returned frames.</div>
                </div>
                <span className="verdict pass">PASS</span>
              </div>
              <div className="setting-row" style={{ padding: '7px 0' }}>
                <div className="setting-copy">
                  <div className="setting-name">FAIL</div>
                  <div className="setting-desc">At least one threshold is missed by the captured frame data.</div>
                </div>
                <span className="verdict fail">FAIL</span>
              </div>
              <div className="setting-row" style={{ padding: '7px 0' }}>
                <div className="setting-copy">
                  <div className="setting-name">UNAVAILABLE</div>
                  <div className="setting-desc">PresentMon is missing or the process produced no frames.</div>
                </div>
                <span className="verdict unavailable">N/A</span>
              </div>
            </div>
            <div className="notice mt-12">
              A FAIL is information, not a verdict on the tweak. Re-run the same scene, resolution and frame cap before
              comparing two captures.
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
