import { app, BrowserWindow, dialog } from 'electron'
import type { OpenDialogOptions } from 'electron'
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import type {
  BenchmarkCapture,
  BenchmarkState,
  BenchmarkThresholds,
  FrameMetrics
} from '../../shared/types'
import { getDb } from '../db'
import { logger } from '../logger'
import { psQuote, runJson } from '../powershell/runner'
import { resources } from './resources'
import { telemetry } from './telemetry'

const DEFAULT_THRESHOLDS: BenchmarkThresholds = {
  onePercentLowFps: 60,
  pointOnePercentLowFps: 40,
  p99Ms: 20,
  p999Ms: 35
}

export class BenchmarkService {
  private lastError: string | null = null

  async state(): Promise<BenchmarkState> {
    const path = await this.locatePresentMon()
    return {
      presentmonPath: path,
      captures: this.loadCaptures(),
      thresholds: this.getThresholds(),
      lastError: this.lastError
    }
  }

  async setPresentMonPath(owner: BrowserWindow | null): Promise<BenchmarkState> {
    const options: OpenDialogOptions = {
      title: 'Locate PresentMon',
      properties: ['openFile'],
      filters: [{ name: 'PresentMon', extensions: ['exe'] }]
    }
    const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options)
    if (!result.canceled && result.filePaths[0]) {
      const candidate = result.filePaths[0]
      if (!/presentmon/i.test(basename(candidate))) {
        throw new Error('Choose the PresentMon executable downloaded from Intel.')
      }
      getDb().setSetting('presentmonPath', candidate)
    }
    this.lastError = null
    return await this.state()
  }

  getThresholds(): BenchmarkThresholds {
    const stored = getDb().getJsonSetting<BenchmarkThresholds>('benchmarkThresholds', DEFAULT_THRESHOLDS)
    return normalizeThresholds(stored)
  }

  setThresholds(input: Partial<BenchmarkThresholds>): BenchmarkThresholds {
    const merged = normalizeThresholds({ ...this.getThresholds(), ...input })
    getDb().setJsonSetting('benchmarkThresholds', merged)
    return merged
  }

  async capture(processNameInput: string, secondsInput: number): Promise<BenchmarkCapture> {
    const presentmon = await this.locatePresentMon()
    if (!presentmon) {
      this.lastError = 'PresentMon was not found. Locate the Intel PresentMon executable to capture frame times.'
      throw new Error(this.lastError)
    }
    const processName = normalizeProcessName(processNameInput)
    const seconds = Math.max(10, Math.min(120, Math.round(Number(secondsInput) || 30)))
    const running = await runJson<boolean>(
      `$p = Get-Process -Name ${psQuote(processName.replace(/\.exe$/i, ''))} -ErrorAction SilentlyContinue | Select-Object -First 1
$p -ne $null | ConvertTo-Json -Compress`,
      { timeoutMs: 15_000 }
    )
    if (running !== true) {
      throw new Error(`Start ${processName} before capturing frame times.`)
    }
    const csvPath = join(app.getPath('temp'), `vexopti-frame-${Date.now()}.csv`)
    let thermalMax: number | null = null
    const thermalTimer = setInterval(() => {
      const sample = telemetry.getLatest()
      if (sample?.cpuTempC !== null && sample?.cpuTempC !== undefined) {
        thermalMax = thermalMax === null ? sample.cpuTempC : Math.max(thermalMax, sample.cpuTempC)
      }
    }, 1000)
    thermalTimer.unref?.()

    try {
      const dpcPromise = resources.dpc().catch(() => ({ ts: Date.now(), currentMs: 0, maxMs: 0, trace: [] }))
      await this.runPresentMon(presentmon, processName, seconds, csvPath)
      const dpc = await dpcPromise
      if (!existsSync(csvPath)) throw new Error('PresentMon did not write a capture file.')
      const intervals = parsePresentMonCsv(readFileSync(csvPath, 'utf8'))
      if (intervals.length < 30) {
        throw new Error(
          'The capture contained too few frames. Make sure the game is in the foreground and rendering.'
        )
      }
      const metrics = computeMetrics(intervals)
      const thresholds = this.getThresholds()
      const reasons: string[] = []
      if (metrics.onePercentLowFps < thresholds.onePercentLowFps) {
        reasons.push(`1% low ${metrics.onePercentLowFps.toFixed(1)} FPS is below ${thresholds.onePercentLowFps} FPS.`)
      }
      if (metrics.pointOnePercentLowFps < thresholds.pointOnePercentLowFps) {
        reasons.push(
          `0.1% low ${metrics.pointOnePercentLowFps.toFixed(1)} FPS is below ${thresholds.pointOnePercentLowFps} FPS.`
        )
      }
      if (metrics.p99Ms > thresholds.p99Ms) {
        reasons.push(`P99 ${metrics.p99Ms.toFixed(2)} ms exceeds ${thresholds.p99Ms} ms.`)
      }
      if (metrics.p999Ms > thresholds.p999Ms) {
        reasons.push(`P99.9 ${metrics.p999Ms.toFixed(2)} ms exceeds ${thresholds.p999Ms} ms.`)
      }
      const capture: BenchmarkCapture = {
        id: `capture-${Date.now()}`,
        capturedAt: new Date().toISOString(),
        processName,
        seconds,
        metrics,
        dpc,
        cpuTempC: thermalMax,
        verdict: reasons.length === 0 ? 'PASS' : 'FAIL',
        reasons
      }
      this.saveCapture(capture)
      this.lastError = null
      getDb().addLog(
        'benchmark.capture',
        `${capture.verdict} frame-time capture for ${processName}: 1% low ${capture.metrics.onePercentLowFps.toFixed(
          1
        )} FPS.`,
        null,
        null
      )
      return capture
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      logger.warn('benchmark.capture-failed', error)
      throw error
    } finally {
      clearInterval(thermalTimer)
    }
  }

  private async locatePresentMon(): Promise<string | null> {
    const configured = getDb().getSetting('presentmonPath')
    if (configured && existsSync(configured)) return configured
    const envPath = process.env.PRESENTMON_PATH
    if (envPath && existsSync(envPath)) return envPath
    try {
      const output = execFileSync('where.exe', ['PresentMon.exe'], { encoding: 'utf8', windowsHide: true })
      const first = output.split(/\r?\n/).find((line) => line.trim())
      if (first && existsSync(first.trim())) return first.trim()
    } catch {
      // PresentMon is optional and often not on PATH.
    }
    const candidates = [
      join(process.env.ProgramFiles ?? 'C:\\Program Files', 'PresentMon', 'PresentMon.exe'),
      join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'PresentMon', 'PresentMon.exe'),
      join(app.getPath('userData'), 'tools', 'PresentMon.exe'),
      'C:\\Tools\\PresentMon\\PresentMon.exe'
    ]
    for (const candidate of candidates) {
      if (existsSync(candidate) && /presentmon/i.test(basename(candidate))) return candidate
    }
    const toolsDir = join(app.getPath('userData'), 'tools')
    if (existsSync(toolsDir)) {
      try {
        const file = readdirSync(toolsDir).find((name) => /^presentmon.*\.exe$/i.test(name))
        if (file) return join(toolsDir, file)
      } catch {
        // Continue without a bundled tool.
      }
    }
    return null
  }

  private async runPresentMon(
    executable: string,
    processName: string,
    seconds: number,
    csvPath: string
  ): Promise<void> {
    const attempts: string[][] = [
      ['--process_name', processName, '--output_file', csvPath, '--terminate_after_timed', String(seconds), '--no_console_stats'],
      ['-process_name', processName, '-output_file', csvPath, '-terminate_after_timed', String(seconds)]
    ]
    let lastError = ''
    for (const args of attempts) {
      const result = await spawnAndWait(executable, args, (seconds + 30) * 1000)
      if (result.code === 0 && existsSync(csvPath)) return
      lastError = result.stderr || result.stdout || `PresentMon exited with code ${result.code}.`
      if (!/unknown|invalid|unrecognized|usage/i.test(lastError) && !existsSync(csvPath)) {
        break
      }
    }
    throw new Error(lastError.trim().slice(0, 500) || 'PresentMon could not complete the frame-time capture.')
  }

  private saveCapture(capture: BenchmarkCapture): void {
    const db = getDb().db
    db.prepare(
      'INSERT OR REPLACE INTO benchmark_captures (id, captured_at, process_name, payload_json) VALUES (?, ?, ?, ?)'
    ).run(capture.id, capture.capturedAt, capture.processName, JSON.stringify(capture))
    const excess = db
      .prepare('SELECT id FROM benchmark_captures ORDER BY captured_at DESC LIMIT -1 OFFSET 20')
      .all() as { id: string }[]
    for (const row of excess) {
      db.prepare('DELETE FROM benchmark_captures WHERE id = ?').run(row.id)
    }
  }

  private loadCaptures(): BenchmarkCapture[] {
    const rows = getDb()
      .db.prepare('SELECT payload_json FROM benchmark_captures ORDER BY captured_at ASC')
      .all() as { payload_json: string }[]
    const captures: BenchmarkCapture[] = []
    for (const row of rows) {
      try {
        captures.push(JSON.parse(row.payload_json) as BenchmarkCapture)
      } catch {
        // Skip an unreadable capture.
      }
    }
    return captures
  }
}

