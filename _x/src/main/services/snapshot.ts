import { app, BrowserWindow, dialog } from 'electron'
import type { OpenDialogOptions, SaveDialogOptions } from 'electron'
import { randomUUID } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { basename, join, resolve } from 'node:path'
import type {
  BackupCreateOptions,
  BackupSchedule,
  RestoreResult,
  SnapshotContents,
  SnapshotInfo
} from '../../shared/types'
import { getDb } from '../db'
import { logger } from '../logger'
import { psQuote, runJson, runPowerShell } from '../powershell/runner'

const CONTENT_LABELS: Record<keyof SnapshotContents, string> = {
  restorePoint: 'Windows restore point',
  registry: 'Registry export',
  services: 'Service start states',
  powerPlans: 'Power plan GUIDs',
  tasks: 'Scheduled task dump',
  drivers: 'Driver list',
  bootConfig: 'Boot configuration'
}

const CONTENT_KEYS = Object.keys(CONTENT_LABELS) as (keyof SnapshotContents)[]

interface CreateOutcome {
  info: SnapshotInfo
  folder: string
}

interface SnapshotManifest {
  format: 'vexbak/1'
  id: string
  label: string
  createdAt: string
  contents: string[]
  restorePointCreated: boolean
  notes: string[]
  files: string[]
}

export class SnapshotService {
  private scheduler: NodeJS.Timeout | null = null
  private creatingScheduled = false
  private schedulerStartedAt = 0

  getStorageRoot(): string {
    const configured = getDb().getSetting('dataFolder')
    const fallback = join(app.getPath('userData'), 'storage')
    const root = configured?.trim() || fallback
    const snapshots = join(root, 'snapshots')
    mkdirSync(snapshots, { recursive: true })
    return snapshots
  }

  list(): SnapshotInfo[] {
    return getDb().listSnapshots()
  }

