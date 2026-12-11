import { BrowserWindow, dialog } from 'electron'
import type { OpenDialogOptions, SaveDialogOptions } from 'electron'
import { writeFileSync } from 'node:fs'
import { cpus } from 'node:os'
import type { DpcSample, ProcessRow, ResourceSnapshot, ReportSaveResult } from '../../shared/types'
import { getDb } from '../db'
import { psQuote, runJson, runPowerShell } from '../powershell/runner'
import { telemetry } from './telemetry'

interface RawProcess {
  ProcessId: number
  Name: string | null
  WorkingSetSize: number | string | null
  UserModeTime: number | string | null
  KernelModeTime: number | string | null
  ReadTransferCount: number | string | null
  WriteTransferCount: number | string | null
}

interface ProcessBaseline {
  ts: number
  cpuSeconds: number
  ioBytes: number
}

const DPC_SCRIPT = `
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
public static class VexLatencyProbe {
  [DllImport("winmm.dll")] public static extern uint timeBeginPeriod(uint period);
  [DllImport("winmm.dll")] public static extern uint timeEndPeriod(uint period);
  public static double[] Sample() {
    timeBeginPeriod(1);
    var sw = Stopwatch.StartNew();
    var values = new System.Collections.Generic.List<double>();
    for (int i = 0; i < 48; i++) {
      double target = sw.Elapsed.TotalMilliseconds + 2.0;
      Thread.Sleep(1);
      while (sw.Elapsed.TotalMilliseconds < target) { Thread.SpinWait(20); }
      double overrun = sw.Elapsed.TotalMilliseconds - target;
      if (overrun > 0.02) values.Add(overrun);
    }
    timeEndPeriod(1);
    return values.ToArray();
  }
}
'@
$values = @([VexLatencyProbe]::Sample())
$values | ConvertTo-Json -Compress
`

export class ResourcesService {
  private previous: Map<number, ProcessBaseline> = new Map()

  async processes(): Promise<ResourceSnapshot> {
    const raw = await runJson<RawProcess[] | RawProcess | null>(
      `$rows = @(Get-CimInstance -ClassName Win32_Process -ErrorAction Stop |
  Select-Object ProcessId, Name, WorkingSetSize, UserModeTime, KernelModeTime, ReadTransferCount, WriteTransferCount)
$rows | ConvertTo-Json -Compress -Depth 3`,
      { timeoutMs: 45_000 }
    )
    const rows = Array.isArray(raw) ? raw : raw ? [raw] : []
    const now = Date.now()
    const cores = Math.max(1, cpus().length)
    const next = new Map<number, ProcessBaseline>()
    const processes: ProcessRow[] = []
    for (const row of rows) {
      const pid = Number(row.ProcessId)
      if (!Number.isInteger(pid) || pid <= 0) continue
      const name = row.Name || 'Unknown'
      const ramBytes = number(row.WorkingSetSize)
      const cpuSeconds =
        (number(row.UserModeTime) + number(row.KernelModeTime)) / 10_000_000
      const ioBytes = number(row.ReadTransferCount) + number(row.WriteTransferCount)
      next.set(pid, { ts: now, cpuSeconds, ioBytes })
      const previous = this.previous.get(pid)
      const elapsed = previous ? (now - previous.ts) / 1000 : 0
      const cpuPct =
        previous && elapsed > 0
          ? Math.max(0, Math.min(400, ((cpuSeconds - previous.cpuSeconds) / elapsed / cores) * 100))
          : 0
      const diskMBps =
        previous && elapsed > 0 ? Math.max(0, (ioBytes - previous.ioBytes) / elapsed / 1024 / 1024) : 0
      processes.push({
        pid,
        name,
        cpuPct: round(cpuPct, 1),
        ramMB: round(ramBytes / 1024 / 1024, 1),
        diskMBps: round(diskMBps, 1)
      })
    }
    this.previous = next
    processes.sort((a, b) => b.cpuPct - a.cpuPct || b.ramMB - a.ramMB)
    return { ts: now, processes: processes.slice(0, 250) }
  }

  async dpc(): Promise<DpcSample> {
    const raw = await runJson<number[] | number | null>(DPC_SCRIPT, { timeoutMs: 30_000 })
    const rawArray = Array.isArray(raw) ? raw : raw === null ? [] : [raw]
    const trace = rawArray
      .map((value) => round(Number(value), 3))
      .filter((value) => Number.isFinite(value) && value >= 0)
      .slice(-48)
    const last = trace.slice(-5)
    const current = last.length > 0 ? last.reduce((sum, value) => sum + value, 0) / last.length : 0
    const max = trace.length > 0 ? Math.max(...trace) : 0
    return {
      ts: Date.now(),
      currentMs: round(current, 3),
      maxMs: round(max, 3),
      trace
    }
  }

