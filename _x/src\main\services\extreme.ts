import type { ExtremeItem } from '../../shared/types'
import { getDb } from '../db'
import { logger } from '../logger'
import { psQuote, runJson, runPowerShell } from '../powershell/runner'
import { snapshots } from './snapshot'

type ExtremeItemId = ExtremeItem['id']

interface ServiceDefinition {
  name: string
  displayName: string
  defaultStart: 'Automatic' | 'Manual'
}

const SERVICE_DEFINITIONS: ServiceDefinition[] = [
  { name: 'DiagTrack', displayName: 'Connected User Experiences and Telemetry', defaultStart: 'Automatic' },
  { name: 'RetailDemo', displayName: 'Retail demo mode', defaultStart: 'Manual' },
  { name: 'MapsBroker', displayName: 'Downloaded Maps Manager', defaultStart: 'Automatic' },
  { name: 'RemoteRegistry', displayName: 'Remote Registry', defaultStart: 'Manual' },
  { name: 'WMPNetworkSvc', displayName: 'Windows Media Player Network Sharing', defaultStart: 'Manual' },
  { name: 'PhoneSvc', displayName: 'Phone Service', defaultStart: 'Manual' },
  { name: 'dmwappushservice', displayName: 'Device Management WAP Push', defaultStart: 'Manual' },
  { name: 'XblAuthManager', displayName: 'Xbox Live Auth Manager', defaultStart: 'Manual' },
  { name: 'XblGameSave', displayName: 'Xbox Live Game Save', defaultStart: 'Manual' },
  { name: 'XboxNetApiSvc', displayName: 'Xbox Live Networking Service', defaultStart: 'Manual' },
  { name: 'WSearch', displayName: 'Windows Search', defaultStart: 'Automatic' }
]

const SERVICE_MAP = new Map(SERVICE_DEFINITIONS.map((service) => [service.name, service]))

interface ExtremeUndo {
  version: 1
  domain: 'extreme'
  action: 'item' | 'service'
  item?: ExtremeItemId
  serviceName?: string
  previousTimeout?: number | null
  previousFastStartup?: number | null
  previousHvci?: number | null
  previousLaunchType?: string | null
  previousExcludeDrivers?: number | null
  previousExcludeExisted?: boolean
  previousSearchOrder?: number | null
  previousSearchExisted?: boolean
  previousStartType?: string
  serviceWasRunning?: boolean
}

interface RawExtremeState {
  bootTimeout: string | null
  fastStartup: string | null
  hvci: string | null
  launchType: string | null
  excludeDrivers: string | null
  searchOrder: string | null
  services: ServiceRaw[]
}

interface ServiceRaw {
  Name: string
  DisplayName: string
  Status: string
  StartType: string
}

const EXTREME_ITEMS: Omit<ExtremeItem, 'applied' | 'before' | 'after'>[] = [
  {
    id: 'boot-timeout',
    name: 'Boot manager timeout',
    mechanism: 'Shortens the Windows Boot Manager menu wait from its current value to 3 seconds.',
    requiresReboot: false,
    requiresAdmin: true,
    warning: 'A shorter boot menu makes recovery keys harder to reach during startup.'
  },
  {
    id: 'fast-startup',
    name: 'Fast startup',
    mechanism: 'Disables hybrid shutdown so every boot initializes drivers and hardware from a clean state.',
    requiresReboot: true,
    requiresAdmin: true,
    warning: 'Cold boots will take longer. Dual-boot systems may lose access to other operating systems if Fast Boot was relied upon.'
  },
  {
    id: 'hvci',
    name: 'VBS / HVCI protection',
    mechanism: 'Disables Hypervisor-Enforced Code Integrity and the hypervisor launch entry. This removes a kernel security boundary.',
    requiresReboot: true,
    requiresAdmin: true,
    warning: 'Disabling memory integrity materially weakens Windows security. Only use this for controlled benchmarking.'
  },
  {
    id: 'driver-updates',
    name: 'Automatic driver updates',
    mechanism: 'Excludes drivers from Windows Update quality updates and changes the driver search order.',
    requiresReboot: false,
    requiresAdmin: true,
    warning: 'Security and stability fixes delivered through Windows Update drivers will no longer install automatically.'
  }
]

export class ExtremeService {
  private unlocked = false
  private unlockedAt: string | null = null
  private safetySnapshotId: string | null = null

