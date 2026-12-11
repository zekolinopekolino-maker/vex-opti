import { app } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
  AdditionalOverview,
  BufferbloatResult,
  DnsAdapter,
  MsiStatus,
  NetworkGlobals,
  PowerPlan,
  ScheduledTaskInfo,
  TimerResolutionStatus,
  TrimStatus
} from '../../shared/types'
import { getDb } from '../db'
import { logger } from '../logger'
import { psQuote, runJson, runPowerShell } from '../powershell/runner'

const TIMER_QUERY_SCRIPT = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class VexTimerQuery {
  [DllImport("ntdll.dll")]
  public static extern int NtQueryTimerResolution(out uint minimum, out uint maximum, out uint current);
}
'@
$min = 0; $max = 0; $cur = 0
$status = [VexTimerQuery]::NtQueryTimerResolution([ref]$min, [ref]$max, [ref]$cur)
if ($status -ne 0) { throw 'NtQueryTimerResolution failed.' }
[pscustomobject]@{
  minMs = [math]::Round($min / 10000, 4)
  maxMs = [math]::Round($max / 10000, 4)
  currentMs = [math]::Round($cur / 10000, 4)
} | ConvertTo-Json -Compress
`

const PING_SCRIPT = `
$times = @()
for ($i = 0; $i -lt 5; $i++) {
  try {
    $reply = Test-Connection -ComputerName '1.1.1.1' -Count 1 -ErrorAction Stop
    $times += [double]$reply.ResponseTime
  } catch {}
  Start-Sleep -Milliseconds 120
}
if ($times.Count -eq 0) { throw 'No ping reply was received.' }
[pscustomobject]@{ avgMs = [math]::Round((($times | Measure-Object -Average).Average), 1) } | ConvertTo-Json -Compress
`

type NetworkFeature = 'rss' | 'autotuning' | 'ecn' | 'timestamps'

interface AdditionalUndo {
  version: 1
  domain: 'additional'
  action: 'network' | 'dns' | 'power' | 'task' | 'msi'
  feature?: NetworkFeature
  previousEnabled?: boolean
  adapterIndex?: number
  previousServers?: string[]
  previousPlan?: string
  taskPath?: string
  taskName?: string
  previousTaskEnabled?: boolean
  msiDeviceId?: string
  previousMsi?: boolean
}

export class AdditionalService {
  private cache: { at: number; value: AdditionalOverview } | null = null
  private timerChild: ChildProcess | null = null
  private timerRequestedMs: number | null = null
  private timerScriptPath = ''

  async overview(force = false): Promise<AdditionalOverview> {
    if (!force && this.cache && Date.now() - this.cache.at < 12_000) return this.cache.value
    const errors: string[] = []
    const [powerPlans, network, dns, trim, tasks, timer, msi] = await Promise.all([
      this.readPowerPlans(errors),
      this.readNetwork(errors),
      this.readDns(errors),
      this.readTrim(errors),
      this.readTasks(errors),
      this.readTimer(errors),
      this.readMsi(errors)
    ])
    const bufferbloat = getDb().getJsonSetting<BufferbloatResult | null>('bufferbloatResult', null)
    const value: AdditionalOverview = {
      powerPlans,
      network,
      dns,
      trim,
      tasks,
      timer,
      msi,
      bufferbloat,
      errors
    }
    this.cache = { at: Date.now(), value }
    return value
  }

  async setPowerPlan(guid: string): Promise<PowerPlan[]> {
    if (!/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(guid)) {
      throw new Error('Invalid power plan identifier.')
    }
    const plans = await this.readPowerPlans([])
    if (!plans.some((plan) => plan.guid === guid)) throw new Error('That power plan is not installed.')
    const previous = plans.find((plan) => plan.active)
    await runPowerShell(
      `powercfg.exe /setactive ${psQuote(guid)}
