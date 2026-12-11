import type {
  LogEntry,
  OptimizationApplyResult,
  OptimizationCard,
  OptimizationGroup,
  OptimizationPreview,
  ProfileId,
  Risk
} from '../../shared/types'
import { getDb } from '../db'
import { logger } from '../logger'
import { psQuote, runJson, runPowerShell } from '../powershell/runner'
import { snapshots } from './snapshot'

type RegistryValueType = 'DWord' | 'String'

interface BaseDefinition {
  id: string
  group: OptimizationGroup
  name: string
  mechanism: string
  risk: Risk
  measured: boolean
  requiresAdmin: boolean
  requiresReboot: boolean
}

interface RegistryDefinition extends BaseDefinition {
  kind: 'registry'
  path: string
  displayPath: string
  property: string
  valueType: RegistryValueType
  optimizedValue: string | number
  defaultValue: string | number
  labels?: Record<string, string>
  defaultLabel?: string
}

interface ServiceDefinition extends BaseDefinition {
  kind: 'service'
  serviceName: string
  optimizedStart: string
  defaultStart: string
}

interface FsutilDefinition extends BaseDefinition {
  kind: 'fsutil'
  behavior: 'disable8dot3' | 'disablelastaccess' | 'DisableDeleteNotify'
  optimizedValue: number
  defaultValue: number
}

type Definition = RegistryDefinition | ServiceDefinition | FsutilDefinition

interface OptUndo {
  version: 1
  id: string
  registryExisted?: boolean
  previousRaw?: string | null
  servicePreviousStart?: string
  serviceWasRunning?: boolean
  fsutilPrevious?: number | null
}