  async state(): Promise<{
    unlocked: boolean
    unlockedAt: string | null
    safetySnapshotId: string | null
    items: ExtremeItem[]
    services: { name: string; displayName: string; status: string; startType: string }[]
  }> {
    const raw = await this.readRaw()
    const items = EXTREME_ITEMS.map((item) => {
      const applied = this.isExtremeApplied(item.id, raw)
      return {
        ...item,
        applied,
        before: this.beforeLabel(item.id, raw),
        after: this.afterLabel(item.id)
      }
    })
    return {
      unlocked: this.unlocked,
      unlockedAt: this.unlockedAt,
      safetySnapshotId: this.safetySnapshotId,
      items,
      services: raw.services.map((service) => ({
        name: service.Name,
        displayName: service.DisplayName,
        status: service.Status,
        startType: service.StartType
      }))
    }
  }

  async unlock(confirmation: string): Promise<Awaited<ReturnType<ExtremeService['state']>>> {
    if (String(confirmation ?? '').trim().toUpperCase() !== 'EXTREME') {
      throw new Error('Type EXTREME to enter the restricted workspace.')
    }
    if (this.unlocked) return await this.state()
    const snapshot = await snapshots.createExtremeSafety('Extreme Mode entry')
    this.unlocked = true
    this.unlockedAt = new Date().toISOString()
    this.safetySnapshotId = snapshot.id
    getDb().addLog(
      'extreme.unlock',
      `Entered Extreme Mode with safety snapshot ${snapshot.id}.`,
      null,
      'Extreme'
    )
    logger.warn('extreme.unlocked', { snapshot: snapshot.id })
    return await this.state()
  }

  async setItem(itemId: ExtremeItemId, enabled: boolean, confirmation: string): Promise<ExtremeItem[]> {
    this.requireUnlocked()
    if (String(confirmation ?? '').trim().toUpperCase() !== 'EXTREME') {
      throw new Error('Type EXTREME to confirm this change.')
    }
    if (!EXTREME_ITEMS.some((item) => item.id === itemId)) throw new Error('Unknown Extreme Mode item.')
    const current = await this.readRaw()
    const undo = this.buildUndo(itemId, current)
    if (enabled) await this.applyItem(itemId)
    else await this.revertItem(undo)
    getDb().addLog(
      `extreme.item:${itemId}`,
      `${enabled ? 'Applied' : 'Reverted'} Extreme Mode change: ${
        EXTREME_ITEMS.find((item) => item.id === itemId)?.name
      }.`,
      undo,
      'Extreme'
    )
    logger.warn('extreme.item', { itemId, enabled })
    const state = await this.state()
    return state.items
  }

  async setService(
    serviceName: string,
    disabled: boolean,
    confirmation: string
  ): Promise<{ name: string; displayName: string; status: string; startType: string }[]> {
    this.requireUnlocked()
    if (String(confirmation ?? '').trim().toUpperCase() !== 'EXTREME') {
      throw new Error('Type EXTREME to confirm this service change.')
    }
    const definition = SERVICE_MAP.get(serviceName)
    if (!definition) throw new Error('That service is not in the Extreme Mode allowlist.')
    const raw = await this.readRaw()
    const service = raw.services.find((entry) => entry.Name === serviceName)
    if (!service) throw new Error('That service is not installed.')
    const undo: ExtremeUndo = {
      version: 1,
      domain: 'extreme',
      action: 'service',
      serviceName,
      previousStartType: service.StartType,
      serviceWasRunning: service.Status === 'Running'
    }
    if (disabled) {
      await runPowerShell(
        `Stop-Service -Name ${psQuote(serviceName)} -Force -ErrorAction SilentlyContinue
Set-Service -Name ${psQuote(serviceName)} -StartupType Disabled -ErrorAction Stop`,
        { timeoutMs: 60_000 }
      )
    } else {
      await runPowerShell(
        `Set-Service -Name ${psQuote(serviceName)} -StartupType ${definition.defaultStart} -ErrorAction Stop
if (${undo.serviceWasRunning ? '$true' : '$false'}) { Start-Service -Name ${psQuote(serviceName)} -ErrorAction SilentlyContinue }`,
        { timeoutMs: 60_000 }
      )
    }
    getDb().addLog(
      'extreme.service',
      `${disabled ? 'Disabled' : 'Re-enabled'} service ${definition.displayName} (${serviceName}).`,
      undo,
      'Extreme'
    )
    if (disabled) getDb().completeRoadmapStep('services')
    const state = await this.state()
    return state.services
  }

