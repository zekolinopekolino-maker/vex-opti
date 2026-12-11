import type { ReactNode } from 'react'
import { useEffect, useMemo, useState } from 'react'
import {
  Archive,
  CheckCircle2,
  FileWarning,
  Flame,
  FolderOpen,
  Globe,
  HardDrive,
  Package,
  RotateCcw,
  ScanLine,
  Sparkles,
  Trash2,
  Undo2
} from 'lucide-react'
import type { CleanupCategoryId, CleanupScan, DebloatPreviewItem, LogEntry } from '@shared/types'
import { PageHeader } from '../components/PageHeader'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Badge, CheckBox, EmptyState, Notice, Spinner } from '../components/ui'
import { useAppStore } from '../store/app'
import { notify, notifyError } from '../store/toast'
import { formatBytesShort, formatRelative } from '../lib/format'

const ICONS: Record<CleanupCategoryId, typeof FolderOpen> = {
  'user-temp': FolderOpen,
  'windows-temp': HardDrive,
  'update-cache': Archive,
  'shader-cache': Sparkles,
  'crash-dumps': FileWarning,
  'windows-logs': FileWarning,
  'browser-cache': Globe,
  'old-installers': Package
}

export function CleanupPage(): ReactNode {
  const [scan, setScan] = useState<CleanupScan | null>(null)
  const [selected, setSelected] = useState<Set<CleanupCategoryId>>(new Set())
  const [scanning, setScanning] = useState(false)
  const [cleaning, setCleaning] = useState(false)
  const [debloatPreview, setDebloatPreview] = useState<DebloatPreviewItem[] | null>(null)
  const [debloatSelected, setDebloatSelected] = useState<Set<string>>(new Set())
  const [debloatBusy, setDebloatBusy] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [appLogs, setAppLogs] = useState<LogEntry[]>([])
  const [revertingId, setRevertingId] = useState<number | null>(null)
  const loadDashboard = useAppStore((state) => state.loadDashboard)

  const load = async (): Promise<void> => {
    try {
      const cached = await window.vex.cleanup.cached()
      if (cached) {
        setScan(cached)
        setSelected(
          new Set(
            cached.categories
              .filter((category) => category.safe && category.sizeBytes > 0)
              .map((category) => category.id)
          )
        )
      }
    } catch (error) {
      notifyError('Cleanup data could not be read', error)
    }

    const [previewResult, logResult] = await Promise.allSettled([
      window.vex.debloat.preview(),
      window.vex.logs.list(120)
    ])
    if (previewResult.status === 'fulfilled') {
      setDebloatPreview(previewResult.value)
      setDebloatSelected(new Set(previewResult.value.map((item) => item.id)))
    }
    if (logResult.status === 'fulfilled') {
      setAppLogs(logResult.value.filter((entry) => entry.action.startsWith('debloat.')))
    }
    const failure = [previewResult, logResult].find((entry) => entry.status === 'rejected')
    if (failure && failure.status === 'rejected') {
      notifyError('App removal data could not be read', failure.reason)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const runScan = async (): Promise<void> => {
    setScanning(true)
    try {
      const result = await window.vex.cleanup.scan()
      setScan(result)
      setSelected(
        new Set(
          result.categories.filter((category) => category.safe && category.sizeBytes > 0).map((category) => category.id)
        )
      )
      void loadDashboard()
      notify({
        title: 'Scan complete',
        description: `${formatBytesShort(result.totalBytes)} across ${result.categories.length} categories.`,
        tone: 'success'
      })
    } catch (error) {
      notifyError('The cleanup scan failed', error)
    } finally {
      setScanning(false)
    }
  }

  const clean = async (): Promise<void> => {
    if (selected.size === 0 || !scan) return
    setCleaning(true)
    setDialogError(null)
    try {
      const result = await window.vex.cleanup.execute([...selected])
      setConfirmOpen(false)
      notify({
        title: `Freed ${formatBytesShort(result.freedBytes)}`,
        description:
          result.skipped.length > 0
            ? `${result.removed.length} categories cleaned · ${result.skipped
                .map((entry) => `${entry.id}: ${entry.reason}`)
                .join(' · ')}`
            : `${result.removed.length} categories cleaned. Files in use were left untouched.`,
        tone: result.skipped.length > 0 ? 'warn' : 'success'
      })
      await runScan()
    } catch (error) {
      setDialogError(error instanceof Error ? error.message : String(error))
    } finally {
      setCleaning(false)
    }
  }

  const applyDebloat = async (): Promise<void> => {
    if (debloatSelected.size === 0) return
    setDebloatBusy(true)
    try {
      const result = await window.vex.debloat.apply([...debloatSelected], 'DEBLOAT')
      notify({
        title: `${result.removed.length} apps removed`,
        description:
          result.failed.length > 0
            ? `${result.failed.length} could not be removed: ${result.failed
                .map((entry) => entry.name)
                .join(', ')}`
            : 'Removed app packages can be reinstalled from the Microsoft Store. Undo is available in the activity list.',
        tone: result.failed.length > 0 ? 'warn' : 'success'
      })
      await load()
      void loadDashboard()
    } catch (error) {
      notifyError('Debloat did not finish', error)
    } finally {
      setDebloatBusy(false)
    }
  }

  const revertDebloat = async (log: LogEntry): Promise<void> => {
    setRevertingId(log.id)
    try {
      const result = await window.vex.debloat.revertLog(log.id)
      notify({ title: 'App package restored', description: result.reverted, tone: 'success' })
      await load()
    } catch (error) {
      notifyError('The package could not be restored', error)
    } finally {
      setRevertingId(null)
    }
  }

  const selectedBytes = useMemo(() => {
    if (!scan) return 0
    return scan.categories
      .filter((category) => selected.has(category.id))
      .reduce((sum, category) => sum + category.sizeBytes, 0)
  }, [scan, selected])

  const categories = scan?.categories ?? []

  return (
    <div className="page">
      <PageHeader
        page="cleanup"
        title="Cleanup"
        subtitle="Reclaim disk space from temp folders, update caches, shader caches and diagnostics. Debloat Windows apps with a reversible removal record."
        actions={
          <>
            <button type="button" className="btn" onClick={() => void runScan()} disabled={scanning}>
              {scanning ? <Spinner /> : <ScanLine aria-hidden="true" />}
              {scanning ? 'Scanning…' : 'Scan now'}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={selected.size === 0 || scanning || cleaning}
              onClick={() => {
                setDialogError(null)
                setConfirmOpen(true)
              }}
            >
              <Trash2 aria-hidden="true" />
              Clean selected
            </button>
          </>
        }
      />

      <section className="cleanup-hero">
        <div className="cleanup-total">
          <div className="eyebrow">Reclaimable space</div>
          <div className="cleanup-value">
            {scan ? formatBytesShort(scan.totalBytes) : '—'}
            {scan ? <span> available</span> : null}
          </div>
          <div className="cleanup-meta">
            {scan
              ? `${selected.size} of ${scan.categories.length} categories selected · ${formatBytesShort(
                  selectedBytes
                )} will be removed · scanned ${formatRelative(scan.scannedAt)}`
              : 'Run a scan to measure every cleanup target on this machine.'}
          </div>
        </div>
        <div className="cleanup-actions">
          {scanning ? <Spinner large /> : null}
          <button type="button" className="btn" onClick={() => void runScan()} disabled={scanning}>
            <RotateCcw aria-hidden="true" />
            Re-scan
          </button>
        </div>
      </section>

      <div className="cleanup-layout">
        <section className="card">
          <div className="card-head">
            <div>
              <div className="card-title">
                <Sparkles aria-hidden="true" />
                Cleanup targets
              </div>
              <div className="card-sub">
                Sizes come from the last scan. Files locked by running processes are skipped, never forced.
              </div>
            </div>
          </div>

          {!scan ? (
            <EmptyState
              icon={ScanLine}
              title="No scan results yet"
              text="The scanner walks known cache and temporary locations, sums file sizes and reports what can be safely deleted. Nothing is removed until you select categories and confirm."
              action={
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void runScan()} disabled={scanning}>
                  {scanning ? <Spinner /> : <ScanLine aria-hidden="true" />}
                  Run the first scan
                </button>
              }
            />
          ) : (
            <div className="cleanup-list">
              {categories.map((category) => {
                const Icon = ICONS[category.id]
                const checked = selected.has(category.id)
                return (
                  <button
                    key={category.id}
                    type="button"
                    className="clean-row"
                    onClick={() => {
                      setSelected((current) => {
                        const next = new Set(current)
                        if (next.has(category.id)) next.delete(category.id)
                        else next.add(category.id)
                        return next
                      })
                    }}
                  >
                    <CheckBox
                      checked={checked}
                      label={`Select ${category.name}`}
                      onChange={() => {
                        setSelected((current) => {
                          const next = new Set(current)
                          if (next.has(category.id)) next.delete(category.id)
                          else next.add(category.id)
                          return next
                        })
                      }}
                    />
                    <span className="clean-icon">
                      <Icon aria-hidden="true" />
                    </span>
                    <span className="clean-copy">
                      <span className="clean-name">
                        {category.name}
                        {!category.safe ? <Badge tone="warn">Review</Badge> : null}
                        {category.requiresAdmin ? <Badge tone="neutral">Admin</Badge> : null}
                      </span>
                      <span className="clean-desc">{category.description}</span>
                    </span>
                    <span className="clean-size">
                      {formatBytesShort(category.sizeBytes)}
                      <span>{category.itemCount.toLocaleString()} files</span>
                    </span>
                  </button>
                )
              })}
            </div>
          )}
          {scan?.categories.some((category) => !category.safe) ? (
            <Notice tone="warn" icon={FileWarning}>
              Categories marked Review may hold troubleshooting data such as crash dumps or update history. Select them
              only when you do not need that history.
            </Notice>
          ) : null}
        </section>

        <div className="stack">
          <section className="card">
            <div className="card-head">
              <div>
                <div className="card-title">
                  <Package aria-hidden="true" />
                  Debloat Windows
                </div>
                <div className="card-sub">
                  Removes provisioned / installed app packages with Remove-AppxPackage and records an undo path.
                </div>
              </div>
              <Badge tone="neutral">{debloatSelected.size} selected</Badge>
            </div>

            {!debloatPreview ? (
              <div className="stack-sm">
                <div className="skeleton" style={{ height: 26 }} />
                <div className="skeleton" style={{ height: 26 }} />
                <div className="skeleton" style={{ height: 26 }} />
              </div>
            ) : debloatPreview.length === 0 ? (
              <EmptyState
                icon={CheckCircle2}
                title="No removable bloat detected"
                text="Every checked Windows app package is either absent or marked non-removable on this build."
              />
            ) : (
              <>
                <div className="debloat-list">
                  {debloatPreview.map((item) => (
                    <div key={item.id} className="debloat-row">
                      <CheckBox
                        checked={debloatSelected.has(item.id)}
                        label={`Select ${item.name}`}
                        onChange={(checked) => {
                          setDebloatSelected((current) => {
                            const next = new Set(current)
                            if (checked) next.add(item.id)
                            else next.delete(item.id)
                            return next
                          })
                        }}
                      />
                      <span className="debloat-name" title={item.packageName}>
                        {item.name}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="row-between mt-12">
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() =>
                      setDebloatSelected(
                        debloatSelected.size === debloatPreview.length
                          ? new Set()
                          : new Set(debloatPreview.map((item) => item.id))
                      )
                    }
                  >
                    {debloatSelected.size === debloatPreview.length ? 'Clear all' : 'Select all'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    disabled={debloatSelected.size === 0 || debloatBusy}
                    onClick={() => void applyDebloat()}
                  >
                    {debloatBusy ? <Spinner /> : <Flame aria-hidden="true" />}
                    {debloatBusy ? 'Removing…' : `Remove ${debloatSelected.size}`}
                  </button>
                </div>
                <Notice tone="warn" icon={FileWarning}>
                  Removal needs the confirmation phrase DEBLOAT. Store-installed apps can be reinstalled from the
                  Microsoft Store; provisioned packages return on the next feature update unless blocked.
                </Notice>
              </>
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <div className="card-title">
                <Undo2 aria-hidden="true" />
                App removal history
              </div>
            </div>
            {appLogs.length === 0 ? (
              <div className="empty-text faint">No app packages have been removed by VEX OPTI on this machine.</div>
            ) : (
              <div className="recent-list">
                {appLogs.slice(0, 8).map((log) => (
                  <div key={log.id} className="recent-row">
                    <div className="recent-copy">
                      <div className="recent-detail">{log.detail}</div>
                      <div className="recent-date">{formatRelative(log.createdAt)}</div>
                    </div>
                    {log.reverted ? (
                      <Badge tone="neutral">Restored</Badge>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={revertingId === log.id}
                        onClick={() => void revertDebloat(log)}
                      >
                        {revertingId === log.id ? <Spinner /> : <Undo2 aria-hidden="true" />}
                        Undo
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Delete the selected files?"
        description={
          scan
            ? `${formatBytesShort(selectedBytes)} will be permanently deleted from ${selected.size} categories. This is a file deletion, not a snapshot revert.`
            : ''
        }
        phrase="CLEAN"
        confirmLabel="Delete files"
        busy={cleaning}
        error={dialogError}
        onConfirm={() => void clean()}
        onClose={() => {
          if (!cleaning) setConfirmOpen(false)
        }}
      />
    </div>
  )
}