if ($LASTEXITCODE -ne 0) { throw 'The power plan could not be activated.' }`,
      { timeoutMs: 20_000 }
    )
    const name = plans.find((plan) => plan.guid === guid)?.name ?? guid
    const undo: AdditionalUndo | null = previous
      ? {
          version: 1,
          domain: 'additional',
          action: 'power',
          previousPlan: previous.guid
        }
      : null
    getDb().addLog('additional.power-plan', `Activated power plan “${name}”.`, undo, 'Safe')
    this.cache = null
    return await this.readPowerPlans([])
  }

  async setNetworkFeature(feature: NetworkFeature, enabled: boolean): Promise<NetworkGlobals> {
    if (!['rss', 'autotuning', 'ecn', 'timestamps'].includes(feature)) {
      throw new Error('Unknown network setting.')
    }
    const current = await this.readNetwork([])
    if (!current) throw new Error('Network configuration is unavailable on this machine.')
    const previousEnabled = featureValue(current, feature)
    const command =
      feature === 'rss'
        ? `netsh int tcp set global rss=${enabled ? 'enabled' : 'disabled'}`
        : feature === 'autotuning'
          ? `netsh int tcp set global autotuninglevel=${enabled ? 'normal' : 'disabled'}`
          : feature === 'ecn'
            ? `netsh int tcp set global ecncapability=${enabled ? 'enabled' : 'disabled'}`
            : `netsh int tcp set global timestamps=${enabled ? 'enabled' : 'disabled'}`
    await runPowerShell(
      `${command} | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'netsh rejected the network setting.' }`,
      { timeoutMs: 30_000 }
    )
    const undo: AdditionalUndo | null =
      previousEnabled === null
        ? null
        : {
            version: 1,
            domain: 'additional',
            action: 'network',
            feature,
            previousEnabled
          }
    getDb().addLog(
      'additional.network',
      `${featureLabel(feature)} set to ${enabled ? 'enabled' : 'disabled'}.`,
      undo,
      'Moderate'
    )
    this.cache = null
    const next = await this.readNetwork([])
    if (!next) throw new Error('The network setting changed, but the new state could not be read back.')
    return next
  }

  async setDns(adapterIndexInput: number, mode: 'automatic' | 'cloudflare' | 'google'): Promise<DnsAdapter[]> {
    const adapterIndex = Math.round(Number(adapterIndexInput))
    if (!Number.isInteger(adapterIndex) || adapterIndex < 1 || adapterIndex > 10000) {
      throw new Error('Invalid network adapter.')
    }
    if (!['automatic', 'cloudflare', 'google'].includes(mode)) throw new Error('Unknown DNS mode.')
    const adapters = await this.readDns([])
    const adapter = adapters.find((entry) => entry.id === String(adapterIndex))
    if (!adapter) throw new Error('That network adapter is not available.')
    const previousServers = adapter.servers.filter(isIpAddress)
    const script =
      mode === 'automatic'
        ? `Set-DnsClientServerAddress -InterfaceIndex ${adapterIndex} -ResetServerAddresses -ErrorAction Stop`
        : `Set-DnsClientServerAddress -InterfaceIndex ${adapterIndex} -ServerAddresses @(${
            mode === 'cloudflare' ? "'1.1.1.1','1.0.0.1'" : "'8.8.8.8','8.8.4.4'"
          }) -ErrorAction Stop`
    await runPowerShell(script, { timeoutMs: 30_000 })
    const undo: AdditionalUndo = {
      version: 1,
      domain: 'additional',
      action: 'dns',
      adapterIndex,
      previousServers
    }
    getDb().addLog(
      'additional.dns',
      `DNS for ${adapter.name} set to ${mode === 'automatic' ? 'automatic' : mode}.`,
      undo,
      'Moderate'
    )
    this.cache = null
    return await this.readDns([])
  }

  async setTask(taskPath: string, taskName: string, enabled: boolean): Promise<ScheduledTaskInfo[]> {
    if (typeof taskPath !== 'string' || typeof taskName !== 'string' || !taskName.trim()) {
      throw new Error('Invalid scheduled task.')
    }
    const tasks = await this.readTasks([])
    const task = tasks.find((entry) => entry.path === taskPath && entry.name === taskName)
    if (!task) throw new Error('That scheduled task is not present.')
    const previousEnabled = task.state.toLowerCase() !== 'disabled'
    const verb = enabled ? 'Enable-ScheduledTask' : 'Disable-ScheduledTask'
    await runPowerShell(
      `${verb} -TaskPath ${psQuote(taskPath)} -TaskName ${psQuote(taskName)} -ErrorAction Stop | Out-Null`,
      { timeoutMs: 30_000 }
    )
    const undo: AdditionalUndo = {
      version: 1,
      domain: 'additional',
      action: 'task',
      taskPath,
      taskName,
      previousTaskEnabled: previousEnabled
    }
    getDb().addLog(
      'additional.task',
      `${enabled ? 'Enabled' : 'Disabled'} scheduled task “${taskName}”.`,
      undo,
      'Moderate'
    )
    this.cache = null
    return await this.readTasks([])
  }

  async verifyTrim(driveLetter: string): Promise<{ output: string; trimEnabled: boolean }> {
    const letter = String(driveLetter ?? '').replace(':', '').trim().toUpperCase()
    if (!/^[A-Z]$/.test(letter)) throw new Error('Choose a valid drive letter.')
    const raw = await runJson<{ trimEnabled: boolean; output: string }>(
      `
