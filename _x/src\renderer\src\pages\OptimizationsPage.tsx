import type { ReactNode } from 'react'
import { useEffect, useMemo, useState } from 'react'
import {
  ArrowRight,
  Check,
  FlaskConical,
  Flame,
  RotateCcw,
  Rocket,
  Scale,
  Search,
  Shield,
  Sparkles,
  Undo2,
  Zap
} from 'lucide-react'
import type {
  LogEntry,
  OptimizationCard,
  OptimizationGroup,
  OptimizationPreview,
  ProfileId
} from '@shared/types'
import { PageHeader } from '../components/PageHeader'
import { Modal } from '../components/Modal'
import { ConfirmDialog } from '../components/ConfirmDialog'
import {
  Badge,
  CheckBox,
  EmptyState,
  RiskBadge,
  Spinner
} from '../components/ui'
import { useAppStore } from '../store/app'
import { notify, notifyError } from '../store/toast'
import { formatRelative } from '../lib/format'
import { errorMessage, isTypedConfirmation } from '../lib/errors'

const GROUPS: OptimizationGroup[] = [
  'Memory',
  'CPU',
  'GPU',
  'Latency',
  'Windows',
  'Network',
  'Storage'
]

const PROFILE_META: Record<ProfileId, { label: string; description: string; icon: typeof Scale }> = {
  balanced: { label: 'Balanced', description: 'Six low-risk desktop tweaks', icon: Scale },
  performance: { label: 'Performance', description: 'Deeper CPU, GPU and latency tuning', icon: Rocket },
  aggressive: { label: 'Aggressive', description: 'Every safe and moderate change', icon: Flame }
}