  async revertLog(id: number): Promise<{ reverted: string }> {
    const log = getDb().getLog(id)
    if (!log) throw new Error('That activity entry no longer exists.')
    if (log.reverted) throw new Error('That change has already been reverted.')
    if (!log.action.startsWith('extreme.') || !log.undo || typeof log.undo !== 'object') {
      throw new Error('That activity entry has no stored undo record.')
    }
    if (!this.unlocked) throw new Error('Unlock Extreme Mode before reverting this change.')
    const undo = log.undo as ExtremeUndo
    if (undo.domain !== 'extreme') throw new Error('That undo record is not an Extreme Mode change.')
    if (undo.action === 'item') await this.revertItem(undo)
    else if (undo.action === 'service' && undo.serviceName) {
      const safeStart = ['Automatic', 'Manual', 'Disabled'].includes(undo.previousStartType ?? '')
        ? undo.previousStartType!
        : 'Manual'
      await runPowerShell(
        `Set-Service -Name ${psQuote(undo.serviceName)} -StartupType ${safeStart} -ErrorAction Stop
if (${undo.serviceWasRunning ? '$true' : '$false'}) { Start-Service -Name ${psQuote(undo.serviceName)} -ErrorAction SilentlyContinue }`,
        { timeoutMs: 60_000 }
      )
    }
    getDb().markLogReverted(id)
    getDb().addLog('extreme.revert', `Reverted: ${log.detail}`, null, null)
    return { reverted: log.detail }
  }

  async revertAll(): Promise<{ reverted: number; failed: number }> {
    const logs = getDb()
      .listLogs(500)
      .filter((log) => log.action.startsWith('extreme.') && log.undoAvailable)
    let reverted = 0
    let failed = 0
    for (const log of logs) {
      try {
        const entry = getDb().getLog(log.id)
        if (!entry?.undo || typeof entry.undo !== 'object') continue
        const undo = entry.undo as ExtremeUndo
        if (undo.domain !== 'extreme') continue
        if (undo.action === 'item') await this.revertItem(undo)
        else if (undo.action === 'service' && undo.serviceName) {
          const safeStart = ['Automatic', 'Manual', 'Disabled'].includes(undo.previousStartType ?? '')
            ? undo.previousStartType!
            : 'Manual'
          await runPowerShell(
            `Set-Service -Name ${psQuote(undo.serviceName)} -StartupType ${safeStart} -ErrorAction Stop
if (${undo.serviceWasRunning ? '$true' : '$false'}) { Start-Service -Name ${psQuote(undo.serviceName)} -ErrorAction SilentlyContinue }`,
            { timeoutMs: 60_000 }
          )
        }
        getDb().markLogReverted(log.id)
        reverted++
      } catch (error) {
        failed++
        logger.warn('extreme.revert-failed', { id: log.id, error })
      }
    }
    this.unlocked = false
    this.unlockedAt = null
    this.safetySnapshotId = null
    return { reverted, failed }
  }

  private requireUnlocked(): void {
    if (!this.unlocked || !this.safetySnapshotId) {
      throw new Error('Unlock Extreme Mode and create a safety snapshot first.')
    }
  }

  private async applyItem(itemId: ExtremeItemId): Promise<void> {
    if (itemId === 'boot-timeout') {
      await runPowerShell(
        `$output = (& bcdedit.exe /timeout 3 2>&1 | Out-String)
if ($LASTEXITCODE -ne 0) { throw $output }`,
        { timeoutMs: 30_000, elevatedHint: true } as never
      )
      return
    }
    if (itemId === 'fast-startup') {
      await runPowerShell(
        `$path = 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power'
if (-not (Test-Path -LiteralPath $path)) { New-Item -Path $path -Force | Out-Null }
New-ItemProperty -LiteralPath $path -Name 'HiberbootEnabled' -Value 0 -PropertyType DWord -Force | Out-Null`,
        { timeoutMs: 30_000 }
      )
      return
    }
    if (itemId === 'hvci') {
      await runPowerShell(
        `$output = (& bcdedit.exe /set hypervisorlaunchtype off 2>&1 | Out-String)
if ($LASTEXITCODE -ne 0) { throw $output }
$path = 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\DeviceGuard\\Scenarios\\HypervisorEnforcedCodeIntegrity'
if (-not (Test-Path -LiteralPath $path)) { New-Item -Path $path -Force | Out-Null }
New-ItemProperty -LiteralPath $path -Name 'Enabled' -Value 0 -PropertyType DWord -Force | Out-Null`,
        { timeoutMs: 30_000 }
      )
      return
    }
    if (itemId === 'driver-updates') {
      await runPowerShell(
        `$wu = 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsUpdate'
if (-not (Test-Path -LiteralPath $wu)) { New-Item -Path $wu -Force | Out-Null }
New-ItemProperty -LiteralPath $wu -Name 'ExcludeWUDriversInQualityUpdate' -Value 1 -PropertyType DWord -Force | Out-Null
$ds = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\DriverSearching'
if (-not (Test-Path -LiteralPath $ds)) { New-Item -Path $ds -Force | Out-Null }
New-ItemProperty -LiteralPath $ds -Name 'SearchOrderConfig' -Value 0 -PropertyType DWord -Force | Out-Null`,
        { timeoutMs: 30_000 }
      )
    }
  }