$statusText = (& fsutil.exe behavior query DisableDeleteNotify | Out-String)
$volume = Get-Volume -DriveLetter ${psQuote(letter)} -ErrorAction SilentlyContinue
if (-not $volume) { throw 'That volume could not be found.' }
$output = ''
try {
  $output = (& Optimize-Volume -DriveLetter ${psQuote(letter)} -ReTrim -Verbose 4>&1 | Out-String)
} catch {
  $output = $_.Exception.Message
}
$trimEnabled = $statusText -match 'DisableDeleteNotify\\s*=\\s*0'
[pscustomobject]@{ trimEnabled = $trimEnabled; output = $output.Trim() } | ConvertTo-Json -Compress
`,
      { timeoutMs: 2 * 60_000 }
    )
    getDb().addLog('additional.trim', `TRIM verification executed on ${letter}:.`, null, 'Safe')
    this.cache = null
    return raw
  }

  async startTimer(requestedMs: number): Promise<TimerResolutionStatus> {
    const value = Number(requestedMs)
    if (!Number.isFinite(value) || value < 0.5 || value > 5) {
      throw new Error('Timer resolution must be between 0.5 ms and 5 ms.')
    }
    this.stopTimerInternal()
    const timerPath = join(app.getPath('userData'), 'timer-helper.ps1')
    this.timerScriptPath = timerPath
    const resolution100ns = Math.round(value * 10_000)
    writeFileSync(
      timerPath,
      `Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class VexTimerSet {
  [DllImport("ntdll.dll")]
  public static extern int NtSetTimerResolution(uint desired, bool set, out uint actual);
}
'@
$actual = 0
$status = [VexTimerSet]::NtSetTimerResolution(${resolution100ns}, $true, [ref]$actual)
if ($status -ne 0) { throw 'NtSetTimerResolution failed.' }
Write-Output 'ready'
while ($true) { Start-Sleep -Milliseconds 500 }
`,
      'utf8'
    )
    this.timerChild = spawn(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', timerPath],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
    )
    this.timerChild.stderr?.setEncoding('utf8')
    this.timerRequestedMs = value
    this.timerChild.on('exit', () => {
      this.timerChild = null
      this.timerRequestedMs = null
    })
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('The timer helper did not start.')), 8000)
      this.timerChild?.stdout?.once('data', () => {
        clearTimeout(timeout)
        resolve()
      })
      this.timerChild?.once('error', (error) => {
        clearTimeout(timeout)
        reject(error)
      })
      this.timerChild?.once('exit', () => {
        clearTimeout(timeout)
        reject(new Error('The timer helper exited before requesting resolution.'))
      })
    }).catch((error) => {
      this.stopTimerInternal()
      throw error
    })
    getDb().addLog('additional.timer', `Requested a ${value.toFixed(2)} ms system timer resolution.`, null, 'Moderate')
    this.cache = null
    return await this.readTimer([])
  }

  async stopTimer(): Promise<TimerResolutionStatus> {
    this.stopTimerInternal()
    getDb().addLog('additional.timer-stop', 'Released the custom timer resolution request.', null, null)
    this.cache = null
    return await this.readTimer([])
  }

  stopTimerInternal(): void {
    if (this.timerChild) {
      try {
        this.timerChild.kill()
      } catch {
        // Ignore teardown failures.
      }
    }
    this.timerChild = null
    this.timerRequestedMs = null
  }

  async setMsi(deviceId: string, enabled: boolean): Promise<MsiStatus> {
    const current = await this.readMsi([])
    if (!current.available || !current.deviceId || current.deviceId !== deviceId) {
      throw new Error('The display adapter changed. Refresh the page and try again.')
    }
    if (!/^[A-Za-z0-9_&\\\\.\-{}]+$/.test(deviceId)) throw new Error('Invalid device identifier.')
    const propertyPath = `HKLM:\\SYSTEM\\CurrentControlSet\\Enum\\${deviceId}\\Device Parameters\\Interrupt Management\\MessageSignaledInterruptProperties`
    await runPowerShell(
      `$path = ${psQuote(propertyPath)}
