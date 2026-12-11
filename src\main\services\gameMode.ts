import type { GameModeState } from '../../shared/types'
import { getDb } from '../db'
import { logger } from '../logger'
import { isElevated, psQuote, runJson, runPowerShell } from '../powershell/runner'

interface GameModeRuntime {
  startedAt: string
  revertsAt: string
  gameId: string | null
  gameName: string | null
  executable: string | null
  previousPlan: string | null
  notifications: { existed: boolean; previous: number | null; applied: boolean }
  gameDvr: { existed: boolean; previous: number | null; applied: boolean }
  appliedTweaks: string[]
  seenRunning: boolean
  seenAt: string | null
}

export class GameModeService {
  private runtime: GameModeRuntime | null = null
  private watchTimer: NodeJS.Timeout | null = null
  private autoRevertTimer: NodeJS.Timeout | null = null
  private missingChecks = 0
  onChange: (() => void) | null = null

  getState(): GameModeState {
    if (!this.runtime) {
      return {
        active: false,
        startedAt: null,
        gameId: null,
        gameName: null,
        watchingExecutable: null,
        seenRunning: false,
        revertsAt: null,
        appliedTweaks: []
      }
    }
    return {
      active: true,
      startedAt: this.runtime.startedAt,
      gameId: this.runtime.gameId,
      gameName: this.runtime.gameName,
      watchingExecutable: this.runtime.executable,
      seenRunning: this.runtime.seenRunning,
      revertsAt: this.runtime.revertsAt,
      appliedTweaks: [...this.runtime.appliedTweaks]
    }
  }

  async start(input: { gameId: string | null; gameName: string; executable: string | null }): Promise<GameModeState> {
    if (this.runtime) throw new Error('Game Mode is already active.')
    const gameName =
      typeof input?.gameName === 'string' && input.gameName.trim()
        ? input.gameName.trim().slice(0, 120)
        : 'Game session'
    const gameId = typeof input?.gameId === 'string' ? input.gameId.slice(0, 200) : null
    const executable = typeof input?.executable === 'string' && input.executable.trim() ? input.executable.trim() : null
    if (executable && executable.length > 1000) throw new Error('Invalid game executable path.')

    const startedAt = new Date()
    const runtime: GameModeRuntime = {
      startedAt: startedAt.toISOString(),
      revertsAt: new Date(startedAt.getTime() + 4 * 60 * 60_000).toISOString(),
      gameId,
      gameName,
      executable,
      previousPlan: null,
      notifications: { existed: false, previous: null, applied: false },
      gameDvr: { existed: false, previous: null, applied: false },
      appliedTweaks: [],
      seenRunning: false,
      seenAt: null
    }

    try {
      runtime.previousPlan = await this.applyHighPerformancePlan(runtime)
    } catch (error) {
      logger.warn('gamemode.power-plan-failed', error)
    }

    try {
      const notification = await this.setNotificationsOff()
      runtime.notifications = { ...notification, applied: true }
      runtime.appliedTweaks.push('Notifications suppressed')
    } catch (error) {
      logger.warn('gamemode.notifications-failed', error)
    }

    try {
      const dvr = await this.setGameDvrOff()
      runtime.gameDvr = { ...dvr, applied: true }
      runtime.appliedTweaks.push('Xbox Game DVR disabled')
    } catch (error) {
      logger.warn('gamemode.gamedvr-failed', error)
    }

    if (executable) {
      runtime.appliedTweaks.push('Game process watcher armed')
    }

    this.runtime = runtime
    getDb().setJsonSetting('gameModeRuntime', runtime)
    getDb().addLog(
      'gameMode.start',
      `Game Mode started for ${gameName}. ${runtime.appliedTweaks.join('; ')}`,
      null,
      'Safe'
    )
    this.autoRevertTimer = setTimeout(() => void this.stop('Four hour safety limit'), 4 * 60 * 60_000)
    this.autoRevertTimer.unref?.()
    if (executable) this.startWatcher(executable)
    logger.info('gamemode.started', { gameName, executable })
    this.onChange?.()
    return this.getState()
  }

  async stop(reason = 'Stopped by user'): Promise<GameModeState> {
    if (!this.runtime) return this.getState()
    this.clearWatcher()
    const runtime = this.runtime
    const failures: string[] = []

    if (runtime.notifications.applied) {
      try {
        await this.restoreNotifications(runtime.notifications)
      } catch (error) {
        failures.push(`Notifications: ${message(error)}`)
      }
    }
    if (runtime.gameDvr.applied) {
      try {
        await this.restoreGameDvr(runtime.gameDvr)
      } catch (error) {
        failures.push(`Game DVR: ${message(error)}`)
      }
    }
    if (runtime.previousPlan) {
      try {
        await runPowerShell(`powercfg.exe /setactive ${psQuote(runtime.previousPlan)}`, { timeoutMs: 20_000 })
      } catch (error) {
        failures.push(`Power plan: ${message(error)}`)
      }
    }

    this.runtime = null
    getDb().db.prepare("DELETE FROM settings WHERE key = 'gameModeRuntime'").run()
    getDb().addLog(
      'gameMode.stop',
      `Game Mode ended for ${runtime.gameName ?? 'game session'} (${reason}).${
        failures.length ? ` Restore issues: ${failures.join('; ')}` : ''
      }`,
      null,
      null
    )
    logger.info('gamemode.stopped', { reason, failures })
    this.onChange?.()
    return this.getState()
  }

  async recoverIfNeeded(): Promise<void> {
    const stale = getDb().getJsonSetting<GameModeRuntime | null>('gameModeRuntime', null)
    if (!stale) return
    this.runtime = stale
    logger.warn('gamemode.stale-session-recovered')
    await this.stop('Recovered after an interrupted session')
  }