  async exportReport(owner: BrowserWindow | null): Promise<ReportSaveResult> {
    const options: SaveDialogOptions = {
      title: 'Export VEX OPTI session report',
      defaultPath: `VEX-OPTI-session-${new Date().toISOString().slice(0, 10)}.html`,
      filters: [{ name: 'HTML report', extensions: ['html'] }]
    }
    const result = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return { path: null }
    const system = await telemetry.getSystemInfo()
    const history = telemetry.getHistory()
    const latest = history[history.length - 1] ?? null
    const processes = await this.processes()
    const dpc = await this.dpc()
    const average = (field: 'cpuPct' | 'ramPct' | 'gpuPct' | 'diskPct'): string => {
      const values = history
        .map((sample) => sample[field])
        .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
      if (values.length === 0) return 'Unavailable'
      return `${round(values.reduce((sum, value) => sum + value, 0) / values.length, 1)}%`
    }
    const rows = processes.processes
      .slice()
      .sort((a, b) => b.cpuPct - a.cpuPct)
      .slice(0, 20)
      .map(
        (process) =>
          `<tr><td>${escapeHtml(process.name)}</td><td>${process.pid}</td><td>${process.cpuPct.toFixed(
            1
          )}%</td><td>${process.ramMB.toFixed(1)} MB</td><td>${process.diskMBps.toFixed(1)} MB/s</td></tr>`
      )
      .join('')
    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" />
<title>VEX OPTI session report</title>
<style>
:root{color-scheme:dark}body{margin:0;background:#07070b;color:#f2f2f7;font:14px/1.55 "Segoe UI",sans-serif;padding:48px}
main{max-width:1000px;margin:auto}h1{font-size:28px;margin:0 0 4px}.dim{color:#8b8b9e}.faint{color:#5a5a6b;font-size:12px}
.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:28px 0}
.card{border:1px solid rgba(255,255,255,.08);background:#12121a;border-radius:16px;padding:16px}
.card strong{display:block;font-size:24px;margin-top:8px}table{width:100%;border-collapse:collapse;margin:12px 0 28px}
th,td{text-align:left;border-bottom:1px solid rgba(255,255,255,.07);padding:10px 8px}th{color:#8b8b9e;font-weight:500;font-size:12px}
.pill{display:inline-block;border:1px solid rgba(139,92,246,.4);background:rgba(139,92,246,.14);color:#a78bfa;border-radius:999px;padding:2px 9px;font-size:11px}
h2{font-size:15px;margin:30px 0 8px;font-weight:600}
</style></head><body><main>
<h1>VEX OPTI session report</h1>
<div class="dim">${escapeHtml(system.hostname)} · ${escapeHtml(system.osName)} · ${escapeHtml(system.appVersion)}</div>
<div class="faint">Generated ${new Date().toLocaleString()}</div>
<div class="cards">
<div class="card"><span class="faint">Processor</span><strong>${escapeHtml(system.cpuModel.slice(0, 32))}</strong><span class="dim">${
      system.cpuCores
    } cores / ${system.cpuThreads} threads</span></div>
<div class="card"><span class="faint">Average CPU</span><strong>${average('cpuPct')}</strong><span class="dim">${
      history.length
    } samples</span></div>
<div class="card"><span class="faint">Average GPU</span><strong>${average('gpuPct')}</strong><span class="dim">${
      latest?.gpuPct === null ? 'Sensor unavailable' : 'Live probe'
    }</span></div>
<div class="card"><span class="faint">DPC / scheduler spike</span><strong>${dpc.maxMs.toFixed(
      2
    )} ms</strong><span class="dim">Current ${dpc.currentMs.toFixed(2)} ms</span></div>
</div>
<h2>Top processes</h2>
<table><thead><tr><th>Process</th><th>PID</th><th>CPU</th><th>Memory</th><th>Disk</th></tr></thead><tbody>${rows}</tbody></table>
<h2>Session graph summary</h2>
<p class="dim">CPU average ${average('cpuPct')} · RAM average ${average('ramPct')} · GPU average ${average(
      'gpuPct'
    )} · Disk average ${average('diskPct')}</p>
<p class="faint">VEX OPTI · Session data stays local. This report was generated on demand.</p>
</main></body></html>`
    writeFileSync(result.filePath, html, 'utf8')
    getDb().addLog('resources.report', 'Exported a session report.', null, null)
    return { path: result.filePath }
  }

  async savePng(base64DataUrl: string, defaultName: string, owner: BrowserWindow | null): Promise<{ path: string | null }> {
    if (typeof base64DataUrl !== 'string' || !base64DataUrl.startsWith('data:image/png;base64,')) {
      throw new Error('Invalid PNG payload.')
    }
    const buffer = Buffer.from(base64DataUrl.slice('data:image/png;base64,'.length), 'base64')
    if (buffer.length > 25 * 1024 * 1024) throw new Error('The PNG is too large to export.')
    const safeName = String(defaultName || 'vex-opti-benchmark.png').replace(/[^A-Za-z0-9_.-]/g, '-')
    const options: SaveDialogOptions = {
      title: 'Export benchmark image',
      defaultPath: safeName.endsWith('.png') ? safeName : `${safeName}.png`,
      filters: [{ name: 'PNG image', extensions: ['png'] }]
    }
    const result = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return { path: null }
    const target = result.filePath.endsWith('.png') ? result.filePath : `${result.filePath}.png`
    writeFileSync(target, buffer)
    getDb().addLog('resources.benchmark-image', `Saved benchmark image to ${psQuote(target)}.`, null, null)
    return { path: target }
  }
}

export async function writePngFromDataUrl(
  base64DataUrl: string,
  target: string
): Promise<void> {
  if (!base64DataUrl.startsWith('data:image/png;base64,')) throw new Error('Invalid image.')
  writeFileSync(target, Buffer.from(base64DataUrl.slice('data:image/png;base64,'.length), 'base64'))
}

function number(value: number | string | null): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export const resources = new ResourcesService()

export function formatBytesForReport(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}

void runPowerShell
void formatBytesForReport