if (-not (Test-Path -LiteralPath $path)) {
  New-Item -Path $path -Force | Out-Null
}
New-ItemProperty -LiteralPath $path -Name 'MSISupported' -Value ${enabled ? 1 : 0} -PropertyType DWord -Force | Out-Null`,
      { timeoutMs: 30_000 }
    )
    const undo: AdditionalUndo = {
      version: 1,
      domain: 'additional',
      action: 'msi',
      msiDeviceId: deviceId,
      previousMsi: current.msiEnabled ?? false
    }
    getDb().addLog(
      'additional.msi',
      `MSI-mode interrupts ${enabled ? 'enabled' : 'disabled'} for ${current.deviceName ?? 'display adapter'}.`,
      undo,
      'Extreme'
    )
    this.cache = null
    return await this.readMsi([])
  }

  async runBufferbloat(): Promise<BufferbloatResult> {
    let idle: number | null = null
    try {
      const ping = await runJson<{ avgMs: number }>(PING_SCRIPT, { timeoutMs: 30_000 })
      idle = Number(ping.avgMs)
    } catch (error) {
      logger.warn('bufferbloat.idle-ping-failed', error)
      return saveBufferbloat({
        available: false,
        reason: 'Could not reach the test endpoint. Check your internet connection.',
        idleMs: null,
        loadedMs: null,
        increaseMs: null,
        grade: null,
        downMbps: null,
        upMbps: null
      })
    }

    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 22_000)
    const download = (async () => {
      const started = Date.now()
      let bytes = 0
      try {
        const response = await fetch(
          'https://speed.cloudflare.com/__down?bytes=100000000&measId=vexopti',
          { signal: controller.signal }
        )
        if (!response.ok || !response.body) throw new Error(`Download failed (${response.status}).`)
        const reader = response.body.getReader()
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          bytes += value?.byteLength ?? 0
        }
      } catch (error) {
        if (!(error instanceof Error && error.name === 'AbortError')) logger.warn('bufferbloat.download', error)
      } finally {
        clearTimeout(timeout)
      }
      return { bytes, seconds: Math.max(0.1, (Date.now() - started) / 1000) }
    })()

    await delay(900)
    let loaded: number | null = null
    try {
      const ping = await runJson<{ avgMs: number }>(PING_SCRIPT, { timeoutMs: 45_000 })
      loaded = Number(ping.avgMs)
    } catch (error) {
      logger.warn('bufferbloat.loaded-ping-failed', error)
    }
    const transfer = await download
    if (idle === null || loaded === null) {
      return saveBufferbloat({
        available: false,
        reason: 'The loaded latency test could not complete.',
        idleMs: idle,
        loadedMs: loaded,
        increaseMs: null,
        grade: null,
        downMbps: null,
        upMbps: null
      })
    }
    const increase = Math.max(0, Math.round((loaded - idle) * 10) / 10)
    const grade = increase <= 30 ? 'A' : increase <= 60 ? 'B' : increase <= 100 ? 'C' : increase <= 200 ? 'D' : 'F'
    const downMbps = transfer.bytes > 0 ? round1((transfer.bytes * 8) / 1_000_000 / transfer.seconds) : null
    return saveBufferbloat({
      available: true,
      reason: null,
      idleMs: idle,
      loadedMs: loaded,
      increaseMs: increase,
      grade,
      downMbps,
      upMbps: null
    })
  }

  async revertLog(id: number): Promise<{ reverted: string }> {
    const log = getDb().getLog(id)
    if (!log) throw new Error('That activity entry no longer exists.')
    if (log.reverted) throw new Error('That change has already been reverted.')
    if (!log.action.startsWith('additional.') || !log.undo || typeof log.undo !== 'object') {
      throw new Error('That activity entry has no stored undo record.')
    }
    const undo = log.undo as AdditionalUndo
    if (undo.domain !== 'additional') throw new Error('That undo record is not an Additional setting.')
    await this.revertUndo(undo)
    getDb().markLogReverted(id)
    getDb().addLog('additional.revert', `Reverted: ${log.detail}`, null, null)
    this.cache = null
    return { reverted: log.detail }
  }

  async revertAll(): Promise<{ reverted: number; failed: number }> {
    const logs = getDb()
      .listLogs(500)
      .filter((log) => log.action.startsWith('additional.') && log.undoAvailable)
    let reverted = 0
    let failed = 0
    for (const log of logs) {
      try {
        const full = getDb().getLog(log.id)
        if (!full?.undo || typeof full.undo !== 'object') continue
        const undo = full.undo as AdditionalUndo
        if (undo.domain !== 'additional') continue
        await this.revertUndo(undo)
        getDb().markLogReverted(log.id)
        reverted++
      } catch (error) {
        failed++
        logger.warn('additional.revert-failed', { id: log.id, error })
      }
    }
    return { reverted, failed }
  }

  private async revertUndo(undo: AdditionalUndo): Promise<void> {
    if (undo.action === 'network' && undo.feature && typeof undo.previousEnabled === 'boolean') {
      const command =
        undo.feature === 'rss'
          ? `netsh int tcp set global rss=${undo.previousEnabled ? 'enabled' : 'disabled'}`
          : undo.feature === 'autotuning'
            ? `netsh int tcp set global autotuninglevel=${undo.previousEnabled ? 'normal' : 'disabled'}`
            : undo.feature === 'ecn'
              ? `netsh int tcp set global ecncapability=${undo.previousEnabled ? 'enabled' : 'disabled'}`
              : `netsh int tcp set global timestamps=${undo.previousEnabled ? 'enabled' : 'disabled'}`
      await runPowerShell(`${command} | Out-Null`, { timeoutMs: 30_000 })
      return
    }
    if (undo.action === 'dns' && undo.adapterIndex) {
      if (undo.previousServers && undo.previousServers.length > 0) {
        const servers = undo.previousServers.filter(isIpAddress).map((ip) => psQuote(ip)).join(', ')
        if (!servers) throw new Error('Stored DNS servers are not valid IP addresses.')
        await runPowerShell(
          `Set-DnsClientServerAddress -InterfaceIndex ${undo.adapterIndex} -ServerAddresses @(${servers}) -ErrorAction Stop`,
          { timeoutMs: 30_000 }
        )
      } else {
        await runPowerShell(
          `Set-DnsClientServerAddress -InterfaceIndex ${undo.adapterIndex} -ResetServerAddresses -ErrorAction Stop`,
          { timeoutMs: 30_000 }
        )
      }
      return
    }
    if (undo.action === 'power' && undo.previousPlan) {
      if (!/^[0-9a-fA-F-]{36}$/.test(undo.previousPlan)) throw new Error('Stored power plan is invalid.')
      await runPowerShell(`powercfg.exe /setactive ${psQuote(undo.previousPlan)}`, { timeoutMs: 20_000 })
      return
    }
    if (undo.action === 'task' && undo.taskPath && undo.taskName) {
      const verb = undo.previousTaskEnabled ? 'Enable-ScheduledTask' : 'Disable-ScheduledTask'
      await runPowerShell(
        `${verb} -TaskPath ${psQuote(undo.taskPath)} -TaskName ${psQuote(undo.taskName)} -ErrorAction Stop | Out-Null`,
        { timeoutMs: 30_000 }
      )
      return
    }
    if (undo.action === 'msi' && undo.msiDeviceId && typeof undo.previousMsi === 'boolean') {
      if (!/^[A-Za-z0-9_&\\\\.\-{}]+$/.test(undo.msiDeviceId)) throw new Error('Stored device id is invalid.')
      const path = `HKLM:\\SYSTEM\\CurrentControlSet\\Enum\\${undo.msiDeviceId}\\Device Parameters\\Interrupt Management\\MessageSignaledInterruptProperties`
      await runPowerShell(
        `New-ItemProperty -LiteralPath ${psQuote(path)} -Name 'MSISupported' -Value ${
          undo.previousMsi ? 1 : 0
        } -PropertyType DWord -Force | Out-Null`,
        { timeoutMs: 30_000 }
      )
    }
  }

  private async readPowerPlans(errors: string[]): Promise<PowerPlan[]> {
    try {
      const stdout = await runPowerShell(`(& powercfg.exe /list | Out-String)`, { timeoutMs: 20_000 })
      const plans: PowerPlan[] = []
      for (const line of stdout.split(/\r?\n/)) {
        const match = line.match(/GUID:\s*([0-9a-fA-F-]{36})\s*(?:\(([^)]*)\))?\s*(\*)?\s*$/i)
        if (!match) continue
        plans.push({ guid: match[1], name: (match[2] || 'Power plan').trim(), active: Boolean(match[3]) })
      }
      if (plans.length === 0) throw new Error('No power plans were returned.')
      return plans
    } catch (error) {
      errors.push(`Power plans: ${message(error)}`)
      return []
    }
  }

  private async readNetwork(errors: string[]): Promise<NetworkGlobals | null> {
    try {
      const raw = await runJson<{
        autotuning: string | null
        ecn: string | null
        timestamps: string | null
        rss: string | null
        rsc: string | null
        taskOffload: string | null
        raw: string
      }>(
        `