export function OptimizationsPage(): ReactNode {
  const [catalog, setCatalog] = useState<OptimizationCard[]>([])
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [group, setGroup] = useState<'All' | OptimizationGroup>('All')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [profile, setProfile] = useState<ProfileId>('balanced')
  const [previews, setPreviews] = useState<OptimizationPreview[] | null>(null)
  const [previewBusy, setPreviewBusy] = useState(false)
  const [applying, setApplying] = useState(false)
  const [confirmation, setConfirmation] = useState('')
  const [modalError, setModalError] = useState<string | null>(null)
  const [revertAllOpen, setRevertAllOpen] = useState(false)
  const [revertingAll, setRevertingAll] = useState(false)
  const [revertingId, setRevertingId] = useState<number | null>(null)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const loadDashboard = useAppStore((state) => state.loadDashboard)

  const load = async (): Promise<void> => {
    setLoading(true)
    try {
      const [cards, currentProfile, logEntries] = await Promise.all([
        window.vex.optimizations.catalog(),
        window.vex.optimizations.getProfile(),
        window.vex.logs.list(200)
      ])
      setCatalog(cards)
      setProfile(currentProfile)
      setLogs(logEntries.filter((entry) => entry.action.startsWith('optimization.')))
    } catch (error) {
      notifyError('The optimization catalog could not be read', error)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const visible = useMemo(() => {
    const value = query.trim().toLowerCase()
    return catalog.filter((item) => {
      if (group !== 'All' && item.group !== group) return false
      if (!value) return true
      return `${item.name} ${item.mechanism} ${item.group}`.toLowerCase().includes(value)
    })
  }, [catalog, group, query])

  const selectedCards = catalog.filter((item) => selected.has(item.id))
  const requiresExtreme = previews?.some((preview) => preview.risk === 'Extreme') ?? false
  const extremeConfirmed = !requiresExtreme || isTypedConfirmation(confirmation, 'EXTREME')

  const toggle = (id: string): void => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selectProfile = async (nextProfile: ProfileId): Promise<void> => {
    try {
      await window.vex.optimizations.setProfile(nextProfile)
      const ids = await window.vex.optimizations.profileIds(nextProfile)
      setProfile(nextProfile)
      setSelected(new Set(ids))
      setGroup('All')
      notify({
        title: `${PROFILE_META[nextProfile].label} profile loaded`,
        description: `${ids.length} changes selected. Preview before applying.`,
        tone: 'default'
      })
      void loadDashboard()
    } catch (error) {
      notifyError('The profile could not be loaded', error)
    }
  }

  const openPreview = async (): Promise<void> => {
    if (selected.size === 0) {
      notify({ title: 'Select at least one optimization', tone: 'warn' })
      return
    }
    setPreviewBusy(true)
    try {
      const result = await window.vex.optimizations.preview([...selected])
      setPreviews(result)
      setConfirmation('')
      setModalError(null)
    } catch (error) {
      notifyError('The preview could not be generated', error)
    } finally {
      setPreviewBusy(false)
    }
  }

  const apply = async (): Promise<void> => {
    if (!previews) return
    setApplying(true)
    setModalError(null)
    try {
      const result = await window.vex.optimizations.apply(
        previews.map((preview) => preview.id),
        requiresExtreme ? confirmation : undefined
      )
      setPreviews(null)
      setSelected(new Set())
      setConfirmation('')
      if (result.applied.length > 0) {
        notify({
          title: `${result.applied.length} optimizations applied`,
          description: result.snapshotId
            ? 'An Extreme change was selected, so a safety snapshot was created first.'
            : 'Every change is logged and reversible.',
          tone: 'success'
        })
      }
      if (result.failed.length > 0) {
        notify({
          title: `${result.failed.length} changes failed`,
          description: result.failed.map((entry) => `${entry.name}: ${entry.error}`).join(' · '),
          tone: 'warn'
        })
      }
      await load()
      void loadDashboard()
    } catch (error) {
      setModalError(errorMessage(error))
    } finally {
      setApplying(false)
    }
  }

  const revertLog = async (log: LogEntry): Promise<void> => {
    setRevertingId(log.id)
    try {
      const result = await window.vex.optimizations.revertLog(log.id)
      notify({ title: 'Change reverted', description: result.reverted, tone: 'success' })
      await load()
      void loadDashboard()
    } catch (error) {
      notifyError('The change could not be reverted', error)
    } finally {
      setRevertingId(null)
    }
  }

  const revertAll = async (): Promise<void> => {
    setRevertingAll(true)
    setDialogError(null)
    try {
      const result = await window.vex.optimizations.revertAll()
      setRevertAllOpen(false)
      notify({
        title: `${result.reverted} changes reverted`,
        description:
          result.failed.length > 0
            ? `${result.failed.length} entries could not be undone. Check the activity log.`
            : 'The registry and service state stored in each undo record has been restored.',
        tone: result.failed.length === 0 ? 'success' : 'warn'
      })
      await load()
      void loadDashboard()
    } catch (error) {
      setDialogError(errorMessage(error))
    } finally {
      setRevertingAll(false)
    }
  }

  return (
    <div className="page">
      <PageHeader
        page="optimizations"
        title="Optimizations"
        subtitle="Every card is a real Windows change across memory, CPU, GPU, latency, the shell, networking or storage. Preview the exact command and undo path before anything runs."
        actions={
          <>
            <button type="button" className="btn" onClick={() => setRevertAllOpen(true)}>
              <Undo2 aria-hidden="true" />
              Revert all
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void openPreview()}
              disabled={previewBusy || selected.size === 0}
            >
              {previewBusy ? <Spinner /> : <Zap aria-hidden="true" />}
              Preview & apply
              {selected.size > 0 ? ` (${selected.size})` : ''}
            </button>
          </>
        }
      />

      <div className="profile-strip" role="radiogroup" aria-label="Optimization profile">
        {(Object.keys(PROFILE_META) as ProfileId[]).map((id) => {
          const meta = PROFILE_META[id]
          const Icon = meta.icon
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={profile === id}
              className={`profile-card${profile === id ? ' active' : ''}`}
              onClick={() => void selectProfile(id)}
            >
              <span className="profile-icon">
                <Icon aria-hidden="true" />
              </span>
              <span className="profile-copy">
                <span className="profile-name">{meta.label} profile</span>
                <span className="profile-desc">{meta.description}</span>
              </span>
              {profile === id ? <Check size={14} aria-hidden="true" /> : null}
            </button>
          )
        })}
      </div>

      <div className="opt-toolbar">
        <div className="chips-scroll">
          <button
            type="button"
            className={`filter-chip${group === 'All' ? ' active' : ''}`}
            onClick={() => setGroup('All')}
          >
            All · {catalog.length}
          </button>
          {GROUPS.map((item) => {
            const count = catalog.filter((entry) => entry.group === item).length
            return (
              <button
                key={item}
                type="button"
                className={`filter-chip${group === item ? ' active' : ''}`}
                onClick={() => setGroup(item)}
              >
                {item} · {count}
              </button>
            )
          })}
        </div>
        <div className="row">
          <div style={{ position: 'relative', width: 190 }}>
            <Search
              aria-hidden="true"
              size={13}
              style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text-faint)' }}
            />
            <input
              className="input"
              style={{ paddingLeft: 30 }}
              placeholder="Filter tweaks…"
              value={query}
              aria-label="Filter optimizations"
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() =>
              setSelected((current) => {
                const next = new Set(current)
                for (const item of visible) next.add(item.id)
                return next
              })
            }
          >
            Select visible
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setSelected(new Set())} disabled={selected.size === 0}>
            Clear
          </button>
        </div>
      </div>

      {loading ? (
        <div className="opt-grid">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="skeleton" style={{ height: 154 }} />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Sparkles}
            title="No tweaks match this filter"
            text="Clear the search or choose another group. The catalog always reflects this machine's current registry and service state."
            action={
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setQuery('')
                  setGroup('All')
                }}
              >
                Reset filters
              </button>
            }
          />
        </div>
      ) : (
        <div className="opt-grid">
          {visible.map((item) => {
            const isSelected = selected.has(item.id)
            return (
              <div
                key={item.id}
                className={`opt-card${isSelected ? ' selected' : ''}`}
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                onClick={() => toggle(item.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    toggle(item.id)
                  }
                }}
              >
                <div className="opt-head">
                  <div>
                    <div className="opt-name">{item.name}</div>
                    <div className="opt-mechanism mt-8">{item.mechanism}</div>
                  </div>
                  <CheckBox
                    checked={isSelected}
                    label={`Select ${item.name}`}
                    onChange={() => toggle(item.id)}
                  />
                </div>
                <div className="opt-values">
                  <span>{item.current}</span>
                  <ArrowRight aria-hidden="true" />
                  <span className="opt-target">{item.target}</span>
                  {item.enabled ? <Badge tone="success">Applied</Badge> : null}
                </div>
                <div className="opt-foot">
                  <div className="row">
                    <RiskBadge risk={item.risk} />
                    <Badge tone="neutral">{item.group}</Badge>
                  </div>
                  <div className="opt-flags">
                    {item.measured ? (
                      <span title="Measured by the built-in benchmark">
                        <FlaskConical aria-hidden="true" />
                        Bench
                      </span>
                    ) : null}
                    {item.requiresAdmin ? (
                      <span title="Requires administrator rights">
                        <Shield aria-hidden="true" />
                        Admin
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {selected.size > 0 ? (
        <div className="selection-bar">
          <span className="selection-count">
            <strong>{selected.size}</strong> change{selected.size === 1 ? '' : 's'} selected
            {selectedCards.some((card) => card.requiresReboot) ? ' · reboot required for some' : ''}
          </span>
          <div className="row">
            <button type="button" className="btn btn-sm" onClick={() => setSelected(new Set())}>
              Clear
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => void openPreview()}>
              <Zap aria-hidden="true" />
              Preview & apply
            </button>
          </div>
        </div>
      ) : null}

      <section className="card mt-16">
        <div className="card-head">
          <div>
            <div className="card-title">
              <Undo2 aria-hidden="true" />
              Activity
            </div>
            <div className="card-sub">Applied optimization changes with reversible undo records.</div>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => void load()}>
            <RotateCcw aria-hidden="true" />
            Refresh
          </button>
        </div>
        {logs.length === 0 ? (
          <EmptyState
            icon={Undo2}
            title="No optimization activity yet"
            text="Applied changes appear here with their before and after state. Each entry can be reverted individually."
          />
        ) : (
          <div className="recent-list">
            {logs.slice(0, 14).map((log) => (
              <div key={log.id} className="recent-row">
                <div className="recent-copy">
                  <div className="recent-detail">{log.detail}</div>
                  <div className="recent-date">
                    {formatRelative(log.createdAt)} · {log.action.replace('optimization.', '')}
                  </div>
                </div>
                {log.risk ? <RiskBadge risk={log.risk} /> : null}
                {log.reverted ? (
                  <Badge tone="neutral">Reverted</Badge>
                ) : log.undoAvailable ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={revertingId === log.id}
                    onClick={() => void revertLog(log)}
                  >
                    {revertingId === log.id ? <Spinner /> : <Undo2 aria-hidden="true" />}
                    Undo
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </section>

      {previews ? (
        <Modal
          title={`Preview ${previews.length} change${previews.length === 1 ? '' : 's'}`}
          subtitle="Nothing is written until you confirm. Each entry shows the exact state transition and its stored undo path."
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
                onClick={() => void apply()}
              >
                {applying ? <Spinner /> : <Zap aria-hidden="true" />}
                {applying ? 'Applying…' : `Apply ${previews.length} changes`}
              </button>
            </>
          }
        >
          {modalError ? <div className="modal-error">{modalError}</div> : null}
          <div className="stack-sm">
            {previews.map((preview) => (
              <div key={preview.id} className="preview-risk">
                <div className="preview-risk-main">
                  <div className="preview-risk-name">
                    {preview.name} <span className="faint">· {preview.group}</span>
                  </div>
                  <div className="preview-risk-flow">
                    {preview.before} <span className="to">→ {preview.after}</span>
                  </div>
                  <details className="mt-8">
                    <summary className="field-hint" style={{ cursor: 'pointer' }}>
                      Show command and undo
                    </summary>
                    <div className="payload-code mt-8">{preview.command}</div>
                    <div className="payload-code mt-8">{preview.undo}</div>
                  </details>
                  <div className="page-sub" style={{ marginTop: 4, fontSize: 10 }}>
                    {preview.requiresAdmin ? 'Administrator required' : 'Standard user'}
                    {preview.requiresReboot ? ' · Reboot required' : ''}
                  </div>
                </div>
                <RiskBadge risk={preview.risk} />
              </div>
            ))}
          </div>
          {requiresExtreme ? (
            <div className="confirm-phrase">
              <div className="notice danger">
                An Extreme change is selected. A full safety snapshot is created automatically. Type EXTREME to
                proceed.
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
        </Modal>
      ) : null}

      <ConfirmDialog
        open={revertAllOpen}
        title="Revert every optimization?"
        description="Every unreverted optimization in the activity log will be restored from its stored undo record. Service start types and registry values return to their captured state."
        phrase="REVERT"
        confirmLabel="Revert all changes"
        busy={revertingAll}
        error={dialogError}
        onConfirm={() => void revertAll()}
        onClose={() => {
          if (!revertingAll) setRevertAllOpen(false)
        }}
      />
    </div>
  )
}
