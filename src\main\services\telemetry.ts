import { app, BrowserWindow } from 'electron'
import { cpus, freemem, hostname, totalmem } from 'node:os'
import type { SystemInfo, TelemetrySample } from '../../shared/types'
import { logger } from '../logger'
import { runJson } from '../powershell/runner'

interface AuxSample {
  gpuPct: number | null
  diskPct: number | null
  netRx: number | null
  netTx: number | null
  cpuTempC: number | null
  cpuClockMHz: number | null
}

interface HardwareInfo {
  cpuModel: string | null
  cores: number | null
  threads: number | null
  gpuName: string | null
  gpuDriver: string | null
  osName: string | null
}

interface CpuTimes {
  idle: number
  total: number
}

const AUX_SCRIPT = `
$result = [ordered]@{
  gpuPct = $null
  diskPct = $null
  netRx = $null
  netTx = $null
  cpuTempC = $null
  cpuClockMHz = $null
}
try {
  $gpu = Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -ErrorAction SilentlyContinue
  if ($gpu) {
    $sum = ($gpu | Measure-Object -Property UtilizationPercentage -Sum).Sum
    if ($null -ne $sum) { $result.gpuPct = [math]::Min(100, [math]::Round([double]$sum, 1)) }
  }
} catch {}
try {
  $disk = Get-CimInstance -ClassName Win32_PerfFormattedData_PerfDisk_PhysicalDisk -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -eq '_Total' } | Select-Object -First 1
  if ($disk) { $result.diskPct = [math]::Min(100, [double]$disk.PercentDiskTime) }
} catch {}
try {
  $adapters = Get-NetAdapterStatistics -ErrorAction SilentlyContinue
  if ($adapters) {
    $result.netRx = [double](($adapters | Measure-Object -Property ReceivedBytes -Sum).Sum)
    $result.netTx = [double](($adapters | Measure-Object -Property SentBytes -Sum).Sum)
  }
} catch {}
try {
  $zones = Get-CimInstance -Namespace 'root/wmi' -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction SilentlyContinue
  if ($zones) {
    $kelvin = (($zones | Measure-Object -Property CurrentTemperature -Maximum).Maximum) / 10
    $celsius = $kelvin - 273.15
    if ($celsius -gt -10 -and $celsius -lt 125) { $result.cpuTempC = [math]::Round($celsius, 1) }
  }
} catch {}
try {
  $cpu = Get-CimInstance -ClassName Win32_Processor -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($cpu) { $result.cpuClockMHz = [int]$cpu.CurrentClockSpeed }
} catch {}
$result | ConvertTo-Json -Compress
`

const HARDWARE_SCRIPT = `
$cpu = Get-CimInstance -ClassName Win32_Processor -ErrorAction SilentlyContinue | Select-Object -First 1
$gpu = Get-CimInstance -ClassName Win32_VideoController -ErrorAction SilentlyContinue | Select-Object -First 1
$os = Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction SilentlyContinue
$result = [ordered]@{
  cpuModel = if ($cpu) { $cpu.Name } else { $null }
  cores = if ($cpu) { [int]$cpu.NumberOfCores } else { $null }
  threads = if ($cpu) { [int]$cpu.NumberOfLogicalProcessors } else { $null }
  gpuName = if ($gpu) { $gpu.Name } else { $null }
  gpuDriver = if ($gpu) { $gpu.DriverVersion } else { $null }
  osName = if ($os) { $os.Caption } else { $null }
}
$result | ConvertTo-Json -Compress
`

const HISTORY_LIMIT = 900

export class TelemetryService {
  private timer: NodeJS.Timeout | null = null
  private auxTimer: NodeJS.Timeout | null = null
  private lastCpu: CpuTimes | null = null
  private aux: AuxSample = {
    gpuPct: null,
    diskPct: null,
    netRx: null,
    netTx: null,
    cpuTempC: null,
    cpuClockMHz: null
  }
  private previousNetwork: { ts: number; rx: number; tx: number } | null = null
  private hardware: HardwareInfo | null = null
  private latest: TelemetrySample | null = null
  private paused = false
  private history: TelemetrySample[] = []
  private auxInFlight = false

  async start(): Promise<void> {
    if (this.timer) return
    this.lastCpu = readCpuTimes()
    await this.loadHardware()
    await this.refreshAux()
    this.sample()
    this.timer = setInterval(() => this.sample(), 1000)
    this.auxTimer = setInterval(() => void this.refreshAux(), 4000)
    this.timer.unref?.()
    this.auxTimer.unref?.()
    logger.info('telemetry.started')
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    if (this.auxTimer) clearInterval(this.auxTimer)
    this.timer = null
    this.auxTimer = null
  }

  setPaused(paused: boolean): void {
    this.paused = paused
    logger.info('telemetry.pause', { paused })
    if (!paused) this.sample()
  }

  isPaused(): boolean {
    return this.paused
  }

  getLatest(): TelemetrySample | null {
    return this.latest
  }