$result = [ordered]@{ autotuning = $null; ecn = $null; timestamps = $null; rss = $null; rsc = $null; taskOffload = $null; raw = '' }
try {
  $tcp = Get-NetTCPSetting -SettingName Internet -ErrorAction Stop
  $result.autotuning = [string]$tcp.AutoTuningLevelLocal
  $result.ecn = [string]$tcp.EcnCapability
} catch {}
try {
  $offload = Get-NetOffloadGlobalSetting -ErrorAction Stop
  $result.rss = [string]$offload.ReceiveSideScaling
  $result.rsc = [string]$offload.ReceiveSegmentCoalescing
  $result.taskOffload = [string]$offload.TaskOffload
} catch {}
try { $result.raw = (& netsh.exe int tcp show global | Out-String) } catch {}
$result | ConvertTo-Json -Compress
`,
        { timeoutMs: 30_000 }
      )
      return {
        receiveSideScaling: raw.rss ?? parseNetsh(raw.raw, 'Receive-Side Scaling'),
        autotuning: raw.autotuning ?? parseNetsh(raw.raw, 'Autotuning'),
        ecn: raw.ecn ?? parseNetsh(raw.raw, 'ECN'),
        timestamps: raw.timestamps ?? parseNetsh(raw.raw, 'Timestamps'),
        rss: raw.rss ?? 'Unknown',
        raw: raw.raw ?? ''
      }
    } catch (error) {
      errors.push(`Network offloads: ${message(error)}`)
      return null
    }
  }

  private async readDns(errors: string[]): Promise<DnsAdapter[]> {
    try {
      const rows = await runJson<
        { InterfaceIndex: number; InterfaceAlias: string; ServerAddresses: string[] }[]
      >(
        `Get-DnsClientServerAddress -AddressFamily IPv4 -ErrorAction Stop |
  Where-Object { $_.ServerAddresses.Count -gt 0 -or $_.InterfaceAlias -notlike '*Loopback*' } |
  Select-Object InterfaceIndex, InterfaceAlias, ServerAddresses |
  ConvertTo-Json -Compress -Depth 3`,
        { timeoutMs: 30_000 }
      )
      const array = Array.isArray(rows) ? rows : rows ? [rows] : []
      return array
        .filter((row) => row.InterfaceAlias && !/loopback/i.test(row.InterfaceAlias))
        .map((row) => ({
          id: String(row.InterfaceIndex),
          name: row.InterfaceAlias,
          servers: Array.isArray(row.ServerAddresses) ? row.ServerAddresses : [],
          active: (Array.isArray(row.ServerAddresses) ? row.ServerAddresses : []).length > 0
        }))
        .slice(0, 12)
    } catch (error) {
      errors.push(`DNS: ${message(error)}`)
      return []
    }
  }

  private async readTrim(errors: string[]): Promise<TrimStatus | null> {
    try {
      const raw = await runJson<{ text: string; volumes: { DriveLetter: string | null; FileSystem: string | null }[] }>(
        `