const DEFINITIONS: Definition[] = [
  {
    id: 'memory-priority',
    group: 'Memory',
    name: 'Foreground scheduler bias',
    mechanism: 'Raises Win32PrioritySeparation so the active window receives longer CPU quanta.',
    risk: 'Safe',
    measured: true,
    requiresAdmin: true,
    requiresReboot: false,
    kind: 'registry',
    path: 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\PriorityControl',
    displayPath: 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\PriorityControl',
    property: 'Win32PrioritySeparation',
    valueType: 'DWord',
    optimizedValue: 38,
    defaultValue: 2,
    labels: { '38': 'Foreground priority (38)', '2': 'Windows default (2)' },
    defaultLabel: 'Windows default (2)'
  },
  {
    id: 'memory-sysmain',
    group: 'Memory',
    name: 'SysMain prefetching',
    mechanism: 'Stops the SysMain service so background prefetch does not compete for disk and memory.',
    risk: 'Moderate',
    measured: true,
    requiresAdmin: true,
    requiresReboot: false,
    kind: 'service',
    serviceName: 'SysMain',
    optimizedStart: 'Disabled',
    defaultStart: 'Automatic'
  },
  {
    id: 'cpu-power-throttling',
    group: 'CPU',
    name: 'Power throttling',
    mechanism: 'Disables Windows power throttling for foreground processes, preventing power-based downclocking.',
    risk: 'Safe',
    measured: true,
    requiresAdmin: true,
    requiresReboot: true,
    kind: 'registry',
    path: 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Power\\PowerThrottling',
    displayPath: 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Power\\PowerThrottling',
    property: 'PowerThrottlingOff',
    valueType: 'DWord',
    optimizedValue: 1,
    defaultValue: 0,
    labels: { '1': 'Disabled', '0': 'Enabled' },
    defaultLabel: 'Enabled'
  },
  {
    id: 'gpu-hags',
    group: 'GPU',
    name: 'Hardware GPU scheduling',
    mechanism: 'Enables Hardware Accelerated GPU Scheduling so frame submission is handled by the GPU scheduler.',
    risk: 'Moderate',
    measured: true,
    requiresAdmin: true,
    requiresReboot: true,
    kind: 'registry',
    path: 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers',
    displayPath: 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers',
    property: 'HwSchMode',
    valueType: 'DWord',
    optimizedValue: 2,
    defaultValue: 1,
    labels: { '2': 'Hardware scheduling on', '1': 'Hardware scheduling off' },
    defaultLabel: 'Hardware scheduling off'
  },
  {
    id: 'gpu-game-dvr',
    group: 'GPU',
    name: 'Xbox Game DVR',
    mechanism: 'Turns off background game capture, removing the encoder workload from the graphics pipeline.',
    risk: 'Safe',
    measured: true,
    requiresAdmin: false,
    requiresReboot: false,
    kind: 'registry',
    path: 'HKCU:\\System\\GameConfigStore',
    displayPath: 'HKCU\\System\\GameConfigStore',
    property: 'GameDVR_Enabled',
    valueType: 'DWord',
    optimizedValue: 0,
    defaultValue: 1,
    labels: { '0': 'Disabled', '1': 'Enabled' },
    defaultLabel: 'Enabled'
  },
  {
    id: 'latency-system-responsiveness',
    group: 'Latency',
    name: 'Multimedia scheduler reserve',
    mechanism: 'Lowers the multimedia reservation from 20% to 10% so foreground threads can use more CPU time.',
    risk: 'Safe',
    measured: true,
    requiresAdmin: true,
    requiresReboot: false,
    kind: 'registry',
    path: 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile',
    displayPath: 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile',
    property: 'SystemResponsiveness',
    valueType: 'DWord',
    optimizedValue: 10,
    defaultValue: 20,
    labels: { '10': '10% reserved', '20': '20% reserved' },
    defaultLabel: 'Windows managed'
  },
  {
    id: 'latency-network-throttling',
    group: 'Latency',
    name: 'Network throttling index',
    mechanism: 'Removes the Windows multimedia network throttle that can add pacing delay to games.',
    risk: 'Safe',
    measured: true,
    requiresAdmin: true,
    requiresReboot: false,
    kind: 'registry',
    path: 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile',
    displayPath: 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile',
    property: 'NetworkThrottlingIndex',
    valueType: 'DWord',
    optimizedValue: 4294967295,
    defaultValue: 10,
    labels: { '4294967295': 'Off (0xffffffff)', '10': 'Windows default (10)' },
    defaultLabel: 'Windows default (10)'
  },
  {
    id: 'windows-animations',
    group: 'Windows',
    name: 'Window animations',
    mechanism: 'Disables minimize and maximize animation timing in the desktop window manager.',
    risk: 'Safe',
    measured: true,
    requiresAdmin: false,
    requiresReboot: false,
    kind: 'registry',
    path: 'HKCU:\\Control Panel\\Desktop\\WindowMetrics',
    displayPath: 'HKCU\\Control Panel\\Desktop\\WindowMetrics',
    property: 'MinAnimate',
    valueType: 'String',
    optimizedValue: '0',
    defaultValue: '1',
    labels: { '0': 'Off', '1': 'On' },
    defaultLabel: 'On'
  },
  {
    id: 'windows-transparency',
    group: 'Windows',
    name: 'Window transparency',
    mechanism: 'Disables the acrylic and transparency compositing pass across the Windows shell.',
    risk: 'Safe',
    measured: true,
    requiresAdmin: false,
    requiresReboot: false,
    kind: 'registry',
    path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize',
    displayPath: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize',
    property: 'EnableTransparency',
    valueType: 'DWord',
    optimizedValue: 0,
    defaultValue: 1,
    labels: { '0': 'Disabled', '1': 'Enabled' },
    defaultLabel: 'Enabled'
  },
  {
    id: 'windows-telemetry',
    group: 'Windows',
    name: 'Diagnostic telemetry',
    mechanism: 'Sets the Windows diagnostic data policy to the lowest telemetry tier.',
    risk: 'Moderate',
    measured: true,
    requiresAdmin: true,
    requiresReboot: false,
    kind: 'registry',
    path: 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection',
    displayPath: 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection',
    property: 'AllowTelemetry',
    valueType: 'DWord',
    optimizedValue: 0,
    defaultValue: 1,
    labels: { '0': 'Security only', '1': 'Basic', '2': 'Enhanced', '3': 'Full' },
    defaultLabel: 'Not configured'
  },
  {
    id: 'windows-hvci',
    group: 'Windows',
    name: 'Memory integrity (HVCI)',
    mechanism: 'Disables the hypervisor-protected code integrity scenario. This weakens kernel security and requires a reboot.',
    risk: 'Extreme',
    measured: false,
    requiresAdmin: true,
    requiresReboot: true,
    kind: 'registry',
    path: 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\DeviceGuard\\Scenarios\\HypervisorEnforcedCodeIntegrity',
    displayPath: 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\DeviceGuard\\Scenarios\\HypervisorEnforcedCodeIntegrity',
    property: 'Enabled',
    valueType: 'DWord',
    optimizedValue: 0,
    defaultValue: 1,
    labels: { '0': 'Disabled', '1': 'Enabled' },
    defaultLabel: 'Enabled'
  },
  {
    id: 'network-max-connections',
    group: 'Network',
    name: 'Per-server connections',
    mechanism: 'Raises the WinINet per-server connection limit from 2 to 16 for parallel browser requests.',
    risk: 'Safe',
    measured: false,
    requiresAdmin: false,
    requiresReboot: false,
    kind: 'registry',
    path: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
    displayPath: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
    property: 'MaxConnectionsPerServer',
    valueType: 'DWord',
    optimizedValue: 16,
    defaultValue: 2,
    labels: { '16': '16 per server', '2': '2 per server' },
    defaultLabel: '2 per server'
  },
  {
    id: 'storage-trim',
    group: 'Storage',
    name: 'SSD TRIM',
    mechanism: 'Ensures the NTFS delete notification is enabled so SSDs receive TRIM after file deletion.',
    risk: 'Safe',
    measured: true,
    requiresAdmin: true,
    requiresReboot: false,
    kind: 'fsutil',
    behavior: 'DisableDeleteNotify',
    optimizedValue: 0,
    defaultValue: 0
  },
  {
    id: 'storage-8dot3',
    group: 'Storage',
    name: 'Short 8.3 filenames',
    mechanism: 'Disables legacy 8.3 filename creation to reduce metadata writes on every new file.',
    risk: 'Moderate',
    measured: false,
    requiresAdmin: true,
    requiresReboot: true,
    kind: 'fsutil',
    behavior: 'disable8dot3',
    optimizedValue: 1,
    defaultValue: 0
  },
  {
    id: 'storage-last-access',
    group: 'Storage',
    name: 'Last access timestamps',
    mechanism: 'Stops NTFS writing an access timestamp every time a file is read.',
    risk: 'Moderate',
    measured: true,
    requiresAdmin: true,
    requiresReboot: false,
    kind: 'fsutil',
    behavior: 'disablelastaccess',
    optimizedValue: 1,
    defaultValue: 2
  }
]