  async create(input: BackupCreateOptions, kind: SnapshotInfo['kind'] = 'manual'): Promise<SnapshotInfo> {
    const label = validateLabel(input?.label)
    const selected = validateContents(input?.contents)
    const id = `snap-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 6)}`
    const folder = join(this.getStorageRoot(), id)
    mkdirSync(folder, { recursive: true })

    const notes: string[] = []
    let restorePointCreated = false
    const completedContents: string[] = []
    const files: string[] = []

    if (selected.restorePoint) {
      try {
        const point = await this.createRestorePoint(label)
        restorePointCreated = point.ok
        if (point.ok) {
          completedContents.push(CONTENT_LABELS.restorePoint)
          notes.push(point.message)
        } else {
          notes.push(`Windows restore point was not created: ${point.message}`)
        }
      } catch (error) {
        notes.push(`Windows restore point failed: ${errorMessage(error)}`)
      }
    }

    const jobs: Promise<void>[] = []
    if (selected.registry) {
      jobs.push(
        this.exportRegistry(folder)
          .then(() => {
            completedContents.push(CONTENT_LABELS.registry)
            files.push('registry-user.reg')
          })
          .catch((error) => {
            notes.push(`Registry export: ${errorMessage(error)}`)
          })
      )
    }
    if (selected.services) {
      jobs.push(
        this.writeServices(folder)
          .then(() => {
            completedContents.push(CONTENT_LABELS.services)
            files.push('services.json')
          })
          .catch((error) => {
            notes.push(`Service state dump: ${errorMessage(error)}`)
          })
      )
    }
    if (selected.powerPlans) {
      jobs.push(
        this.writePowerPlans(folder)
          .then(() => {
            completedContents.push(CONTENT_LABELS.powerPlans)
            files.push('power-plans.txt')
          })
          .catch((error) => {
            notes.push(`Power plan dump: ${errorMessage(error)}`)
          })
      )
    }
    if (selected.tasks) {
      jobs.push(
        this.writeScheduledTasks(folder)
          .then(() => {
            completedContents.push(CONTENT_LABELS.tasks)
            files.push('scheduled-tasks.json')
          })
          .catch((error) => {
            notes.push(`Scheduled task dump: ${errorMessage(error)}`)
          })
      )
    }
    if (selected.drivers) {
      jobs.push(
        this.writeDrivers(folder)
          .then(() => {
            completedContents.push(CONTENT_LABELS.drivers)
            files.push('drivers.json')
          })
          .catch((error) => {
            notes.push(`Driver list: ${errorMessage(error)}`)
          })
      )
    }
    if (selected.bootConfig) {
      jobs.push(
        this.writeBootConfig(folder)
          .then(() => {
            completedContents.push(CONTENT_LABELS.bootConfig)
            files.push('boot-config.txt')
          })
          .catch((error) => {
            notes.push(`Boot configuration: ${errorMessage(error)}`)
          })
      )
    }

    await Promise.allSettled(jobs)

    const createdAt = new Date().toISOString()
    const manifest: SnapshotManifest = {
      format: 'vexbak/1',
      id,
      label,
      createdAt,
      contents: completedContents,
      restorePointCreated,
      notes,
      files
    }
    writeFileSync(join(folder, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
    writeFileSync(
      join(folder, 'README.txt'),
      [
        'VEX OPTI system snapshot',
        '',
        `Label: ${label}`,
        `Created: ${createdAt}`,
        '',
        'Restore this snapshot from VEX OPTI > Backup.',
        'Keep this folder intact. Export it as a .vexbak file for safekeeping.'
      ].join('\r\n'),
      'utf8'
    )

    const sizeBytes = directorySize(folder)
    const info: SnapshotInfo = {
      id,
      label,
      createdAt,
      sizeBytes,
      contents: completedContents,
      kind,
      restorePointCreated,
      notes
    }
    getDb().saveSnapshot(info, folder)
    getDb().completeRoadmapStep('restore-point')
    getDb().addLog('backup.create', `Created snapshot “${label}” with ${completedContents.length} artifacts.`, null, null)
    logger.info('snapshot.created', { id, sizeBytes, contents: completedContents.length })
    if (kind === 'scheduled') {
      const schedule = getDb().getBackupSchedule()
      getDb().setBackupSchedule({ ...schedule, lastRunAt: createdAt })
      this.enforceRetention(schedule.retention)
    }
    return info
  }

  async createAuto(label: string, kind: SnapshotInfo['kind'] = 'auto'): Promise<SnapshotInfo> {
    return await this.create(
      {
        label,
        contents: {
          restorePoint: true,
          registry: true,
          services: true,
          powerPlans: true,
          tasks: false,
          drivers: false,
          bootConfig: true
        }
      },
      kind
    )
  }

  async createExtremeSafety(label: string): Promise<SnapshotInfo> {
    return await this.create(
      {
        label,
        contents: {
          restorePoint: true,
          registry: true,
          services: true,
          powerPlans: true,
          tasks: true,
          drivers: true,
          bootConfig: true
        }
      },
      'auto'
    )
  }

  async delete(id: string): Promise<{ deleted: boolean }> {
    const snapshot = getDb().getSnapshot(id)
    if (!snapshot) throw new Error('That snapshot no longer exists.')
    try {
      if (existsSync(snapshot.path)) {
        const full = resolve(snapshot.path)
        const root = resolve(join(this.getStorageRoot()))
        if (!full.startsWith(root) && !full.startsWith(resolve(app.getPath('userData')))) {
          throw new Error('Refusing to delete a folder outside the VEX OPTI data directory.')
        }
        rmSync(full, { recursive: true, force: true })
      }
    } finally {
      getDb().deleteSnapshot(id)
    }
    getDb().addLog('backup.delete', `Deleted snapshot “${snapshot.label}”.`, null, null)
    return { deleted: true }
  }

  async exportToFile(id: string, owner: BrowserWindow | null): Promise<{ path: string | null }> {
    const snapshot = getDb().getSnapshot(id)
    if (!snapshot) throw new Error('That snapshot no longer exists.')
    if (!existsSync(snapshot.path)) throw new Error('The snapshot folder is missing from disk.')
    const options: SaveDialogOptions = {
      title: 'Export VEX OPTI backup',
      defaultPath: `VEX-OPTI-${snapshot.createdAt.slice(0, 10)}.vexbak`,
      filters: [{ name: 'VEX OPTI backup', extensions: ['vexbak'] }]
    }
    const result = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return { path: null }
    const destination = result.filePath.toLowerCase().endsWith('.vexbak')
      ? result.filePath
      : `${result.filePath}.vexbak`
    const script = `
$source = ${psQuote(join(snapshot.path, '*'))}
$destination = ${psQuote(destination)}
Compress-Archive -Path $source -DestinationPath $destination -CompressionLevel Optimal -Force
`
    await runPowerShell(script, { timeoutMs: 5 * 60_000 })
    getDb().addLog('backup.export', `Exported snapshot “${snapshot.label}” to ${basename(destination)}.`, null, null)
    return { path: destination }
  }

  async importFromFile(owner: BrowserWindow | null): Promise<SnapshotInfo | null> {
    const options: OpenDialogOptions = {
      title: 'Import VEX OPTI backup',
      properties: ['openFile'],
      filters: [{ name: 'VEX OPTI backup', extensions: ['vexbak', 'zip'] }]
    }
    const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return null
    const source = result.filePaths[0]
    if (!existsSync(source)) throw new Error('The selected backup file could not be found.')

    const newId = `import-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 6)}`
    const target = join(this.getStorageRoot(), newId)
    mkdirSync(target, { recursive: true })
    try {
      await runPowerShell(
        `Expand-Archive -LiteralPath ${psQuote(source)} -DestinationPath ${psQuote(target)} -Force`,
        { timeoutMs: 5 * 60_000 }
      )
      const manifestPath = join(target, 'manifest.json')
      if (!existsSync(manifestPath)) {
        throw new Error('This file is not a VEX OPTI snapshot (manifest missing).')
      }
      const raw = JSON.parse(readFileSync(manifestPath, 'utf8')) as Partial<SnapshotManifest>
      if (raw.format !== 'vexbak/1') throw new Error('This .vexbak version is not supported.')
      const sizeBytes = directorySize(target)
      const info: SnapshotInfo = {
        id: newId,
        label: `${typeof raw.label === 'string' ? raw.label : 'Imported snapshot'} (imported)`,
        createdAt:
          typeof raw.createdAt === 'string' && !Number.isNaN(Date.parse(raw.createdAt))
            ? raw.createdAt
            : new Date().toISOString(),
        sizeBytes,
        contents: Array.isArray(raw.contents)
          ? raw.contents.filter((entry): entry is string => typeof entry === 'string')
          : [],
        kind: 'imported',
        restorePointCreated: raw.restorePointCreated === true,
        notes: Array.isArray(raw.notes)
          ? raw.notes.filter((entry): entry is string => typeof entry === 'string')
          : ['Imported .vexbak archive.']
      }
      getDb().saveSnapshot(info, target)
      getDb().addLog('backup.import', `Imported snapshot “${info.label}” from ${basename(source)}.`, null, null)
      return info
    } catch (error) {
      rmSync(target, { recursive: true, force: true })
      throw error
    }
  }

  async restore(id: string, confirmation: string): Promise<RestoreResult> {
    if (String(confirmation ?? '').trim().toUpperCase() !== 'RESTORE') {
      throw new Error('Type RESTORE to confirm the system state restore.')
    }
    const snapshot = getDb().getSnapshot(id)
    if (!snapshot) throw new Error('That snapshot no longer exists.')
    if (!existsSync(snapshot.path)) throw new Error('The snapshot folder is missing from disk.')
    const restored: string[] = []
    const errors: string[] = []

    const registryFile = join(snapshot.path, 'registry-user.reg')
    if (existsSync(registryFile)) {
      try {
        await runPowerShell(
          `& reg.exe import ${psQuote(registryFile)} | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Registry import failed with exit code ' + $LASTEXITCODE }`,
          { timeoutMs: 2 * 60_000 }
        )
        restored.push('User registry export applied')
      } catch (error) {
        errors.push(`Registry: ${errorMessage(error)}`)
      }
    }

    const servicesFile = join(snapshot.path, 'services.json')
    if (existsSync(servicesFile)) {
      try {
        const rows = JSON.parse(readFileSync(servicesFile, 'utf8')) as {
          Name?: string
          StartType?: string
          Status?: string
        }[]
        const safeRows = rows.filter(
          (row) =>
            typeof row.Name === 'string' &&
            /^[A-Za-z0-9_.\- ]{1,120}$/.test(row.Name) &&
            ['Automatic', 'Manual', 'Disabled', 'AutomaticDelayedStart'].includes(row.StartType ?? '')
        )
        if (safeRows.length > 0) {
          const commands = safeRows
            .map((row) => {
              const startType = row.StartType === 'AutomaticDelayedStart' ? 'Automatic' : row.StartType
              return `try { Set-Service -Name ${psQuote(row.Name!)} -StartupType ${startType} -ErrorAction Stop } catch {}`
            })
            .join('\n')
          await runPowerShell(commands, { timeoutMs: 2 * 60_000 })
          restored.push(`${safeRows.length} service start types restored`)
        }
      } catch (error) {
        errors.push(`Services: ${errorMessage(error)}`)
      }
    }

    const powerFile = join(snapshot.path, 'power-plans.txt')
    if (existsSync(powerFile)) {
      try {
        const text = readFileSync(powerFile, 'utf8')
        const active = text.match(/GUID:\s*([0-9a-fA-F-]{36})/i)
        if (active) {
          await runPowerShell(
            `powercfg.exe /setactive ${psQuote(active[1])}
if ($LASTEXITCODE -ne 0) { throw 'powercfg could not activate the recorded plan.' }`,
            { timeoutMs: 20_000 }
          )
          restored.push('Recorded power plan activated')
        }
      } catch (error) {
        errors.push(`Power plan: ${errorMessage(error)}`)
      }
    }

    getDb().addLog(
      'backup.restore',
      `Restored snapshot “${snapshot.label}”. ${restored.join('; ')}${errors.length ? ` Errors: ${errors.join('; ')}` : ''}`,
      null,
      null
    )
    return { restored, errors }
  }

  getSchedule(): BackupSchedule {
    return getDb().getBackupSchedule()
  }

  setSchedule(schedule: BackupSchedule): BackupSchedule {
    if (!schedule || typeof schedule !== 'object') throw new Error('Invalid backup schedule.')
    const frequency = schedule.frequency === 'weekly' ? 'weekly' : 'daily'
    const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(schedule.time)) ? schedule.time : '03:00'
    const retention = Math.max(1, Math.min(30, Math.round(Number(schedule.retention) || 5)))
    const normalized: BackupSchedule = {
      enabled: Boolean(schedule.enabled),
      frequency,
      time,
      retention,
      lastRunAt: schedule.lastRunAt ?? getDb().getBackupSchedule().lastRunAt ?? null
    }
    getDb().setBackupSchedule(normalized)
    getDb().addLog(
      'backup.schedule',
      normalized.enabled
        ? `Scheduled ${normalized.frequency} backups at ${normalized.time}, keeping ${normalized.retention}.`
        : 'Automatic backups disabled.',
      null,
      null
    )
    this.ensureScheduler()
    return normalized
  }

  startScheduler(): void {
    this.schedulerStartedAt = Date.now()
    this.ensureScheduler()
  }

  stopScheduler(): void {
    if (this.scheduler) clearInterval(this.scheduler)
    this.scheduler = null
  }

  private ensureScheduler(): void {
    if (this.scheduler) return
    this.scheduler = setInterval(() => void this.checkSchedule(), 60_000)
    this.scheduler.unref?.()
  }

  private async checkSchedule(): Promise<void> {
    if (this.creatingScheduled) return
    const schedule = getDb().getBackupSchedule()
    if (!schedule.enabled) return
    const now = new Date()
    const [hours, minutes] = schedule.time.split(':').map((value) => Number(value))
    const todayTarget = new Date(now)
    todayTarget.setHours(hours, minutes, 0, 0)
    if (now < todayTarget) return
    if (this.schedulerStartedAt > todayTarget.getTime()) return
    const last = schedule.lastRunAt ? new Date(schedule.lastRunAt) : null
    if (last && last >= todayTarget) return
    if (last) {
      const interval = schedule.frequency === 'weekly' ? 7 * 24 * 60 * 60_000 : 24 * 60 * 60_000
      if (now.getTime() - last.getTime() < interval) return
    }
    this.creatingScheduled = true
    try {
      await this.createAuto(`Scheduled ${schedule.frequency} snapshot`, 'scheduled')
      this.enforceRetention(schedule.retention)
      logger.info('snapshot.scheduled-complete')
    } catch (error) {
      logger.error('snapshot.scheduled-failed', error)
    } finally {
      this.creatingScheduled = false
    }
  }

  private enforceRetention(retention: number): void {
    const all = getDb().listSnapshots()
    const automated = all.filter((snapshot) => snapshot.kind === 'scheduled' || snapshot.kind === 'auto')
    const stale = automated.slice(Math.max(1, retention))
    for (const snapshot of stale) {
      const stored = getDb().getSnapshot(snapshot.id)
      if (stored && existsSync(stored.path)) {
        try {
          rmSync(stored.path, { recursive: true, force: true })
        } catch {
          continue
        }
      }
      getDb().deleteSnapshot(snapshot.id)
    }
  }

  private async createRestorePoint(label: string): Promise<{ ok: boolean; message: string }> {
    const description = `VEX OPTI: ${label}`.slice(0, 100)
    const result = await runJson<{ ok: boolean; message: string; sequence?: number }>(
      `
$ok = $false
$message = ''
$sequence = $null
try {
  Checkpoint-Computer -Description ${psQuote(description)} -RestorePointType 'MODIFY_SETTINGS' -ErrorAction Stop
  $ok = $true
  $message = 'Windows restore point created.'
  $points = Get-ComputerRestorePoint -ErrorAction SilentlyContinue
  if ($points) { $sequence = ($points | Sort-Object SequenceNumber -Descending | Select-Object -First 1).SequenceNumber }
} catch {
  $message = $_.Exception.Message
}
[pscustomobject]@{ ok = $ok; message = $message; sequence = $sequence } | ConvertTo-Json -Compress
`,
      { timeoutMs: 3 * 60_000 }
    )
    return { ok: Boolean(result.ok), message: result.message || 'Windows did not confirm the restore point.' }
  }

  private async exportRegistry(folder: string): Promise<void> {
    const destination = join(folder, 'registry-user.reg')
    await runPowerShell(
      `& reg.exe export 'HKCU' ${psQuote(destination)} /y | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'reg.exe returned exit code ' + $LASTEXITCODE }`,
      { timeoutMs: 2 * 60_000 }
    )
    if (!existsSync(destination)) throw new Error('The registry export file was not created.')
  }

  private async writeServices(folder: string): Promise<void> {
    const destination = join(folder, 'services.json')
    await runPowerShell(
      `Get-Service -ErrorAction Stop |
  Select-Object Name, DisplayName, Status, StartType |
  Sort-Object Name |
  ConvertTo-Json -Compress -Depth 3 |
  Set-Content -LiteralPath ${psQuote(destination)} -Encoding UTF8`,
      { timeoutMs: 2 * 60_000 }
    )
  }

  private async writePowerPlans(folder: string): Promise<void> {
    const destination = join(folder, 'power-plans.txt')
    await runPowerShell(
      `$text = (& powercfg.exe /list | Out-String)
$text += "\`r\`nACTIVE\`r\`n"
$text += (& powercfg.exe /getactivescheme | Out-String)
Set-Content -LiteralPath ${psQuote(destination)} -Value $text -Encoding UTF8`,
      { timeoutMs: 30_000 }
    )
  }

  private async writeScheduledTasks(folder: string): Promise<void> {
    const destination = join(folder, 'scheduled-tasks.json')
    await runPowerShell(
      `Get-ScheduledTask -ErrorAction Stop |
  Select-Object TaskName, TaskPath, State |
  Sort-Object TaskPath, TaskName |
  ConvertTo-Json -Compress -Depth 3 |
  Set-Content -LiteralPath ${psQuote(destination)} -Encoding UTF8`,
      { timeoutMs: 2 * 60_000 }
    )
  }

  private async writeDrivers(folder: string): Promise<void> {
    const destination = join(folder, 'drivers.json')
    await runPowerShell(
      `Get-CimInstance -ClassName Win32_PnPSignedDriver -ErrorAction Stop |
  Select-Object DeviceName, DeviceClass, Manufacturer, DriverVersion, DriverDate, DeviceID |
  ConvertTo-Json -Compress -Depth 3 |
  Set-Content -LiteralPath ${psQuote(destination)} -Encoding UTF8`,
      { timeoutMs: 2 * 60_000 }
    )
  }

  private async writeBootConfig(folder: string): Promise<void> {
    const destination = join(folder, 'boot-config.txt')
    await runPowerShell(
      `$text = ''
try { $text = (& bcdedit.exe /enum | Out-String) } catch { $text = 'bcdedit unavailable: ' + $_.Exception.Message }
Set-Content -LiteralPath ${psQuote(destination)} -Value $text -Encoding UTF8
if (-not (Test-Path -LiteralPath ${psQuote(destination)})) { throw 'Boot configuration dump was not written.' }`,
      { timeoutMs: 30_000 }
    )
  }
}

function validateLabel(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Give this backup a name.')
  const label = value.trim().replace(/\s+/g, ' ')
  if (label.length < 1) throw new Error('Give this backup a name.')
  return label.slice(0, 80)
}

function validateContents(value: unknown): SnapshotContents {
  if (!value || typeof value !== 'object') throw new Error('Choose at least one item to back up.')
  const input = value as Record<string, unknown>
  const result = {} as SnapshotContents
  let count = 0
  for (const key of CONTENT_KEYS) {
    const enabled = input[key] === true
    result[key] = enabled
    if (enabled) count++
  }
  if (count === 0) throw new Error('Choose at least one item to back up.')
  return result
}

function directorySize(path: string): number {
  let total = 0
  if (!existsSync(path)) return 0
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = join(path, entry.name)
    if (entry.isDirectory()) total += directorySize(child)
    else if (entry.isFile()) {
      try {
        total += statSync(child).size
      } catch {
        // A locked file should not make the whole snapshot unreadable.
      }
    }
  }
  return total
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function copySnapshotForTest(source: string, target: string): void {
  cpSync(source, target, { recursive: true })
}

export const snapshots = new SnapshotService()