$text = (& fsutil.exe behavior query DisableDeleteNotify | Out-String)
$volumes = @(Get-Volume -ErrorAction SilentlyContinue | Where-Object { $_.DriveLetter -and $_.FileSystem } | Select-Object DriveLetter, FileSystem)
[pscustomobject]@{ text = $text; volumes = $volumes } | ConvertTo-Json -Compress -Depth 4
`,
        { timeoutMs: 30_000 }
      )
      const trimMatch = raw.text.match(/NTFS\s+DisableDeleteNotify\s*=\s*(\d+)/i)
      const disabledDeleteNotify = trimMatch ? trimMatch[1] === '0' : true
      const volumes = Array.isArray(raw.volumes) ? raw.volumes : []
      return {
        disabledDeleteNotify,
        raw: raw.text.trim(),
        volumes: volumes
          .filter((volume) => volume.DriveLetter)
          .map((volume) => ({
            drive: `${volume.DriveLetter}:`,
            trimSupported: null,
            retrimText: null
          }))
      }
    } catch (error) {
      errors.push(`TRIM: ${message(error)}`)
      return null
    }
  }

  private async readTasks(errors: string[]): Promise<ScheduledTaskInfo[]> {
    try {
      const rows = await runJson<
        | { TaskName: string; TaskPath: string; State: string; Author: string | null }[]
        | { TaskName: string; TaskPath: string; State: string; Author: string | null }
      >(
        `Get-ScheduledTask -ErrorAction Stop |
  Select-Object TaskName, TaskPath, State, Author |
  ConvertTo-Json -Compress -Depth 3`,
        { timeoutMs: 60_000 }
      )
      const array = Array.isArray(rows) ? rows : [rows]
      const tasks = array
        .filter((row) => row.TaskName && row.TaskPath)
        .map((row) => ({
          name: row.TaskName,
          path: row.TaskPath,
          state: String(row.State),
          author: row.Author ?? null,
          thirdParty: !row.TaskPath.toLowerCase().startsWith('\\microsoft\\')
        }))
      tasks.sort((a, b) => Number(b.thirdParty) - Number(a.thirdParty) || a.name.localeCompare(b.name))
      return tasks.slice(0, 120)
    } catch (error) {
      errors.push(`Scheduled tasks: ${message(error)}`)
      return []
    }
  }

  private async readTimer(errors: string[]): Promise<TimerResolutionStatus> {
    try {
      const raw = await runJson<{ minMs: number; maxMs: number; currentMs: number }>(TIMER_QUERY_SCRIPT, {
        timeoutMs: 20_000
      })
      return {
        available: true,
        minMs: raw.minMs,
        maxMs: raw.maxMs,
        currentMs: this.timerRequestedMs ?? raw.currentMs,
        requestedMs: this.timerRequestedMs
      }
    } catch (error) {
      errors.push(`Timer resolution: ${message(error)}`)
      return { available: false, minMs: null, maxMs: null, currentMs: null, requestedMs: this.timerRequestedMs }
    }
  }

  private async readMsi(errors: string[]): Promise<MsiStatus> {
    try {
      const raw = await runJson<{
        deviceName: string | null
        deviceId: string | null
        msi: number | null
        detail: string
      }>(
        `