const DEFINITION_MAP = new Map(DEFINITIONS.map((definition) => [definition.id, definition]))

export const PROFILE_IDS: Record<ProfileId, string[]> = {
  balanced: [
    'gpu-game-dvr',
    'windows-animations',
    'windows-transparency',
    'network-max-connections',
    'storage-trim',
    'latency-system-responsiveness'
  ],
  performance: [
    'gpu-game-dvr',
    'windows-animations',
    'windows-transparency',
    'network-max-connections',
    'storage-trim',
    'latency-system-responsiveness',
    'memory-priority',
    'memory-sysmain',
    'cpu-power-throttling',
    'gpu-hags',
    'latency-network-throttling',
    'storage-last-access'
  ],
  aggressive: DEFINITIONS.filter((definition) => definition.risk !== 'Extreme').map(
    (definition) => definition.id
  )
}

type RawStateMap = Record<string, string | null>

interface ServiceStateParsed {
  startType: string
  status: string
}

export class OptimizationService {
  private readInFlight: Promise<RawStateMap> | null = null

  async catalog(): Promise<OptimizationCard[]> {
    const raw = await this.readStates()
    return DEFINITIONS.map((definition) => this.toCard(definition, raw))
  }

  async preview(ids: string[]): Promise<OptimizationPreview[]> {
    const unique = validateIds(ids)
    const raw = await this.readStates()
    return unique.map((id) => {
      const definition = DEFINITION_MAP.get(id)!
      const before = this.currentLabel(definition, raw[id] ?? null)
      const after = this.targetLabel(definition)
      const apply = buildApplyCommand(definition)
      const undo = this.buildUndoDescription(definition, raw[id] ?? null)
      return {
        id,
        group: definition.group,
        name: definition.name,
        risk: definition.risk,
        before,
        after,
        command: apply.display,
        undo,
        requiresAdmin: definition.requiresAdmin,
        requiresReboot: definition.requiresReboot
      }
    })
  }