  private async revertItem(undo: ExtremeUndo): Promise<void> {
    if (undo.action !== 'item') return
    if (undo.item === 'boot-timeout') {
      const timeout =
        typeof undo.previousTimeout === 'number' && undo.previousTimeout >= 0 && undo.previousTimeout <= 999
          ? undo.previousTimeout
          : 30
      await runPowerShell(
        `$output = (& bcdedit.exe /timeout ${timeout} 2>&1 | Out-String)
if ($LASTEXITCODE -ne 0) { throw $output }`,
        { timeoutMs: 30_000 }
      )
      return
    }
    if (undo.item === 'fast-startup') {
      const value =
        typeof undo.previousFastStartup === 'number' && [0, 1].includes(undo.previousFastStartup)
          ? undo.previousFastStartup
          : 1
      await runPowerShell(
        `New-ItemProperty -LiteralPath 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power' -Name 'HiberbootEnabled' -Value ${value} -PropertyType DWord -Force | Out-Null`,
        { timeoutMs: 30_000 }
      )
      return
    }
    if (undo.item === 'hvci') {
      const hvci =
        typeof undo.previousHvci === 'number' && [0, 1].includes(undo.previousHvci) ? undo.previousHvci : 1
      const launch = ['auto', 'off'].includes(undo.previousLaunchType ?? '') ? undo.previousLaunchType : 'auto'
      await runPowerShell(
        `$output = (& bcdedit.exe /set hypervisorlaunchtype ${launch} 2>&1 | Out-String)
if ($LASTEXITCODE -ne 0) { throw $output }
New-ItemProperty -LiteralPath 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\DeviceGuard\\Scenarios\\HypervisorEnforcedCodeIntegrity' -Name 'Enabled' -Value ${hvci} -PropertyType DWord -Force | Out-Null`,
        { timeoutMs: 30_000 }
      )
      return
    }
    if (undo.item === 'driver-updates') {
      if (undo.previousExcludeExisted) {
        const value =
          typeof undo.previousExcludeDrivers === 'number' && undo.previousExcludeDrivers >= 0
            ? undo.previousExcludeDrivers
            : 0
        await runPowerShell(
          `New-ItemProperty -LiteralPath 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsUpdate' -Name 'ExcludeWUDriversInQualityUpdate' -Value ${value} -PropertyType DWord -Force | Out-Null`,
          { timeoutMs: 30_000 }
        )
      } else {
        await runPowerShell(
          `Remove-ItemProperty -LiteralPath 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsUpdate' -Name 'ExcludeWUDriversInQualityUpdate' -Force -ErrorAction SilentlyContinue`,
          { timeoutMs: 30_000 }
        )
      }
      if (undo.previousSearchExisted) {
        const value =
          typeof undo.previousSearchOrder === 'number' && undo.previousSearchOrder >= 0
            ? undo.previousSearchOrder
            : 1
        await runPowerShell(
          `New-ItemProperty -LiteralPath 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\DriverSearching' -Name 'SearchOrderConfig' -Value ${value} -PropertyType DWord -Force | Out-Null`,
          { timeoutMs: 30_000 }
        )
      } else {
        await runPowerShell(
          `Remove-ItemProperty -LiteralPath 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\DriverSearching' -Name 'SearchOrderConfig' -Force -ErrorAction SilentlyContinue`,
          { timeoutMs: 30_000 }
        )
      }
    }
  }