$gpu = Get-PnpDevice -Class Display -Status OK -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $gpu) {
  [pscustomobject]@{ deviceName = $null; deviceId = $null; msi = $null; detail = 'No active display adapter found.' } | ConvertTo-Json -Compress
  exit 0
}
$path = "HKLM:\\SYSTEM\\CurrentControlSet\\Enum\\$($gpu.InstanceId)\\Device Parameters\\Interrupt Management\\MessageSignaledInterruptProperties"
$msi = $null
try { $msi = (Get-ItemProperty -LiteralPath $path -Name 'MSISupported' -ErrorAction Stop).MSISupported } catch {}
[pscustomobject]@{ deviceName = $gpu.FriendlyName; deviceId = $gpu.InstanceId; msi = $msi; detail = 'MSI-capable PCI display adapter' } | ConvertTo-Json -Compress
`,
        { timeoutMs: 30_000 }
      )
      return {
        available: Boolean(raw.deviceId),
        deviceName: raw.deviceName,
        deviceId: raw.deviceId,
        msiEnabled: raw.msi === 1 ? true : raw.msi === 0 ? false : null,
        detail: raw.detail
      }
    } catch (error) {
      errors.push(`MSI interrupts: ${message(error)}`)
      return { available: false, deviceName: null, deviceId: null, msiEnabled: null, detail: 'Unavailable' }
    }
  }
}

function featureValue(network: NetworkGlobals, feature: NetworkFeature): boolean | null {
  const raw =
    feature === 'rss'
      ? network.receiveSideScaling
      : feature === 'autotuning'
        ? network.autotuning
        : feature === 'ecn'
          ? network.ecn
          : network.timestamps
  const value = String(raw ?? '').toLowerCase()
  if (value.includes('enabled') || value.includes('normal') || value.includes('allowed')) return true
  if (value.includes('disabled')) return false
  return null
}

function featureLabel(feature: NetworkFeature): string {
  return {
    rss: 'Receive-side scaling',
    autotuning: 'TCP autotuning',
    ecn: 'ECN capability',
    timestamps: 'TCP timestamps'
  }[feature]
}

function parseNetsh(raw: string, label: string): string {
  const line = raw.split(/\r?\n/).find((entry) => entry.toLowerCase().includes(label.toLowerCase()))
  return line?.split(':').slice(1).join(':').trim() || 'Unknown'
}

function saveBufferbloat(result: BufferbloatResult): BufferbloatResult {
  getDb().setJsonSetting('bufferbloatResult', result)
  return result
}

function isIpAddress(value: string): boolean {
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(value)
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export const additional = new AdditionalService()