  async apply(ids: string[], confirmation?: string): Promise<OptimizationApplyResult> {
    const unique = validateIds(ids)
    const previews = await this.preview(unique)
    const hasExtreme = previews.some((preview) => preview.risk === 'Extreme')
    if (hasExtreme && String(confirmation ?? '').trim().toUpperCase() !== 'EXTREME') {
      throw new Error('Type EXTREME to confirm the security-sensitive changes.')
    }
    let snapshotId: string | null = null
    if (hasExtreme) {
      const snapshot = await snapshots.createExtremeSafety('Before extreme optimizations')
      snapshotId = snapshot.id
    }

    const raw = await this.readStates()
    const applied: string[] = []
    const failed: { id: string; name: string; error: string }[] = []

    for (const id of unique) {
      const definition = DEFINITION_MAP.get(id)!
      const previousRaw = raw[id] ?? null
      try {
        const apply = buildApplyCommand(definition)
        await runPowerShell(apply.script, { timeoutMs: apply.timeoutMs })
        const undo = this.buildUndo(definition, previousRaw)
        getDb().addLog(
          `optimization.apply:${definition.id}`,
          `${definition.name}: ${this.currentLabel(definition, previousRaw)} → ${this.targetLabel(definition)}`,
          undo,
          definition.risk
        )
        applied.push(definition.id)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        logger.warn('optimization.apply-failed', { id, message })
        failed.push({ id, name: definition.name, error: message })
      }
    }

    if (applied.length > 0) {
      getDb().completeRoadmapStep('optimizations')
    }
    return { applied, failed, snapshotId }
  }

  getProfile(): ProfileId {
    const raw = getDb().getSetting('selectedProfile')
    return raw === 'performance' || raw === 'aggressive' || raw === 'balanced' ? raw : 'balanced'
  }

  setProfile(profile: ProfileId): ProfileId {
    if (!['balanced', 'performance', 'aggressive'].includes(profile)) {
      throw new Error('Unknown optimization profile.')
    }
    getDb().setSetting('selectedProfile', profile)
    return profile
  }

  profileIds(profile: ProfileId): string[] {
    const valid = profile === 'performance' || profile === 'aggressive' ? profile : 'balanced'
    return [...PROFILE_IDS[valid]]
  }

  getLogUndo(id: number): OptUndo | null {
    const log = getDb().getLog(id)
    if (!log || !log.undo || typeof log.undo !== 'object') return null
    const undo = log.undo as Partial<OptUndo>
    if (undo.version !== 1 || typeof undo.id !== 'string' || !DEFINITION_MAP.has(undo.id)) return null
    return undo as OptUndo
  }

  async revertLog(id: number): Promise<{ reverted: string }> {
    const log = getDb().getLog(id)
    if (!log) throw new Error('That activity entry no longer exists.')
    if (log.reverted) throw new Error('That change has already been reverted.')
    if (!log.action.startsWith('optimization.apply:')) {
      throw new Error('That activity entry is not a reversible optimization.')
    }
    const undo = this.getLogUndo(id)
    if (!undo) throw new Error('This change did not store a usable undo record.')
    const definition = DEFINITION_MAP.get(undo.id)!
    const script = buildUndoScript(definition, undo)
    await runPowerShell(script, { timeoutMs: 60_000 })
    getDb().markLogReverted(id)
    getDb().addLog('optimization.revert', `Reverted ${definition.name}.`, null, null)
    return { reverted: definition.name }
  }

