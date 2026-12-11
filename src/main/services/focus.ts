import type {
  FocusCandidate,
  FocusOptions,
  FocusState
} from '../../shared/types'
import { getDb } from '../db'
import { logger } from '../logger'
import { isElevated, psQuote, runJson, runPowerShell } from '../powershell/runner'

interface FocusApp {
  processName: string
  label: string
  safeToKill: boolean
}

const FOCUS_APPS: FocusApp[] = [
  { processName: 'discord', label: 'Discord', safeToKill: true },
  { processName: 'spotify', label: 'Spotify', safeToKill: true },
  { processName: 'steam', label: 'Steam', safeToKill: true },
  { processName: 'steamwebhelper', label: 'Steam web helper', safeToKill: true },
  { processName: 'epicgameslauncher', label: 'Epic Games Launcher', safeToKill: true },
  { processName: 'battle.net', label: 'Battle.net', safeToKill: true },
  { processName: 'onedrive', label: 'OneDrive', safeToKill: true },
  { processName: 'dropbox', label: 'Dropbox', safeToKill: true },
  { processName: 'telegram', label: 'Telegram', safeToKill: true },
  { processName: 'obs64', label: 'OBS Studio', safeToKill: true },
  { processName: 'chrome', label: 'Google Chrome', safeToKill: false },
  { processName: 'msedge', label: 'Microsoft Edge', safeToKill: false },
  { processName: 'slack', label: 'Slack', safeToKill: false },
  { processName: 'teams', label: 'Microsoft Teams', safeToKill: false }
]

const FOCUS_APP_MAP = new Map(FOCUS_APPS.map((app) => [app.processName, app]))

interface UpdateServiceState {
  Name: string
  StartType: string
  Status: string
}

interface FocusRuntime {
  startedAt: string
  endsAt: string
  options: FocusOptions
  killed: string[]
  warnings: string[]
  notifications: { existed: boolean; previous: number | null; applied: boolean }
  updates: { applied: boolean; services: UpdateServiceState[] }
}

export class FocusService {
  private runtime: FocusRuntime | null = null
  private endTimer: NodeJS.Timeout | null = null
  onChange: (() => void) | null = null

  async getCandidates(): Promise<FocusCandidate[]> {
    const names = FOCUS_APPS.map((app) => psQuote(app.processName)).join(', ')
    const script = `
$names = @(${names})
$rows = @()
try {
  $rows = Get-Process -ErrorAction SilentlyContinue |
    Where-Object { $names -contains $_.ProcessName.ToLowerInvariant() } |
    Sort-Object ProcessName, Id |
    Select-Object Id, ProcessName
} catch {}
$rows | ConvertTo-Json -Compress -Depth 3
`
    try {
      const raw = await runJson<{ Id: number; ProcessName: string }[] | { Id: number; ProcessName: string } | null>(
        script,
        { timeoutMs: 30_000 }
      )
      const rows = Array.isArray(raw) ? raw : raw ? [raw] : []
      const seen = new Set<string>()
      const candidates: FocusCandidate[] = []
      for (const row of rows) {
        const processName = String(row.ProcessName).toLowerCase()
        if (seen.has(processName)) continue
        const app = FOCUS_APP_MAP.get(processName)
        if (!app) continue
        seen.add(processName)
        candidates.push({ pid: row.Id, name: processName, label: app.label, safeToKill: app.safeToKill })
      }
      return candidates
    } catch (error) {
      logger.warn('focus.candidates-failed', error)
      return []
    }
  }

  getState(): FocusState {
    if (!this.runtime) {
      return { active: false, startedAt: null, endsAt: null, options: null, killed: [], warnings: [] }
    }
    return {
      active: true,
      startedAt: this.runtime.startedAt,
      endsAt: this.runtime.endsAt,
      options: this.runtime.options,
      killed: [...this.runtime.killed],
      warnings: [...this.runtime.warnings]
    }
  }

