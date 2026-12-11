import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import {
  ArrowDownToLine,
  DownloadCloud,
  FolderCog,
  FolderOpen,
  History,
  Info,
  MonitorCog,
  RefreshCw,
  RotateCcw,
  ScrollText,
  ShieldCheck
} from 'lucide-react'
import type { AppInfo, AppSettings, UpdateState } from '@shared/types'
import { PageHeader } from '../components/PageHeader'
import { Badge, Notice, Segmented, Select, Spinner, Toggle } from '../components/ui'
import { useAppStore } from '../store/app'
import { notify, notifyError } from '../store/toast'
import { formatDate, shortPath } from '../lib/format'

const UPDATE_LABEL: Record<UpdateState['status'], string> = {
  idle: 'Not checked',
  checking: 'Checking for updates',
  available: 'Update available',
  downloading: 'Downloading',
  ready: 'Ready to install',
  error: 'Update error',
  current: 'Up to date'
}

export function SettingsPage(): ReactNode {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [update, setUpdate] = useState<UpdateState | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)

  const load = async (): Promise<void> => {
    setLoading(true)
    try {
      const [stored, appInfo, updateState] = await Promise.all([
        window.vex.settings.get(),
        window.vex.app.info(),
        window.vex.updater.state()
      ])
      setSettings(stored)
      setInfo(appInfo)
      setUpdate(updateState)
    } catch (error) {
      notifyError('Settings could not be loaded', error)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    const unsubscribe = window.vex.app.onUpdaterState((state) => setUpdate(state))
    return unsubscribe
  }, [])

  const patchSettings = async (patch: Partial<AppSettings>, success: string): Promise<void> => {
    setBusy('settings')
    try {
      const next = await window.vex.settings.update(patch)
      setSettings(next)
      notify({ title: success, tone: 'success' })
    } catch (error) {
      notifyError('The setting could not be saved', error)
      await load()
    } finally {
      setBusy(null)
    }
  }

  const chooseFolder = async (): Promise<void> => {
    setBusy('folder')
    try {
      const next = await window.vex.settings.chooseDataFolder()
      setSettings(next)
      notify({ title: 'Data folder updated', description: next.dataFolder, tone: 'success' })
    } catch (error) {
      notifyError('The data folder could not be changed', error)
    } finally {
      setBusy(null)
    }
  }

  const openDataFolder = async (): Promise<void> => {
    try {
      await window.vex.settings.openDataFolder()
    } catch (error) {
      notifyError('The data folder could not be opened', error)
    }
  }

  const openLogs = async (): Promise<void> => {
    try {
      await window.vex.settings.openLogs()
    } catch (error) {
      notifyError('The log folder could not be opened', error)
    }
  }

  const checkUpdates = async (): Promise<void> => {
    setBusy('check')
    try {
      const next = await window.vex.updater.check()
      setUpdate(next)
      if (next.status === 'current') {
        notify({ title: 'No update available', description: next.error ?? `Version ${next.currentVersion} is current.`, tone: 'default' })
      } else if (next.status === 'available') {
        notify({ title: `Version ${next.availableVersion} available`, tone: 'success' })
      } else if (next.status === 'error') {
        notify({ title: 'Update check failed', description: next.error ?? 'Unknown updater error.', tone: 'danger' })
      }
    } catch (error) {
      notifyError('The update check failed', error)
    } finally {
      setBusy(null)
    }
  }

  const download = async (): Promise<void> => {
    setBusy('download')
    try {
      const next = await window.vex.updater.download()
      setUpdate(next)
      notify({ title: 'Update downloading', tone: 'default' })
    } catch (error) {
      notifyError('The update could not be downloaded', error)
    } finally {
      setBusy(null)
    }
  }

  const install = async (): Promise<void> => {
    setBusy('install')
    try {
      notify({
        title: 'Installing update',
        description: 'VEX OPTI will close and restart when the installer finishes.',
        tone: 'default'
      })
      await window.vex.updater.install()
    } catch (error) {
      notifyError('The update could not be installed', error)
      setBusy(null)
    }
  }

  const rollback = async (): Promise<void> => {
    setBusy('rollback')
    try {
      const result = await window.vex.updater.rollback()
      notify({
        title: result.launched ? 'Rolling back' : 'Rollback did not start',
        description: result.message,
        tone: result.launched ? 'success' : 'warn'
      })
    } catch (error) {
      notifyError('Rollback is unavailable', error)
    } finally {
      setBusy(null)
    }
  }

  const changeChannel = async (channel: 'stable' | 'beta'): Promise<void> => {
    setBusy('channel')
    try {
      const next = await window.vex.updater.setChannel(channel)
      setUpdate(next)
      const saved = await window.vex.settings.update({ updateChannel: channel })
      setSettings(saved)
      notify({
        title: `${channel === 'beta' ? 'Beta' : 'Stable'} channel selected`,
        description:
          channel === 'beta'
            ? 'Beta builds may include unfinished changes. Rollback remains available after a successful install.'
            : 'Update checks now follow the stable release feed.',
        tone: 'success'
      })
    } catch (error) {
      notifyError('The update channel could not be changed', error)
      await load()
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="page">
      <PageHeader
        page="settings"
        title="Settings"
        subtitle="Tray behavior, startup, data location, logging and the update pipeline. Everything here is stored in the local settings table except startup registration, which uses the Windows login item API."
        actions={
          <button type="button" className="btn" onClick={() => void load()} disabled={loading}>
            {loading ? <Spinner /> : <RefreshCw aria-hidden="true" />}
            Refresh
          </button>
        }
      />

      {loading && !settings ? (
        <div className="settings-layout">
          <div className="stack">
            <div className="skeleton" style={{ height: 230 }} />
            <div className="skeleton" style={{ height: 210 }} />
          </div>
          <div className="skeleton" style={{ height: 280 }} />
        </div>
      ) : !settings ? (
        <div className="card">
          <Notice tone="danger">Settings are unavailable. Reopen the app and try again.</Notice>
        </div>
      ) : (
        <div className="settings-layout">
          <div className="settings-stack">
            <section className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">
                    <MonitorCog aria-hidden="true" />
                    Behavior
                  </div>
                  <div className="card-sub">How VEX OPTI starts and what closing the window does.</div>
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-copy">
                  <div className="settings-label">Launch at sign-in</div>
                  <div className="settings-desc">
                    Registers the installed app as a startup item with the <span className="mono">--hidden</span> flag.
                    Development builds only log the preference because Electron cannot register them as login items.
                  </div>
                </div>
                <div className="settings-control">
                  <Toggle
                    checked={settings.autostart}
                    label="Launch at sign-in"
                    disabled={busy === 'settings'}
                    onChange={(autostart) =>
                      void patchSettings(
                        { autostart },
                        autostart ? 'Launch at sign-in enabled' : 'Launch at sign-in disabled'
                      )
                    }
                  />
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-copy">
                  <div className="settings-label">When the window is closed</div>
                  <div className="settings-desc">
                    Minimize keeps the tray active and telemetry running. Quit stops monitoring and restores Focus or
                    Game Mode state first.
                  </div>
                </div>
                <div className="settings-control" style={{ width: 170 }}>
                  <Select
                    value={settings.trayBehavior}
                    label="Window close behavior"
                    options={[
                      { value: 'minimize', label: 'Minimize to tray' },
                      { value: 'close', label: 'Hide to tray' },
                      { value: 'quit', label: 'Quit VEX OPTI' }
                    ]}
                    onChange={(value) =>
                      void patchSettings(
                        { trayBehavior: value as AppSettings['trayBehavior'] },
                        'Close behavior updated'
                      )
                    }
                  />
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-copy">
                  <div className="settings-label">Update channel</div>
                  <div className="settings-desc">
                    Stable follows released builds. Beta follows prereleases; rollback keeps the previous packaged build
                    locally.
                  </div>
                </div>
                <div className="settings-control">
                  <Segmented
                    value={update?.channel ?? settings.updateChannel}
                    label="Update channel"
                    options={[
                      { value: 'stable', label: 'Stable' },
                      { value: 'beta', label: 'Beta' }
                    ]}
                    onChange={(channel) => void changeChannel(channel as 'stable' | 'beta')}
                  />
                </div>
              </div>
            </section>

            <section className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">
                    <FolderCog aria-hidden="true" />
                    Data &amp; logs
                  </div>
                  <div className="card-sub">Snapshots, the SQLite database and exported reports use this root.</div>
                </div>
                <button type="button" className="btn btn-sm" onClick={() => void openDataFolder()}>
                  <FolderOpen aria-hidden="true" />
                  Open
                </button>
              </div>

              <div className="settings-row">
                <div className="settings-copy">
                  <div className="settings-label">Data folder</div>
                  <div className="settings-desc">
                    Moving the folder changes where new snapshots are written. Existing files are not moved
                    automatically.
                  </div>
                </div>
                <div className="settings-control">
                  <div className="data-path" title={settings.dataFolder}>
                    <FolderOpen aria-hidden="true" />
                    <span>{shortPath(settings.dataFolder, 38)}</span>
                  </div>
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-copy">
                  <div className="settings-label">Change folder</div>
                  <div className="settings-desc">
                    Opens a native folder picker. The selected folder must already exist or be created in the dialog.
                  </div>
                </div>
                <div className="settings-control">
                  <button type="button" className="btn btn-sm" onClick={() => void chooseFolder()} disabled={busy === 'folder'}>
                    {busy === 'folder' ? <Spinner /> : <FolderCog aria-hidden="true" />}
                    Choose…
                  </button>
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-copy">
                  <div className="settings-label">Diagnostic logs</div>
                  <div className="settings-desc">
                    Structured JSON lines written under the app user data folder. Logs never include registry values or
                    license keys.
                  </div>
                </div>
                <div className="settings-control">
                  <button type="button" className="btn btn-sm" onClick={() => void openLogs()}>
                    <ScrollText aria-hidden="true" />
                    Open logs
                  </button>
                </div>
              </div>
            </section>

            <section className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">
                    <DownloadCloud aria-hidden="true" />
                    Updates
                  </div>
                  <div className="card-sub">
                    electron-updater checks the configured feed. Installed builds only; the dev build reports itself
                    current.
                  </div>
                </div>
                <Badge
                  tone={
                    update?.status === 'error'
                      ? 'danger'
                      : update?.status === 'available' || update?.status === 'ready'
                        ? 'success'
                        : update?.status === 'downloading'
                          ? 'info'
                          : 'neutral'
                  }
                >
                  {update ? UPDATE_LABEL[update.status] : '—'}
                </Badge>
              </div>

              <div className="update-status">
                <Info aria-hidden="true" style={{ width: 13, height: 13 }} />
                <span className="grow">
                  {update
                    ? update.status === 'error'
                      ? update.error ?? 'The updater reported an error.'
                      : update.status === 'available'
                        ? `Version ${update.availableVersion} is available for download.`
                        : update.status === 'downloading'
                          ? `Downloading ${update.availableVersion ?? 'update'} · ${update.progress}%`
                          : update.status === 'ready'
                            ? `Version ${update.availableVersion ?? update.currentVersion} is downloaded and ready.`
                            : update.status === 'current'
                              ? update.error ?? `Version ${update.currentVersion} is current.`
                              : 'Check for updates to contact the release feed.'
                    : 'Reading updater state…'}
                </span>
              </div>

              {update?.status === 'downloading' ? (
                <div className="meter">
                  <div className="meter-fill info" style={{ width: `${update.progress}%` }} />
                </div>
              ) : null}

              <div className="update-actions mt-12">
                <button type="button" className="btn btn-sm" onClick={() => void checkUpdates()} disabled={busy !== null}>
                  {busy === 'check' ? <Spinner /> : <RefreshCw aria-hidden="true" />}
                  Check
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void download()}
                  disabled={update?.status !== 'available' || busy !== null}
                >
                  {busy === 'download' ? <Spinner /> : <ArrowDownToLine aria-hidden="true" />}
                  Download
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => void install()}
                  disabled={update?.status !== 'ready' || busy !== null}
                >
                  {busy === 'install' ? <Spinner /> : <DownloadCloud aria-hidden="true" />}
                  Install &amp; restart
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void rollback()}
                  disabled={!update?.canRollback || busy !== null}
                  title={update?.canRollback ? 'Launch the cached previous build' : 'No cached previous build'}
                >
                  {busy === 'rollback' ? <Spinner /> : <History aria-hidden="true" />}
                  Rollback
                </button>
              </div>

              <div className="notice mt-12">
                <ShieldCheck aria-hidden="true" />
                <div>
                  The installer verifies the publisher signature and a SHA-256 hash from the release manifest. Automatic
                  update checks run 30 seconds after launch in packaged builds. The development build never contacts the
                  feed.
                </div>
              </div>
            </section>

            <section className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">
                    <ScrollText aria-hidden="true" />
                    Logging &amp; privacy
                  </div>
                  <div className="card-sub">Local diagnostics only. VEX OPTI has no analytics endpoint configured.</div>
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-copy">
                  <div className="settings-label">Log level</div>
                  <div className="settings-desc">
                    Debug writes verbose PowerShell timing. Error keeps only failures. Changes apply to the running
                    logger immediately.
                  </div>
                </div>
                <div className="settings-control" style={{ width: 140 }}>
                  <Select
                    value={settings.logLevel}
                    label="Log level"
                    options={[
                      { value: 'error', label: 'Error' },
                      { value: 'warn', label: 'Warn' },
                      { value: 'info', label: 'Info' },
                      { value: 'debug', label: 'Debug' }
                    ]}
                    onChange={(value) =>
                      void patchSettings({ logLevel: value as AppSettings['logLevel'] }, 'Log level updated')
                    }
                  />
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-copy">
                  <div className="settings-label">Anonymous diagnostics preference</div>
                  <div className="settings-desc">
                    Stored for future opt-in diagnostics. This build does not transmit usage data anywhere, so enabling it
                    has no network effect.
                  </div>
                </div>
                <div className="settings-control">
                  <Toggle
                    checked={settings.telemetryOptIn}
                    label="Anonymous diagnostics preference"
                    disabled={busy === 'settings'}
                    onChange={(telemetryOptIn) =>
                      void patchSettings(
                        { telemetryOptIn },
                        telemetryOptIn ? 'Diagnostics preference enabled' : 'Diagnostics preference disabled'
                      )
                    }
                  />
                </div>
              </div>

              <div className="notice">
                <Info aria-hidden="true" />
                <div>
                  Snapshots contain registry exports and service inventories. Treat the data folder as sensitive and do
                  not sync it to a shared drive.
                </div>
              </div>
            </section>
          </div>

          <div className="stack">
            <section className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">
                    <Info aria-hidden="true" />
                    About
                  </div>
                  <div className="card-sub">Runtime and build identity.</div>
                </div>
              </div>
              {info ? (
                <div className="version-card">
                  <div className="version-line">
                    <span>VEX OPTI</span>
                    <strong>{info.version}</strong>
                  </div>
                  <div className="version-line">
                    <span>Electron</span>
                    <strong>{info.electron}</strong>
                  </div>
                  <div className="version-line">
                    <span>Platform</span>
                    <strong>{info.platform}</strong>
                  </div>
                  <div className="version-line">
                    <span>Current version</span>
                    <strong>{update?.currentVersion ?? info.version}</strong>
                  </div>
                  <div className="version-line">
                    <span>Last check</span>
                    <strong>{update?.status === 'idle' ? 'not checked' : formatDate(new Date().toISOString())}</strong>
                  </div>
                </div>
              ) : (
                <div className="skeleton" style={{ height: 120 }} />
              )}
              <div className="data-path mt-12" title={info?.userData}>
                <FolderOpen aria-hidden="true" />
                <span>{info ? shortPath(info.userData, 34) : 'Reading…'}</span>
              </div>
              <div className="update-actions mt-12">
                <button type="button" className="btn btn-sm" onClick={() => void openDataFolder()}>
                  <FolderOpen aria-hidden="true" />
                  Data
                </button>
                <button type="button" className="btn btn-sm" onClick={() => void openLogs()}>
                  <ScrollText aria-hidden="true" />
                  Logs
                </button>
              </div>
            </section>

            <section className="card">
              <div className="card-title">
                <RotateCcw aria-hidden="true" />
                Safety defaults
              </div>
              <div className="stack-sm mt-12">
                <div className="setting-row" style={{ padding: '8px 0' }}>
                  <div className="setting-copy">
                    <div className="setting-name">Extreme snapshot</div>
                    <div className="setting-desc">Mandatory before unlocking Extreme Mode.</div>
                  </div>
                  <Badge tone="success">On</Badge>
                </div>
                <div className="setting-row" style={{ padding: '8px 0' }}>
                  <div className="setting-copy">
                    <div className="setting-name">Undo records</div>
                    <div className="setting-desc">Written for every reversible optimization.</div>
                  </div>
                  <Badge tone="success">On</Badge>
                </div>
                <div className="setting-row" style={{ padding: '8px 0' }}>
                  <div className="setting-copy">
                    <div className="setting-name">Typed confirmations</div>
                    <div className="setting-desc">EXTREME, RESTORE, DEBLOAT, REVERT and DEACTIVATE cannot be bypassed.</div>
                  </div>
                  <Badge tone="success">On</Badge>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-block mt-12"
                onClick={() => useAppStore.getState().setPage('backup')}
              >
                <FolderCog aria-hidden="true" />
                Manage snapshots
              </button>
            </section>

            <section className="card">
              <div className="card-title">
                <ShieldCheck aria-hidden="true" />
                Security posture
              </div>
              <div className="stack-sm mt-12">
                <div className="value-text" style={{ textAlign: 'left', lineHeight: 1.55 }}>
                  Renderer runs with context isolation enabled, Node integration disabled and a sandboxed preload. Every
                  IPC invoke is validated against a typed channel and a trusted sender check before a service runs.
                  PowerShell uses an allowlisted command runner with stdin-safe quoting.
                </div>
                <div className="chip-row">
                  <span className="chip">contextIsolation</span>
                  <span className="chip">sandbox</span>
                  <span className="chip">no nodeIntegration</span>
                  <span className="chip">sender check</span>
                </div>
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  )
}