  async revertAll(): Promise<{ reverted: number; failed: LogEntry[] }> {
    const logs = getDb()
      .listLogs(500)
      .filter((log) => log.action.startsWith('optimization.apply:') && !log.reverted)
    let reverted = 0
    const failed: LogEntry[] = []
    for (const log of logs) {
      try {
        await this.revertLog(log.id)
        reverted++
      } catch (error) {
        logger.warn('optimization.revert-failed', { id: log.id, error })
        failed.push(log)
      }
    }
    if (reverted > 0) {
      getDb().addLog('optimization.revert-all', `Reverted ${reverted} optimization changes.`, null, null)
    }
    return { reverted, failed }
  }

  private async readStates(): Promise<RawStateMap> {
    if (!this.readInFlight) {
      this.readInFlight = this.executeRead().finally(() => {
        this.readInFlight = null
      })
    }
    return await this.readInFlight
  }

  private async executeRead(): Promise<RawStateMap> {
    const lines = DEFINITIONS.map((definition) => {
      if (definition.kind === 'registry') {
        return `try {
  $v = (Get-ItemProperty -LiteralPath ${psQuote(definition.path)} -Name ${psQuote(definition.property)} -ErrorAction Stop).${definition.property}
  $out[${psQuote(definition.id)}] = [string]$v
} catch { $out[${psQuote(definition.id)}] = $null }`
      }
      if (definition.kind === 'service') {
        return `try {
  $s = Get-Service -Name ${psQuote(definition.serviceName)} -ErrorAction Stop
  $out[${psQuote(definition.id)}] = [string]$s.StartType + '|' + [string]$s.Status
} catch { $out[${psQuote(definition.id)}] = $null }`
      }
      return `try {
  $cmdOutput = (& fsutil.exe behavior query ${definition.behavior} 2>&1 | Out-String)
  $out[${psQuote(definition.id)}] = $cmdOutput.Trim()
} catch { $out[${psQuote(definition.id)}] = $null }`
    })
    const script = `$out = [ordered]@{}\n${lines.join('\n')}\n$out | ConvertTo-Json -Compress`
    try {
      return await runJson<RawStateMap>(script, { timeoutMs: 45_000 })
    } catch (error) {
      logger.warn('optimization.read-states-failed', error)
      return Object.fromEntries(DEFINITIONS.map((definition) => [definition.id, null]))
    }
  }

  private toCard(definition: Definition, raw: RawStateMap): OptimizationCard {
    const value = raw[definition.id] ?? null
    return {
      id: definition.id,
      group: definition.group,
      name: definition.name,
      mechanism: definition.mechanism,
      risk: definition.risk,
      measured: definition.measured,
      enabled: isEnabled(definition, value),
      current: this.currentLabel(definition, value),
      target: this.targetLabel(definition),
      requiresAdmin: definition.requiresAdmin,
      requiresReboot: definition.requiresReboot
    }
  }

  private currentLabel(definition: Definition, raw: string | null): string {
    if (definition.kind === 'registry') {
      if (raw === null) return definition.defaultLabel ?? 'Not configured'
      return definition.labels?.[raw] ?? raw
    }
    if (definition.kind === 'service') {
      if (raw === null) return 'Service not found'
      const parsed = parseServiceState(raw)
      return `${parsed.startType} · ${parsed.status}`
    }
    if (raw === null) return 'Unavailable'
    const value = parseFsutilValue(definition.behavior, raw)
    if (definition.behavior === 'DisableDeleteNotify') {
      return value === 0 ? 'TRIM enabled' : value === 1 ? 'TRIM disabled' : 'Unknown'
    }
    if (definition.behavior === 'disable8dot3') {
      if (value === 1) return '8.3 names disabled'
      if (value === 0) return '8.3 names enabled'
      return 'Per-volume policy'
    }
    if (value === 1) return 'Updates disabled'
    if (value === 2) return 'Updates enabled'
    if (value === 3) return 'Updates disabled (managed)'
    return 'User managed'
  }