  async start(options: FocusOptions): Promise<FocusState> {
    if (this.runtime) throw new Error('Focus Mode is already active.')
    const minutes = Math.round(Number(options?.minutes))
    if (!Number.isFinite(minutes) || minutes < 5 || minutes > 480) {
      throw new Error('Focus duration must be between 5 and 480 minutes.')
    }
    const killProcessNames = Array.isArray(options.killProcessNames)
      ? [...new Set(options.killProcessNames.filter((name): name is string => typeof name === 'string'))]
      : []
    for (const name of killProcessNames) {
      if (!FOCUS_APP_MAP.has(name)) throw new Error('Unknown background app in Focus Mode.')
    }
    const suppressNotifications = Boolean(options.suppressNotifications)
    const pauseUpdates = Boolean(options.pauseUpdates)
    const startedAt = new Date()
    const endsAt = new Date(startedAt.getTime() + minutes * 60_000)
    const runtime: FocusRuntime = {
      startedAt: startedAt.toISOString(),
      endsAt: endsAt.toISOString(),
      options: {
        minutes,
        killProcessNames,
        suppressNotifications,
        pauseUpdates
      },
      killed: [],
      warnings: [],
      notifications: { existed: false, previous: null, applied: false },
      updates: { applied: false, services: [] }
    }

    if (suppressNotifications) {
      try {
        const notification = await runJson<{ existed: boolean; previous: number | null }>(
          `$path = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications'
$existed = $false
$previous = $null
try {
  $previous = [int](Get-ItemProperty -LiteralPath $path -Name 'ToastEnabled' -ErrorAction Stop).ToastEnabled
  $existed = $true
} catch {}
if (-not (Test-Path -LiteralPath $path)) { New-Item -Path $path -Force | Out-Null }
New-ItemProperty -LiteralPath $path -Name 'ToastEnabled' -Value 0 -PropertyType DWord -Force | Out-Null
[pscustomobject]@{ existed = $existed; previous = $previous } | ConvertTo-Json -Compress`,
          { timeoutMs: 20_000 }
        )
        runtime.notifications = {
          existed: Boolean(notification.existed),
          previous: typeof notification.previous === 'number' ? notification.previous : null,
          applied: true
        }
      } catch (error) {
        runtime.warnings.push(`Notifications could not be suppressed: ${message(error)}`)
      }
    }

    if (pauseUpdates) {
      try {
        if (!(await isElevated())) {
          runtime.warnings.push('Windows Update pause needs administrator rights; it was skipped.')
        } else {
          const states = await runJson<UpdateServiceState[] | UpdateServiceState | null>(
            `$services = @('wuauserv', 'UsoSvc')
$rows = @(Get-Service -Name $services -ErrorAction SilentlyContinue | Select-Object Name, Status, StartType)
foreach ($svc in $rows) {
  try {
    Stop-Service -Name $svc.Name -Force -ErrorAction SilentlyContinue
    Set-Service -Name $svc.Name -StartupType Disabled -ErrorAction Stop
  } catch {}
}
$rows | ConvertTo-Json -Compress -Depth 3`,
            { timeoutMs: 60_000 }
          )
          const normalized = Array.isArray(states) ? states : states ? [states] : []
          runtime.updates = { applied: true, services: normalized }
        }
      } catch (error) {
        runtime.warnings.push(`Windows Update could not be paused: ${message(error)}`)
      }
    }

    if (killProcessNames.length > 0) {
      try {
        const names = killProcessNames.map((name) => psQuote(name)).join(', ')
        const processIds = await runJson<{ Id: number; ProcessName: string }[] | { Id: number; ProcessName: string } | null>(
          `$names = @(${names})
$rows = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $names -contains $_.ProcessName.ToLowerInvariant() } | Select-Object Id, ProcessName)
$rows | ConvertTo-Json -Compress -Depth 3`,
          { timeoutMs: 30_000 }
        )
        const rows = Array.isArray(processIds) ? processIds : processIds ? [processIds] : []
        const ids = rows
          .filter((row) => Number.isInteger(row.Id) && row.Id > 0 && FOCUS_APP_MAP.has(String(row.ProcessName).toLowerCase()))
          .map((row) => row.Id)
        if (ids.length > 0) {
          await runPowerShell(
            `$ids = @(${ids.join(', ')})
foreach ($id in $ids) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }`,
            { timeoutMs: 30_000 }
          )
          runtime.killed = killProcessNames
            .filter((name) => rows.some((row) => String(row.ProcessName).toLowerCase() === name))
            .map((name) => FOCUS_APP_MAP.get(name)?.label ?? name)
        }
      } catch (error) {
        runtime.warnings.push(`Background apps could not be closed: ${message(error)}`)
      }
    }

    this.runtime = runtime
    getDb().setJsonSetting('focusRuntime', runtime)
    getDb().addLog(
      'focus.start',
      `Focus Mode started for ${minutes} minutes${runtime.killed.length ? `; closed ${runtime.killed.join(', ')}` : ''}.`,
      null,
      'Safe'
    )
    const ms = Math.max(1000, endsAt.getTime() - Date.now())
    this.endTimer = setTimeout(() => void this.stop('Timer complete'), Math.min(ms, 2_147_000_000))
    this.endTimer.unref?.()
    logger.info('focus.started', { minutes, killed: runtime.killed.length })
    this.onChange?.()
    return this.getState()
  }