function normalizeProcessName(value: string): string {
  const cleaned = basename(String(value ?? '').trim())
  if (!/^[A-Za-z0-9_.\- ]{1,120}\.exe$/i.test(cleaned)) {
    throw new Error('Enter a running game executable name, for example game.exe.')
  }
  return cleaned
}

function normalizeThresholds(input: Partial<BenchmarkThresholds>): BenchmarkThresholds {
  return {
    onePercentLowFps: clamp(Number(input.onePercentLowFps) || 60, 1, 1000),
    pointOnePercentLowFps: clamp(Number(input.pointOnePercentLowFps) || 40, 1, 1000),
    p99Ms: clamp(Number(input.p99Ms) || 20, 0.1, 1000),
    p999Ms: clamp(Number(input.p999Ms) || 35, 0.1, 1000)
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.round(Math.min(max, Math.max(min, value)) * 10) / 10
}

function parsePresentMonCsv(content: string): number[] {
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean)
  if (lines.length < 3) return []
  const header = lines[0].split(',').map((cell) => cell.replace(/^"|"$/g, '').trim())
  let index = header.findIndex((name) => /msBetweenPresents/i.test(name))
  if (index < 0) index = header.findIndex((name) => /msBetweenDisplayChange/i.test(name))
  if (index < 0) index = header.findIndex((name) => /msBetween/i.test(name))
  if (index < 0) return []
  const intervals: number[] = []
  for (const line of lines.slice(1)) {
    const cells = line.split(',')
    if (cells.length <= index) continue
    const value = Number(cells[index].replace(/^"|"$/g, ''))
    if (!Number.isFinite(value) || value <= 0 || value > 5000) continue
    intervals.push(value)
  }
  return intervals
}