  getHistory(): TelemetrySample[] {
    return [...this.history]
  }

  async getSystemInfo(): Promise<SystemInfo> {
    if (!this.hardware) await this.loadHardware()
    const fallbackCpu = cpus()[0]?.model ?? 'Unknown processor'
    return {
      cpuModel: this.hardware?.cpuModel ?? fallbackCpu,
      cpuCores: this.hardware?.cores ?? cpus().length,
      cpuThreads: this.hardware?.threads ?? cpus().length,
      ramTotalBytes: totalmem(),
      gpuModel: this.hardware?.gpuName ?? null,
      gpuDriver: this.hardware?.gpuDriver ?? null,
      osName: this.hardware?.osName ?? `Windows ${process.getSystemVersion?.() ?? ''}`.trim(),
      hostname: hostname(),
      appVersion: app.getVersion(),
      monitorPaused: this.paused
    }
  }

  private async loadHardware(): Promise<void> {
    try {
      const result = await runJson<HardwareInfo>(HARDWARE_SCRIPT, { timeoutMs: 20_000 })
      this.hardware = {
        cpuModel: nullable(result.cpuModel),
        cores: numberOrNull(result.cores),
        threads: numberOrNull(result.threads),
        gpuName: nullable(result.gpuName),
        gpuDriver: nullable(result.gpuDriver),
        osName: nullable(result.osName)
      }
    } catch (error) {
      logger.warn('telemetry.hardware-failed', error)
      this.hardware = {
        cpuModel: cpus()[0]?.model ?? null,
        cores: cpus().length,
        threads: cpus().length,
        gpuName: null,
        gpuDriver: null,
        osName: process.getSystemVersion?.() ?? null
      }
    }
  }

  private async refreshAux(): Promise<void> {
    if (this.paused || this.auxInFlight) return
    this.auxInFlight = true
    try {
      const raw = await runJson<AuxSample & { netRx?: number | null; netTx?: number | null }>(AUX_SCRIPT, {
        timeoutMs: 15_000
      })
      const now = Date.now()
      const previous = this.previousNetwork
      const rx = numberOrNull(raw.netRx)
      const tx = numberOrNull(raw.netTx)
      if (rx !== null && tx !== null) {
        if (previous && now > previous.ts) {
          const seconds = (now - previous.ts) / 1000
          this.aux.netRx = Math.max(0, (rx - previous.rx) * 8) / 1_000_000 / seconds
          this.aux.netTx = Math.max(0, (tx - previous.tx) * 8) / 1_000_000 / seconds
        }
        this.previousNetwork = { ts: now, rx, tx }
      }
      this.aux.gpuPct = nullableNumber(raw.gpuPct, 0, 100)
      this.aux.diskPct = nullableNumber(raw.diskPct, 0, 100)
      this.aux.cpuTempC = nullableNumber(raw.cpuTempC, -20, 125)
      this.aux.cpuClockMHz = nullableNumber(raw.cpuClockMHz, 100, 7000)
    } catch (error) {
      logger.debug('telemetry.aux-failed', error)
    } finally {
      this.auxInFlight = false
    }
  }

  private sample(): void {
    if (this.paused) return
    const current = readCpuTimes()
    let cpuPct = 0
    if (this.lastCpu) {
      const idleDelta = current.idle - this.lastCpu.idle
      const totalDelta = current.total - this.lastCpu.total
      cpuPct = totalDelta > 0 ? Math.max(0, Math.min(100, (1 - idleDelta / totalDelta) * 100)) : 0
    }
    this.lastCpu = current
    const total = totalmem()
    const free = freemem()
    const used = total - free
    const sample: TelemetrySample = {
      ts: Date.now(),
      cpuPct: round(cpuPct, 1),
      ramPct: round((used / total) * 100, 1),
      ramUsedBytes: used,
      ramTotalBytes: total,
      gpuPct: this.aux.gpuPct,
      diskPct: this.aux.diskPct,
      netDownMbps: this.aux.netRx === null ? null : round(this.aux.netRx, 2),
      netUpMbps: this.aux.netTx === null ? null : round(this.aux.netTx, 2),
      cpuTempC: this.aux.cpuTempC,
      cpuClockMHz: this.aux.cpuClockMHz
    }
    this.latest = sample
    this.history.push(sample)
    if (this.history.length > HISTORY_LIMIT) this.history.shift()
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send('telemetry:sample', sample)
    }
  }
}

function readCpuTimes(): CpuTimes {
  let idle = 0
  let total = 0
  for (const cpu of cpus()) {
    const times = cpu.times
    idle += times.idle
    total += times.user + times.nice + times.sys + times.irq + times.idle
  }
  return { idle, total }
}

function round(value: number, digits = 1): number {
  const power = 10 ** digits
  return Math.round(value * power) / power
}

function nullable(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function nullableNumber(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  if (value < min || value > max) return null
  return round(value, 1)
}

export const telemetry = new TelemetryService()