  private targetLabel(definition: Definition): string {
    if (definition.kind === 'registry') {
      return definition.labels?.[String(definition.optimizedValue)] ?? String(definition.optimizedValue)
    }
    if (definition.kind === 'service') return 'Disabled · Stopped'
    if (definition.behavior === 'DisableDeleteNotify') return 'TRIM enabled'
    if (definition.behavior === 'disable8dot3') return '8.3 names disabled'
    return 'Updates disabled'
  }

  private buildUndo(definition: Definition, raw: string | null): OptUndo {
    if (definition.kind === 'registry') {
      return {
        version: 1,
        id: definition.id,
        registryExisted: raw !== null,
        previousRaw: raw
      }
    }
    if (definition.kind === 'service') {
      if (raw === null) return { version: 1, id: definition.id, servicePreviousStart: definition.defaultStart }
      const parsed = parseServiceState(raw)
      return {
        version: 1,
        id: definition.id,
        servicePreviousStart: parsed.startType,
        serviceWasRunning: parsed.status === 'Running'
      }
    }
    return {
      version: 1,
      id: definition.id,
      fsutilPrevious: parseFsutilValue(definition.behavior, raw)
    }
  }

  private buildUndoDescription(definition: Definition, raw: string | null): string {
    if (definition.kind === 'registry') {
      if (raw === null) {
        return `Remove ${definition.property} from ${definition.displayPath}`
      }
      return `Set ${definition.property} back to ${raw}`
    }
    if (definition.kind === 'service') return `Restore service start type and running state`
    return `Restore the previous fsutil behavior value`
  }
}

function validateIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) throw new Error('Select at least one optimization.')
  const unique = [...new Set(ids)]
  if (unique.length === 0) throw new Error('Select at least one optimization.')
  if (unique.length > 64) throw new Error('Too many optimizations selected.')
  for (const id of unique) {
    if (typeof id !== 'string' || !DEFINITION_MAP.has(id)) throw new Error('Unknown optimization selected.')
  }
  return unique as string[]
}

function parseServiceState(raw: string): ServiceStateParsed {
  const [startType, status] = raw.split('|')
  return { startType: startType || 'Unknown', status: status || 'Unknown' }
}

function parseFsutilValue(behavior: FsutilDefinition['behavior'], raw: string | null): number | null {
  if (!raw) return null
  const patterns: Record<FsutilDefinition['behavior'], RegExp> = {
    DisableDeleteNotify: /(?:DisableDeleteNotify|NTFS\s+DisableDeleteNotify)\s*=\s*(\d+)/i,
    disable8dot3: /(?:NtfsDisable8dot3NameCreation|8dot3\w*)\s*(?:=|:)\s*(\d+)/i,
    disablelastaccess: /(?:NtfsDisableLastAccessUpdate|lastaccess\w*)\s*(?:=|:)\s*(\d+)/i
  }
  const match = raw.match(patterns[behavior])
  if (match) return Number(match[1])
  const lastMatches = [...raw.matchAll(/(\d+)\s*$/gm)]
  return lastMatches.length ? Number(lastMatches[lastMatches.length - 1][1]) : null
}

function isEnabled(definition: Definition, raw: string | null): boolean {
  if (raw === null) return false
  if (definition.kind === 'registry') {
    return canonicalRegistry(raw) === canonicalRegistry(String(definition.optimizedValue))
  }
  if (definition.kind === 'service') {
    return parseServiceState(raw).startType === definition.optimizedStart
  }
  const value = parseFsutilValue(definition.behavior, raw)
  if (definition.behavior === 'disablelastaccess') {
    return value === 1 || value === 3
  }
  return value === definition.optimizedValue
}

function canonicalRegistry(value: string): string {
  const lowered = value.trim().toLowerCase()
  if (lowered === 'true') return '1'
  if (lowered === 'false') return '0'
  if (/^\d+$/.test(lowered)) return String(Number(lowered))
  if (/^0x[0-9a-f]+$/.test(lowered)) return String(parseInt(lowered, 16))
  return lowered
}

