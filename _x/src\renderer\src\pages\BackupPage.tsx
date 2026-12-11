import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import {
  CalendarClock,
  DatabaseBackup,
  Download,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload
} from 'lucide-react'
import type { BackupSchedule, SnapshotContents, SnapshotInfo } from '@shared/types'
import { PageHeader } from '../components/PageHeader'
import { Modal } from '../components/Modal'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Badge, CheckBox, EmptyState, Field, Segmented, Spinner, Toggle } from '../components/ui'
import { useAppStore } from '../store/app'
import { notify, notifyError } from '../store/toast'
import { formatBytesShort, formatDate, formatRelative } from '../lib/format'
import { errorMessage } from '../lib/errors'

const CONTENT_OPTIONS: { key: keyof SnapshotContents; label: string; description: string }[] = [
  { key: 'restorePoint', label: 'Windows restore point', description: 'System checkpoint via Checkpoint-Computer' },
  { key: 'registry', label: 'User registry export', description: 'HKCU hive exported with reg.exe' },
  { key: 'services', label: 'Service start states', description: 'Every service, its status and start type' },
  { key: 'powerPlans', label: 'Power plan dump', description: 'Installed GUIDs and the active scheme' },
  { key: 'tasks', label: 'Scheduled task dump', description: 'Task paths, names and current state' },
  { key: 'drivers', label: 'Driver inventory', description: 'Signed PnP drivers and versions' },
  { key: 'bootConfig', label: 'Boot configuration', description: 'Output of bcdedit for recovery' }
]

const DEFAULT_CONTENTS: SnapshotContents = {
  restorePoint: true,
  registry: true,
  services: true,
  powerPlans: true,
  tasks: false,
  drivers: false,
  bootConfig: true
}