  async stop(reason = 'Stopped by user'): Promise<FocusState> {
    if (!this.runtime) return this.getState()
    if (this.endTimer) clearTimeout(this.endTimer)
    this.endTimer = null
    const runtime = this.runtime

    if (runtime.notifications.applied) {
      try {
        const valueValid =
          typeof runtime.notifications.previous === 'number' && [0, 1].includes(runtime.notifications.previous)
        const script = runtime.notifications.existed
          ? `New-ItemProperty -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications' -Name 'ToastEnabled' -Value ${
              valueValid ? runtime.notifications.previous : 1
            } -PropertyType DWord -Force | Out-Null`
          : `Remove-ItemProperty -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications' -Name 'ToastEnabled' -Force -ErrorAction SilentlyContinue`
        await runPowerShell(script, { timeoutMs: 20_000 })
      } catch (error) {
        logger.warn('focus.restore-notifications-failed', error)
      }
    }

    if (runtime.updates.applied && runtime.updates.services.length > 0) {
      const commands = runtime.updates.services
        .filter(
          (service) =>
            /^[A-Za-z0-9_.\- ]{1,120}$/.test(service.Name) &&
            ['Automatic', 'Manual', 'Disabled'].includes(service.StartType)
        )
        .map(
          (service) => `try {
  Set-Service -Name ${psQuote(service.Name)} -StartupType ${service.StartType} -ErrorAction Stop
  if (${service.Status === 'Running' ? '$true' : '$false'}) { Start-Service -Name ${psQuote(service.Name)} -ErrorAction SilentlyContinue }
} catch {}`
        )
        .join('\n')
      if (commands) {
        try {
          await runPowerShell(commands, { timeoutMs: 60_000 })
        } catch (error) {
          logger.warn('focus.restore-updates-failed', error)
        }
      }
    }

    this.runtime = null
    this.clearRuntime()
    getDb().addLog(
      'focus.stop',
      `Focus Mode ended (${reason}). ${runtime.killed.length} background app(s) were closed.`,
      null,
      null
    )
    logger.info('focus.stopped', { reason })
    this.onChange?.()
    return this.getState()
  }

  async recoverIfNeeded(): Promise<void> {
    const stale = getDb().getJsonSetting<FocusRuntime | null>('focusRuntime', null)
    if (!stale) return
    this.runtime = stale
    logger.warn('focus.stale-session-recovered')
    await this.stop('Recovered after an interrupted session')
  }

  async shutdown(): Promise<void> {
    if (this.runtime) await this.stop('Application exit')
  }

  private clearRuntime(): void {
    getDb().db.prepare("DELETE FROM settings WHERE key = 'focusRuntime'").run()
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export const focus = new FocusService()