function buildApplyCommand(definition: Definition): { script: string; display: string; timeoutMs: number } {
  if (definition.kind === 'registry') {
    const valueLiteral =
      definition.valueType === 'String' ? psQuote(String(definition.optimizedValue)) : String(definition.optimizedValue)
    const script = `$path = ${psQuote(definition.path)}
if (-not (Test-Path -LiteralPath $path)) { New-Item -Path $path -Force | Out-Null }
New-ItemProperty -LiteralPath $path -Name ${psQuote(definition.property)} -Value ${valueLiteral} -PropertyType ${definition.valueType} -Force | Out-Null`
    const display = `Set-ItemProperty -Path '${definition.path}' -Name '${definition.property}' -Value ${valueLiteral} -Type ${definition.valueType}`
    return { script, display, timeoutMs: 30_000 }
  }
  if (definition.kind === 'service') {
    const script = `$svc = Get-Service -Name ${psQuote(definition.serviceName)} -ErrorAction Stop
Stop-Service -Name $svc.Name -Force -ErrorAction SilentlyContinue
Set-Service -Name $svc.Name -StartupType ${definition.optimizedStart} -ErrorAction Stop`
    const display = `Stop-Service '${definition.serviceName}' -Force; Set-Service '${definition.serviceName}' -StartupType ${definition.optimizedStart}`
    return { script, display, timeoutMs: 60_000 }
  }
  const script = `$output = (& fsutil.exe behavior set ${definition.behavior} ${definition.optimizedValue} 2>&1 | Out-String)
if ($LASTEXITCODE -ne 0) { throw $output }
if (-not $output) { throw 'fsutil did not confirm the change.' }`
  return {
    script,
    display: `fsutil behavior set ${definition.behavior} ${definition.optimizedValue}`,
    timeoutMs: 30_000
  }
}

function buildUndoScript(definition: Definition, undo: OptUndo): string {
  if (definition.kind === 'registry') {
    const valueType = definition.valueType
    if (undo.registryExisted === false) {
      return `Remove-ItemProperty -LiteralPath ${psQuote(definition.path)} -Name ${psQuote(definition.property)} -Force -ErrorAction SilentlyContinue`
    }
    const raw = undo.previousRaw ?? String(definition.defaultValue)
    if (valueType === 'DWord') {
      const parsed = Number(raw)
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 0xffffffff) {
        throw new Error('The stored registry value is not a valid DWORD.')
      }
      return `New-ItemProperty -LiteralPath ${psQuote(definition.path)} -Name ${psQuote(definition.property)} -Value ${parsed} -PropertyType DWord -Force | Out-Null`
    }
    return `New-ItemProperty -LiteralPath ${psQuote(definition.path)} -Name ${psQuote(definition.property)} -Value ${psQuote(
      String(raw).slice(0, 256)
    )} -PropertyType String -Force | Out-Null`
  }
  if (definition.kind === 'service') {
    const start = undo.servicePreviousStart
    if (!start || !['Automatic', 'Manual', 'Disabled'].includes(start)) {
      throw new Error('The stored service state is not valid.')
    }
    return `Set-Service -Name ${psQuote(definition.serviceName)} -StartupType ${start} -ErrorAction Stop
$svc = Get-Service -Name ${psQuote(definition.serviceName)} -ErrorAction SilentlyContinue
if ($svc -and ${undo.serviceWasRunning ? '$true' : '$false'}) { Start-Service -Name ${psQuote(definition.serviceName)} -ErrorAction SilentlyContinue }`
  }
  const previous = undo.fsutilPrevious
  if (previous === undefined || previous === null) {
    throw new Error('The previous fsutil value is missing.')
  }
  const valid =
    definition.behavior === 'disablelastaccess'
      ? [0, 1, 2, 3].includes(previous)
      : definition.behavior === 'disable8dot3'
        ? [0, 1, 2, 3].includes(previous)
        : [0, 1].includes(previous)
  if (!valid) throw new Error('The stored fsutil value is not valid.')
  return `$output = (& fsutil.exe behavior set ${definition.behavior} ${previous} 2>&1 | Out-String)
if ($LASTEXITCODE -ne 0) { throw $output }`
}

export const optimizations = new OptimizationService()