function computeMetrics(intervals: number[]): FrameMetrics {
  const sorted = [...intervals].sort((a, b) => a - b)
  const count = sorted.length
  const averageInterval = intervals.reduce((sum, value) => sum + value, 0) / count
  const worstCount = (fraction: number): number => Math.max(1, Math.ceil(count * fraction))
  const meanWorst = (fraction: number): number => {
    const slice = sorted.slice(-worstCount(fraction))
    return slice.reduce((sum, value) => sum + value, 0) / slice.length
  }
  return {
    averageFps: round(1000 / averageInterval, 1),
    onePercentLowFps: round(1000 / meanWorst(0.01), 1),
    pointOnePercentLowFps: round(1000 / meanWorst(0.001), 1),
    p99Ms: round(percentile(sorted, 0.99), 2),
    p999Ms: round(percentile(sorted, 0.999), 2),
    sampleCount: count
  }
}

function percentile(sorted: number[], fraction: number): number {
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))
  return sorted[index]
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function spawnAndWait(
  executable: string,
  args: string[],
  timeoutMs: number
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(executable, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let concluded = false
    const finish = (result: { code: number | null; stdout: string; stderr: string }): void => {
      if (concluded) return
      concluded = true
      clearTimeout(timer)
      resolve(result)
    }
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        // Ignore.
      }
      finish({ code: null, stdout, stderr: `${stderr}\nCapture timed out.`.trim() })
    }, timeoutMs)
    child.stdout?.on('data', (chunk) => {
      stdout += String(chunk)
    })
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('error', (error) => finish({ code: null, stdout, stderr: error.message }))
    child.on('close', (code) => finish({ code, stdout, stderr }))
  })
}

export const benchmark = new BenchmarkService()