export function BackupPage(): ReactNode {
  const [snapshots, setSnapshots] = useState<SnapshotInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [schedule, setSchedule] = useState<BackupSchedule | null>(null)
  const [scheduleBusy, setScheduleBusy] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [label, setLabel] = useState('Manual snapshot')
  const [contents, setContents] = useState<SnapshotContents>(DEFAULT_CONTENTS)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [restoreTarget, setRestoreTarget] = useState<SnapshotInfo | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<SnapshotInfo | null>(null)
  const [fullRevertOpen, setFullRevertOpen] = useState(false)
  const [dialogBusy, setDialogBusy] = useState(false)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const loadDashboard = useAppStore((state) => state.loadDashboard)

  const load = async (): Promise<void> => {
    setLoading(true)
    try {
      const [list, storedSchedule] = await Promise.all([window.vex.backup.list(), window.vex.backup.getSchedule()])
      setSnapshots(list)
      setSchedule(storedSchedule)
    } catch (error) {
      notifyError('Backups could not be loaded', error)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const createSnapshot = async (): Promise<void> => {
    setCreating(true)
    setCreateError(null)
    try {
      const snapshot = await window.vex.backup.create({ label: label.trim() || 'Manual snapshot', contents })
      setCreateOpen(false)
      setLabel('Manual snapshot')
      setContents(DEFAULT_CONTENTS)
      notify({
        title: 'Snapshot created',
        description: `${snapshot.contents.length} artifacts captured · ${formatBytesShort(snapshot.sizeBytes)}${
          snapshot.restorePointCreated ? ' · restore point ready' : ''
        }`,
        tone: 'success'
      })
      await load()
      void loadDashboard()
    } catch (error) {
      setCreateError(errorMessage(error))
    } finally {
      setCreating(false)
    }
  }

  const restore = async (): Promise<void> => {
    if (!restoreTarget) return
    setDialogBusy(true)
    setDialogError(null)
    try {
      const result = await window.vex.backup.restore(restoreTarget.id, 'RESTORE')
      setRestoreTarget(null)
      notify({
        title: result.errors.length === 0 ? 'Snapshot restored' : 'Snapshot restored with issues',
        description:
          result.errors.length === 0
            ? result.restored.join(' · ') || 'No artifacts were present in this snapshot.'
            : `${result.restored.join(' · ')} — ${result.errors.join(' · ')}`,
        tone: result.errors.length === 0 ? 'success' : 'warn'
      })
      await load()
      void loadDashboard()
    } catch (error) {
      setDialogError(errorMessage(error))
    } finally {
      setDialogBusy(false)
    }
  }

  const removeSnapshot = async (): Promise<void> => {
    if (!deleteTarget) return
    setDialogBusy(true)
    setDialogError(null)
    try {
      await window.vex.backup.remove(deleteTarget.id)
      notify({ title: 'Snapshot deleted', description: deleteTarget.label, tone: 'default' })
      setDeleteTarget(null)
      await load()
      void loadDashboard()
    } catch (error) {
      setDialogError(errorMessage(error))
    } finally {
      setDialogBusy(false)
    }
  }

  const exportSnapshot = async (snapshot: SnapshotInfo): Promise<void> => {
    try {
      const result = await window.vex.backup.export(snapshot.id)
      if (result.path) notify({ title: 'Backup exported', description: result.path, tone: 'success' })
    } catch (error) {
      notifyError('The backup could not be exported', error)
    }
  }

  const importSnapshot = async (): Promise<void> => {
    setImporting(true)
    try {
      const snapshot = await window.vex.backup.import()
      if (snapshot) {
        notify({ title: 'Backup imported', description: snapshot.label, tone: 'success' })
        await load()
        void loadDashboard()
      }
    } catch (error) {
      notifyError('The backup could not be imported', error)
    } finally {
      setImporting(false)
    }
  }

  const saveSchedule = async (next: BackupSchedule): Promise<void> => {
    setSchedule(next)
    setScheduleBusy(true)
    try {
      const saved = await window.vex.backup.setSchedule(next)
      setSchedule(saved)
      notify({
        title: saved.enabled ? 'Automatic backups scheduled' : 'Automatic backups disabled',
        description: saved.enabled
          ? `${saved.frequency === 'daily' ? 'Daily' : 'Weekly'} at ${saved.time}, keeping ${saved.retention} snapshots.`
          : 'Manual snapshots are unaffected.',
        tone: 'success'
      })
    } catch (error) {
      notifyError('The backup schedule could not be saved', error)
      await load()
    } finally {
      setScheduleBusy(false)
    }
  }

  const fullRevert = async (): Promise<void> => {
    setDialogBusy(true)
    setDialogError(null)
    try {
      const result = await window.vex.backup.fullRevert('REVERT')
      setFullRevertOpen(false)
      notify({
        title: 'Full revert finished',
        description: `${result.optimizations} optimizations · ${result.additional} additional · ${result.extreme} Extreme · ${result.apps} apps restored${
          result.errors.length ? ` — ${result.errors.join(' · ')}` : ''
        }`,
        tone: result.errors.length === 0 ? 'success' : 'warn'
      })
      void loadDashboard()
      await load()
    } catch (error) {
      setDialogError(errorMessage(error))
    } finally {
      setDialogBusy(false)
    }
  }

  return (
    <div className="page">
      <PageHeader
        page="backup"
        title="System snapshots"
        subtitle="Capture the state Windows will not remember on its own. Restore points, registry, services, power plans and boot configuration in one folder."
        actions={
          <>
            <button type="button" className="btn" onClick={() => void importSnapshot()} disabled={importing}>
              {importing ? <Spinner /> : <Upload aria-hidden="true" />}
              Import
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
              <Plus aria-hidden="true" />
              New snapshot
            </button>
          </>
        }
      />

      <div className="backup-grid">
        <div className="stack">
          <section className="card">
            <div className="card-head">
              <div>
                <div className="card-title">
                  <DatabaseBackup aria-hidden="true" />
                  Snapshots
                </div>
                <div className="card-sub">
                  {snapshots.length === 0
                    ? 'Nothing captured yet.'
                    : `${snapshots.length} snapshot${snapshots.length === 1 ? '' : 's'} · ${formatBytesShort(
                        snapshots.reduce((sum, snapshot) => sum + snapshot.sizeBytes, 0)
                      )} total`}
                </div>
              </div>
              <button type="button" className="btn btn-sm" onClick={() => void load()}>
                <RotateCcw aria-hidden="true" />
                Refresh
              </button>
            </div>

            {loading ? (
              <div className="stack-sm">
                <div className="skeleton" style={{ height: 58 }} />
                <div className="skeleton" style={{ height: 58 }} />
                <div className="skeleton" style={{ height: 58 }} />
              </div>
            ) : snapshots.length === 0 ? (
              <EmptyState
                icon={ShieldCheck}
                title="No system state captured yet"
                text="Create your first snapshot before applying optimizations or entering Extreme Mode. Windows restore points are included when System Protection is enabled."
                action={
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreateOpen(true)}>
                    <Plus aria-hidden="true" />
                    Create a snapshot
                  </button>
                }
              />
            ) : (
              <div className="list">
                {snapshots.map((snapshot) => (
                  <div key={snapshot.id} className="row-card">
                    <span className="row-icon">
                      <DatabaseBackup aria-hidden="true" />
                    </span>
                    <div className="row-main">
                      <div className="row-title">
                        {snapshot.label}
                        <Badge tone={snapshot.kind === 'auto' ? 'warn' : snapshot.kind === 'manual' ? 'accent' : 'neutral'}>
                          {snapshot.kind}
                        </Badge>
                        {snapshot.restorePointCreated ? <Badge tone="success">Restore point</Badge> : null}
                      </div>
                      <div className="row-sub" title={snapshot.notes?.join(' · ') ?? undefined}>
                        {formatDate(snapshot.createdAt)} · {formatBytesShort(snapshot.sizeBytes)} ·{' '}
                        {snapshot.contents.length} artifacts
                        {snapshot.notes && snapshot.notes.length > 0 ? ` · ${snapshot.notes[0]}` : ''}
                      </div>
                    </div>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Export ${snapshot.label}`}
                        title="Export .vexbak"
                        onClick={() => void exportSnapshot(snapshot)}
                      >
                        <Download aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Restore ${snapshot.label}`}
                        title="Restore snapshot"
                        onClick={() => {
                          setDialogError(null)
                          setRestoreTarget(snapshot)
                        }}
                      >
                        <RotateCcw aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Delete ${snapshot.label}`}
                        title="Delete snapshot"
                        onClick={() => {
                          setDialogError(null)
                          setDeleteTarget(snapshot)
                        }}
                      >
                        <Trash2 aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="card danger-card">
            <div className="card-head">
              <div>
                <div className="card-title">
                  <RotateCcw aria-hidden="true" />
                  Full revert
                </div>
                <div className="card-sub">
                  Walk the activity log backwards and undo every optimization, network change, Extreme item and
                  debloated app that stored an undo record.
                </div>
              </div>
            </div>
            <div className="notice danger">
              This does not roll Windows back to a restore point. Use a snapshot restore above for that. Reboot after
              the revert if any change reported “reboot required”.
            </div>
            <button
              type="button"
              className="btn btn-danger mt-12"
              onClick={() => {
                setDialogError(null)
                setFullRevertOpen(true)
              }}
            >
              <RotateCcw aria-hidden="true" />
              Revert every change
            </button>
          </section>
        </div>

        <div className="stack">
          <section className="card">
            <div className="card-head">
              <div>
                <div className="card-title">
                  <CalendarClock aria-hidden="true" />
                  Automatic backups
                </div>
                <div className="card-sub">Runs while VEX OPTI is open. Old automated snapshots rotate out.</div>
              </div>
              {schedule ? (
                <Toggle
                  checked={schedule.enabled}
                  label="Enable automatic backups"
                  onChange={(enabled) => void saveSchedule({ ...schedule, enabled })}
                  disabled={scheduleBusy}
                />
              ) : null}
            </div>
            {schedule ? (
              <div className="stack-sm">
                <Segmented
                  value={schedule.frequency}
                  options={[
                    { value: 'daily', label: 'Daily' },
                    { value: 'weekly', label: 'Weekly' }
                  ]}
                  onChange={(frequency) => void saveSchedule({ ...schedule, frequency })}
                  label="Backup frequency"
                />
                <div className="schedule-grid">
                  <Field label="Time">
                    <input
                      type="time"
                      className="input"
                      value={schedule.time}
                      onChange={(event) => setSchedule({ ...schedule, time: event.target.value })}
                      onBlur={() => void saveSchedule(schedule)}
                    />
                  </Field>
                  <Field label="Keep">
                    <input
                      type="number"
                      className="input"
                      min={1}
                      max={30}
                      value={schedule.retention}
                      onChange={(event) =>
                        setSchedule({ ...schedule, retention: Number(event.target.value) || 5 })
                      }
                      onBlur={() => void saveSchedule(schedule)}
                    />
                  </Field>
                  <div className="row-between faint" style={{ gridColumn: 'span 2', fontSize: 10 }}>
                    <span>Last run</span>
                    <span>{schedule.lastRunAt ? formatRelative(schedule.lastRunAt) : 'never'}</span>
                  </div>
                </div>
                {scheduleBusy ? <div className="loading-inline"><Spinner />Saving schedule…</div> : null}
              </div>
            ) : (
              <div className="skeleton" style={{ height: 140 }} />
            )}
          </section>

          <section className="card">
            <div className="card-title">
              <ShieldCheck aria-hidden="true" />
              What a snapshot holds
            </div>
            <div className="stack-sm mt-12">
              {CONTENT_OPTIONS.map((option) => (
                <div key={option.key} className="setting-row" style={{ padding: '7px 0' }}>
                  <div className="setting-copy">
                    <div className="setting-name">{option.label}</div>
                    <div className="setting-desc">{option.description}</div>
                  </div>
                  <CheckBox
                    checked={contents[option.key]}
                    label={option.label}
                    onChange={(checked) => setContents((current) => ({ ...current, [option.key]: checked }))}
                  />
                </div>
              ))}
            </div>
            <div className="notice mt-12">
              A restore point requires System Protection and administrator rights. The remaining artifacts are still
              written if Windows refuses the checkpoint.
            </div>
          </section>
        </div>
      </div>

      {createOpen ? (
        <Modal
          title="Create snapshot"
          subtitle="Name this state so you can find it after a tuning session."
          onClose={() => {
            if (!creating) setCreateOpen(false)
          }}
          wide
          footer={
            <>
              <button type="button" className="btn" disabled={creating} onClick={() => setCreateOpen(false)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" disabled={creating} onClick={() => void createSnapshot()}>
                {creating ? <Spinner /> : <DatabaseBackup aria-hidden="true" />}
                {creating ? 'Capturing…' : 'Create snapshot'}
              </button>
            </>
          }
        >
          {createError ? <div className="modal-error">{createError}</div> : null}
          <Field label="Snapshot name" hint="Use something you will recognize later, such as “Pre-Extreme baseline”.">
            <input
              className="input"
              value={label}
              maxLength={80}
              autoFocus
              onChange={(event) => setLabel(event.target.value)}
            />
          </Field>
          <div>
            <div className="field-label mb-12">Artifacts</div>
            <div className="content-grid">
              {CONTENT_OPTIONS.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  className="check-row"
                  onClick={() => setContents((current) => ({ ...current, [option.key]: !current[option.key] }))}
                >
                  <CheckBox
                    checked={contents[option.key]}
                    label={option.label}
                    onChange={(checked) => setContents((current) => ({ ...current, [option.key]: checked }))}
                  />
                  <span className="check-row-copy">
                    <span className="check-row-title">{option.label}</span>
                    <span className="check-row-desc">{option.description}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </Modal>
      ) : null}

      <ConfirmDialog
        open={restoreTarget !== null}
        title="Restore this snapshot?"
        description={
          restoreTarget
            ? `“${restoreTarget.label}” will apply its user registry export, service start states and active power plan. Restart after restoring to be safe.`
            : ''
        }
        phrase="RESTORE"
        confirmLabel="Restore snapshot"
        busy={dialogBusy}
        error={dialogError}
        onConfirm={() => void restore()}
        onClose={() => {
          if (!dialogBusy) setRestoreTarget(null)
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete this snapshot?"
        description={
          deleteTarget
            ? `“${deleteTarget.label}” and its folder will be removed from disk. Exported .vexbak files are not affected.`
            : ''
        }
        phrase="DELETE"
        confirmLabel="Delete snapshot"
        busy={dialogBusy}
        error={dialogError}
        onConfirm={() => void removeSnapshot()}
        onClose={() => {
          if (!dialogBusy) setDeleteTarget(null)
        }}
      />

      <ConfirmDialog
        open={fullRevertOpen}
        title="Revert every recorded change?"
        description="All reversible optimizations, Additional settings, Extreme Mode changes and removed apps will be restored from their stored undo records."
        phrase="REVERT"
        confirmLabel="Revert everything"
        busy={dialogBusy}
        error={dialogError}
        onConfirm={() => void fullRevert()}
        onClose={() => {
          if (!dialogBusy) setFullRevertOpen(false)
        }}
      />
    </div>
  )
}
