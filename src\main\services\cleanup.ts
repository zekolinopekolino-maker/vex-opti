import type {
  CleanupCategory,
  CleanupCategoryId,
  CleanupResult,
  CleanupScan
} from '../../shared/types'
import { getDb } from '../db'
import { logger } from '../logger'
import { isElevated, runJson, runPowerShell } from '../powershell/runner'

interface CategoryDefinition {
  id: CleanupCategoryId
  name: string
  description: string
  safe: boolean
  requiresAdmin: boolean
  paths: string[]
}

const CATEGORIES: CategoryDefinition[] = [
  {
    id: 'user-temp',
    name: 'Temporary files',
    description: 'Per-user temp files and stale installer payloads in %TEMP%.',
    safe: true,
    requiresAdmin: false,
    paths: ['$env:TEMP']
  },
  {
    id: 'windows-temp',
    name: 'Windows temp',
    description: 'Machine-wide scratch files left behind by Windows setup and services.',
    safe: true,
    requiresAdmin: true,
    paths: ['$env:WINDIR\\Temp']
  },
  {
    id: 'update-cache',
    name: 'Windows Update cache',
    description: 'Downloaded update packages. Windows will fetch them again when needed.',
    safe: false,
    requiresAdmin: true,
    paths: ['$env:WINDIR\\SoftwareDistribution\\Download']
  },
  {
    id: 'shader-cache',
    name: 'Shader caches',
    description: 'DirectX and GPU shader caches. Games rebuild these on first launch.',
    safe: true,
    requiresAdmin: false,
    paths: [
      '$env:LOCALAPPDATA\\D3DSCache',
      '$env:LOCALAPPDATA\\NVIDIA\\DXCache',
      '$env:LOCALAPPDATA\\NVIDIA\\GLCache',
      '$env:LOCALAPPDATA\\AMD\\DxCache',
      '$env:LOCALAPPDATA\\AMD\\GLCache'
    ]
  },
  {
    id: 'crash-dumps',
    name: 'Crash dumps',
    description: 'Minidumps and application crash reports stored for diagnostics.',
    safe: true,
    requiresAdmin: true,
    paths: ['$env:LOCALAPPDATA\\CrashDumps', '$env:WINDIR\\Minidump', '$env:WINDIR\\LiveKernelReports']
  },
  {
    id: 'windows-logs',
    name: 'Windows logs',
    description: 'Setup, servicing and component logs. Active logs are skipped automatically.',
    safe: true,
    requiresAdmin: true,
    paths: ['$env:WINDIR\\Logs']
  },
  {
    id: 'browser-cache',
    name: 'Browser caches',
    description: 'Chromium and Firefox disk caches only. History, passwords and documents stay untouched.',
    safe: true,
    requiresAdmin: false,
    paths: [
      '$env:LOCALAPPDATA\\Google\\Chrome\\User Data\\*\\Cache\\Cache_Data',
      '$env:LOCALAPPDATA\\Google\\Chrome\\User Data\\*\\Code Cache',
      '$env:LOCALAPPDATA\\Google\\Chrome\\User Data\\*\\GPUCache',
      '$env:LOCALAPPDATA\\Microsoft\\Edge\\User Data\\*\\Cache\\Cache_Data',
      '$env:LOCALAPPDATA\\Microsoft\\Edge\\User Data\\*\\Code Cache',
      '$env:LOCALAPPDATA\\Microsoft\\Edge\\User Data\\*\\GPUCache',
      '$env:LOCALAPPDATA\\BraveSoftware\\Brave-Browser\\User Data\\*\\Cache\\Cache_Data',
      '$env:LOCALAPPDATA\\Mozilla\\Firefox\\Profiles\\*\\cache2'
    ]
  },
  {
    id: 'old-installers',
    name: 'Old installers',
    description: 'EXE, MSI and MSIX installers older than 30 days in Downloads. Never selected by default.',
    safe: false,
    requiresAdmin: false,
    paths: []
  }
]

const CATEGORY_MAP = new Map(CATEGORIES.map((category) => [category.id, category]))