  async shutdown(): Promise<void> {
    if (this.runtime) await this.stop('Application exit')
  }

  private startWatcher(executable: string): void {
    const base = executable.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') ?? ''
    if (!base || !/^[A-Za-z0-9_.\- ]{1,160}$/.test(base)) return
    this.watchTimer = setInterval(() => void this.checkProcess(base), 3000)
    this.watchTimer.unref?.()
  }

  private async checkProcess(baseName: string): Promise<void> {
    if (!this.runtime) return
    try {
      const running = await runJson<boolean>(
        `try {
  $p = Get-Process -Name ${psQuote(baseName)} -ErrorAction SilentlyContinue | Select-Object -First 1
  $p -ne $null
} catch { $false } | ConvertTo-Json -Compress`,
        { timeoutMs: 15_000 }
      )
      if (running === true) {
        if (!this.runtime.seenRunning) {
          this.runtime.seenRunning = true
          this.runtime.seenAt = new Date().toISOString()
          getDb().setJsonSetting('gameModeRuntime', this.runtime)
          getDb().addLog('gameMode.process', `Detected ${baseName} running; watching for exit.`, null, null)
          this.onChange?.()
        }
        this.missingChecks = 0
        if (Date.now() >= Date.parse(this.runtime.revertsAt)) await this.stop('Session time limit')
        return
      }
      if (this.runtime.seenRunning) {
        this.missingChecks++
        if (this.missingChecks >= 2) {
          await this.stop('Game process exited')
        }
      }
    } catch (error) {
      logger.debug('gamemode.watch-poll-failed', error)
    }
  }

  private async applyHighPerformancePlan(runtime: GameModeRuntime): Promise<string | null> {
    const stdout = await runPowerShell(`(& powercfg.exe /list | Out-String)`, { timeoutMs: 20_000 })
    const plans: { guid: string; name: string; active: boolean }[] = []
    for (const line of stdout.split(/\r?\n/)) {
      const match = line.match(/GUID:\s*([0-9a-fA-F-]{36})\s*(?:\(([^)]*)\))?\s*(\*)?\s*$/i)
      if (!match) continue
      plans.push({ guid: match[1], name: match[2] || '', active: Boolean(match[3]) })
    }
    const active = plans.find((plan) => plan.active)
    const target =
      plans.find((plan) => /ultimate performance/i.test(plan.name)) ??
      plans.find((plan) => /high performance/i.test(plan.name))
    if (!target) return active?.guid ?? null
    await runPowerShell(`powercfg.exe /setactive ${psQuote(target.guid)}`, { timeoutMs: 20_000 })
    runtime.appliedTweaks.push(`${target.name} power plan`)
    return active?.guid ?? null
  }

  private async setNotificationsOff(): Promise<{ existed: boolean; previous: number | null }> {
    return await runJson<{ existed: boolean; previous: number | null }>(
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
  }

  private async restoreNotifications(state: {
    existed: boolean
    previous: number | null
  }): Promise<void> {
    if (state.existed) {
      const value = typeof state.previous === 'number' && [0, 1].includes(state.previous) ? state.previous : 1
      await runPowerShell(
        `New-ItemProperty -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications' -Name 'ToastEnabled' -Value ${value} -PropertyType DWord -Force | Out-Null`,
        { timeoutMs: 20_000 }
      )
    } else {
      await runPowerShell(
        `Remove-ItemProperty -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications' -Name 'ToastEnabled' -Force -ErrorAction SilentlyContinue`,
        { timeoutMs: 20_000 }
      )
    }
  }

  private async setGameDvrOff(): Promise<{ existed: boolean; previous: number | null }> {
    return await runJson<{ existed: boolean; previous: number | null }>(
      `$path = 'HKCU:\\System\\GameConfigStore'
$existed = $false
$previous = $null
try {
  $previous = [int](Get-ItemProperty -LiteralPath $path -Name 'GameDVR_Enabled' -ErrorAction Stop).GameDVR_Enabled
  $existed = $true
} catch {}
if (-not (Test-Path -LiteralPath $path)) { New-Item -Path $path -Force | Out-Null }
New-ItemProperty -LiteralPath $path -Name 'GameDVR_Enabled' -Value 0 -PropertyType DWord -Force | Out-Null
[pscustomobject]@{ existed = $existed; previous = $previous } | ConvertTo-Json -Compress`,
      { timeoutMs: 20_000 }
    )
  }

  private async restoreGameDvr(state: { existed: boolean; previous: number | null }): Promise<void> {
    if (state.existed) {
      const value = typeof state.previous === 'number' && [0, 1].includes(state.previous) ? state.previous : 1
      await runPowerShell(
        `New-ItemProperty -LiteralPath 'HKCU:\\System\\GameConfigStore' -Name 'GameDVR_Enabled' -Value ${value} -PropertyType DWord -Force | Out-Null`,
        { timeoutMs: 20_000 }
      )
    } else {
      await runPowerShell(
        `Remove-ItemProperty -LiteralPath 'HKCU:\\System\\GameConfigStore' -Name 'GameDVR_Enabled' -Force -ErrorAction SilentlyContinue`,
        { timeoutMs: 20_000 }
      )
    }
  }

  private clearWatcher(): void {
    if (this.watchTimer) clearInterval(this.watchTimer)
    if (this.autoRevertTimer) clearTimeout(this.autoRevertTimer)
    this.watchTimer = null
    this.autoRevertTimer = null
    this.missingChecks = 0
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export const gameMode = new GameModeService()