  private async readRaw(): Promise<RawExtremeState> {
    const serviceNames = SERVICE_DEFINITIONS.map((service) => psQuote(service.name)).join(', ')
    const script = `
$result = [ordered]@{
  bootTimeout = $null
  fastStartup = $null
  hvci = $null
  launchType = $null
  excludeDrivers = $null
  searchOrder = $null
  services = @()
}
try {
  $bcd = (& bcdedit.exe /enum '{bootmgr}' 2>&1 | Out-String)
  if ($bcd -match 'timeout\\s+(\\d+)') { $result.bootTimeout = $matches[1] }
} catch {}
try {
  $result.fastStartup = [string](Get-ItemProperty -LiteralPath 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power' -Name 'HiberbootEnabled' -ErrorAction Stop).HiberbootEnabled
} catch {}
try {
  $result.hvci = [string](Get-ItemProperty -LiteralPath 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\DeviceGuard\\Scenarios\\HypervisorEnforcedCodeIntegrity' -Name 'Enabled' -ErrorAction Stop).Enabled
} catch {}
try {
  $bcdCurrent = (& bcdedit.exe /enum '{current}' 2>&1 | Out-String)
  if ($bcdCurrent -match 'hypervisorlaunchtype\\s+(\\w+)') { $result.launchType = $matches[1] }
} catch {}
try {
  $result.excludeDrivers = [string](Get-ItemProperty -LiteralPath 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsUpdate' -Name 'ExcludeWUDriversInQualityUpdate' -ErrorAction Stop).ExcludeWUDriversInQualityUpdate
} catch {}
try {
  $result.searchOrder = [string](Get-ItemProperty -LiteralPath 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\DriverSearching' -Name 'SearchOrderConfig' -ErrorAction Stop).SearchOrderConfig
} catch {}
try {
  $result.services = @(Get-Service -Name @(${serviceNames}) -ErrorAction SilentlyContinue | ForEach-Object {
    [pscustomobject]@{
      Name = $_.Name
      DisplayName = $_.DisplayName
      Status = [string]$_.Status
      StartType = [string]$_.StartType
    }
  })
} catch {}
$result | ConvertTo-Json -Compress -Depth 5
`
    try {
      const raw = await runJson<RawExtremeState>(script, { timeoutMs: 45_000 })
      return {
        ...raw,
        services: Array.isArray(raw.services) ? raw.services : raw.services ? [raw.services] : []
      }
    } catch (error) {
      logger.warn('extreme.read-failed', error)
      return {
        bootTimeout: null,
        fastStartup: null,
        hvci: null,
        launchType: null,
        excludeDrivers: null,
        searchOrder: null,
        services: []
      }
    }
  }

  private isExtremeApplied(item: ExtremeItemId, raw: RawExtremeState): boolean {
    if (item === 'boot-timeout') return raw.bootTimeout !== null && Number(raw.bootTimeout) <= 3
    if (item === 'fast-startup') return raw.fastStartup === '0'
    if (item === 'hvci') return raw.hvci === '0'
    if (item === 'driver-updates') return raw.excludeDrivers === '1' || raw.searchOrder === '0'
    return false
  }

  private beforeLabel(item: ExtremeItemId, raw: RawExtremeState): string {
    if (item === 'boot-timeout') return raw.bootTimeout !== null ? `${raw.bootTimeout} seconds` : 'Unknown'
    if (item === 'fast-startup') return raw.fastStartup === '0' ? 'Disabled' : 'Enabled'
    if (item === 'hvci') {
      if (raw.hvci === null) return 'Not exposed'
      return raw.hvci === '0' ? 'Disabled' : 'Enabled'
    }
    return raw.excludeDrivers === '1' || raw.searchOrder === '0' ? 'Blocked' : 'Automatic'
  }

  private afterLabel(item: ExtremeItemId): string {
    if (item === 'boot-timeout') return '3 seconds'
    if (item === 'fast-startup') return 'Disabled'
    if (item === 'hvci') return 'Disabled (reboot required)'
    return 'Blocked by policy'
  }

  private buildUndo(item: ExtremeItemId, raw: RawExtremeState): ExtremeUndo {
    const base: ExtremeUndo = { version: 1, domain: 'extreme', action: 'item', item }
    if (item === 'boot-timeout') {
      const parsed = raw.bootTimeout === null ? null : Number(raw.bootTimeout)
      return { ...base, previousTimeout: Number.isFinite(parsed) ? parsed : null }
    }
    if (item === 'fast-startup') {
      return {
        ...base,
        previousFastStartup: raw.fastStartup === '0' ? 0 : raw.fastStartup === '1' ? 1 : null
      }
    }
    if (item === 'hvci') {
      return {
        ...base,
        previousHvci: raw.hvci === '0' ? 0 : raw.hvci === '1' ? 1 : null,
        previousLaunchType: raw.launchType && ['auto', 'off'].includes(raw.launchType) ? raw.launchType : null
      }
    }
    return {
      ...base,
      previousExcludeDrivers: raw.excludeDrivers === null ? null : Number(raw.excludeDrivers),
      previousExcludeExisted: raw.excludeDrivers !== null,
      previousSearchOrder: raw.searchOrder === null ? null : Number(raw.searchOrder),
      previousSearchExisted: raw.searchOrder !== null
    }
  }
}

export const extreme = new ExtremeService()