interface RawCategorySize {
  Id: CleanupCategoryId
  Bytes: number
  Items: number
}

interface RawCleanupResult {
  id: CleanupCategoryId
  freed: number
  before: number
}

const SCAN_HELPERS = `
function Get-SafeFiles {
  param([string]$Id, [string[]]$Paths)
  if ($Id -eq 'old-installers') {
    $downloads = Join-Path $env:USERPROFILE 'Downloads'
    if (Test-Path -LiteralPath $downloads) {
      return @(Get-ChildItem -LiteralPath $downloads -File -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.Extension -in '.exe', '.msi', '.msix' -and $_.LastWriteTime -lt (Get-Date).AddDays(-30) })
    }
    return @()
  }
  $files = @()
  foreach ($path in $Paths) {
    try {
      if ($path -match '[*?]') {
        $files += @(Get-ChildItem -Path $path -File -Recurse -Force -ErrorAction SilentlyContinue)
      } elseif (Test-Path -LiteralPath $path) {
        $files += @(Get-ChildItem -LiteralPath $path -File -Recurse -Force -ErrorAction SilentlyContinue)
      }
    } catch {}
  }
  return $files
}
`

export class CleanupService {
  private scanInFlight: Promise<CleanupScan> | null = null

  async scan(): Promise<CleanupScan> {
    if (!this.scanInFlight) {
      this.scanInFlight = this.executeScan().finally(() => {
        this.scanInFlight = null
      })
    }
    return await this.scanInFlight
  }

  getCachedScan(): CleanupScan | null {
    return getDb().getJsonSetting<CleanupScan | null>('cleanupCache', null)
  }

  async execute(ids: CleanupCategoryId[]): Promise<CleanupResult> {
    if (!Array.isArray(ids) || ids.length === 0) throw new Error('Select at least one cleanup category.')
    const unique = [...new Set(ids)]
    if (unique.length > CATEGORIES.length) throw new Error('Unknown cleanup selection.')
    for (const id of unique) {
      if (!CATEGORY_MAP.has(id as CleanupCategoryId)) throw new Error('Unknown cleanup category.')
    }

    const elevated = await isElevated()
    const skipped: { id: string; reason: string }[] = []
    const runnable: CategoryDefinition[] = []
    for (const id of unique) {
      const category = CATEGORY_MAP.get(id as CleanupCategoryId)!
      if (category.requiresAdmin && !elevated) {
        skipped.push({
          id: category.id,
          reason: 'Requires administrator rights. Restart VEX OPTI as administrator.'
        })
      } else {
        runnable.push(category)
      }
    }
    if (runnable.length === 0) {
      return { freedBytes: 0, removed: [], skipped }
    }

    const defs = runnable.map((category) => ({
      Id: category.id,
      Paths: category.paths
    }))
    const script = `
${SCAN_HELPERS}
$defs = @(
${defs.map((def) => `  [pscustomobject]@{ Id = '${def.Id}'; Paths = @(${def.Paths.map((p) => `"${p}"`).join(', ')}) }`).join(',\n')}
)
$results = @()
foreach ($def in $defs) {
  $before = @(Get-SafeFiles -Id $def.Id -Paths $def.Paths)
  $beforeBytes = [double](($before | Measure-Object -Property Length -Sum).Sum)
  if ($beforeBytes -eq $null) { $beforeBytes = 0 }
  if ($def.Id -eq 'old-installers') {
    foreach ($file in $before) {
      try { Remove-Item -LiteralPath $file.FullName -Force -ErrorAction Stop } catch {}
    }
  } else {
    foreach ($path in $def.Paths) {
      try {
        if ($path -match '[*?]') {
          $matches = @(Get-ChildItem -Path $path -Force -ErrorAction SilentlyContinue)
          foreach ($match in $matches) {
            Remove-Item -LiteralPath $match.FullName -Recurse -Force -ErrorAction SilentlyContinue
          }
        } elseif (Test-Path -LiteralPath $path) {
          $children = @(Get-ChildItem -LiteralPath $path -Force -ErrorAction SilentlyContinue)
          foreach ($child in $children) {
            Remove-Item -LiteralPath $child.FullName -Recurse -Force -ErrorAction SilentlyContinue
          }
        }
      } catch {}
    }
  }
  $after = @(Get-SafeFiles -Id $def.Id -Paths $def.Paths)
  $afterBytes = [double](($after | Measure-Object -Property Length -Sum).Sum)
  if ($afterBytes -eq $null) { $afterBytes = 0 }
  $results += [pscustomobject]@{ id = $def.Id; freed = [math]::Max(0, $beforeBytes - $afterBytes); before = $beforeBytes }
}
$results | ConvertTo-Json -Compress -Depth 3
`
    let raw: RawCleanupResult[]
    try {
      raw = await normalizeArray<RawCleanupResult>(await runJson<RawCleanupResult[] | RawCleanupResult>(script, {
        timeoutMs: 5 * 60_000
      }))
    } catch (error) {
      logger.error('cleanup.execute-failed', error)
      throw error
    }

    const removed: string[] = []
    let freedBytes = 0
    for (const result of raw) {
      if (CATEGORY_MAP.has(result.id)) {
        removed.push(result.id)
        freedBytes += Math.max(0, Math.round(result.freed || 0))
        getDb().addLog(
          `cleanup.run:${result.id}`,
          `Cleaned ${CATEGORY_MAP.get(result.id)!.name}: ${formatBytes(result.freed || 0)} freed.`,
          null,
          null
        )
      }
    }
    if (freedBytes > 0) {
      getDb().completeRoadmapStep('cleanup')
    }
    getDb().setSetting('cleanupCache', 'null')
    logger.info('cleanup.finished', { freedBytes, categories: removed.length })
    return { freedBytes, removed, skipped }
  }

  private async executeScan(): Promise<CleanupScan> {
    const defLines = CATEGORIES.map(
      (category) =>
        `  [pscustomobject]@{ Id = '${category.id}'; Paths = @(${category.paths
          .map((path) => `"${path}"`)
          .join(', ')}) }`
    ).join(',\n')
    const script = `
${SCAN_HELPERS}
$defs = @(
${defLines}
)
$rows = @()
foreach ($def in $defs) {
  $files = @(Get-SafeFiles -Id $def.Id -Paths $def.Paths)
  $bytes = [double](($files | Measure-Object -Property Length -Sum).Sum)
  if ($bytes -eq $null) { $bytes = 0 }
  $rows += [pscustomobject]@{ Id = $def.Id; Bytes = [math]::Round($bytes); Items = @($files).Count }
}
$rows | ConvertTo-Json -Compress -Depth 3
`
    let raw: RawCategorySize[]
    try {
      raw = normalizeArray<RawCategorySize>(
        await runJson<RawCategorySize[] | RawCategorySize>(script, { timeoutMs: 8 * 60_000 })
      )
    } catch (error) {
      logger.error('cleanup.scan-failed', error)
      throw error
    }
    const categories: CleanupCategory[] = CATEGORIES.map((definition) => {
      const match = raw.find((row) => row.Id === definition.id)
      return {
        id: definition.id,
        name: definition.name,
        description: definition.description,
        sizeBytes: Math.max(0, Math.round(Number(match?.Bytes) || 0)),
        itemCount: Math.max(0, Math.round(Number(match?.Items) || 0)),
        safe: definition.safe,
        requiresAdmin: definition.requiresAdmin
      }
    })
    const totalBytes = categories.reduce((sum, category) => sum + category.sizeBytes, 0)
    const scan: CleanupScan = {
      categories,
      totalBytes,
      scannedAt: new Date().toISOString()
    }
    getDb().setJsonSetting('cleanupCache', scan)
    return scan
  }
}

function normalizeArray<T>(value: T[] | T | null): T[] {
  if (!value) return []
  return Array.isArray(value) ? value : [value]
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${Math.round(bytes)} B`
}

export const cleanup = new CleanupService()

export function cleanupCategoryIds(): CleanupCategoryId[] {
  return CATEGORIES.map((category) => category.id)
}
