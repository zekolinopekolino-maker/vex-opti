import type { DebloatPreviewItem, DebloatResult } from '../../shared/types'
import { getDb } from '../db'
import { logger } from '../logger'
import { psQuote, runJson, runPowerShell } from '../powershell/runner'
import { snapshots } from './snapshot'

interface BloatApp {
  key: string
  name: string
  packages: string[]
  description: string
}

const BLOAT_APPS: BloatApp[] = [
  { key: 'xbox', name: 'Xbox Console Companion', packages: ['Microsoft.XboxApp'], description: 'Legacy Xbox companion app' },
  {
    key: 'xbox-game-bar',
    name: 'Xbox Game Bar',
    packages: ['Microsoft.XboxGamingOverlay'],
    description: 'Overlay, capture and social panel'
  },
  {
    key: 'solitaire',
    name: 'Microsoft Solitaire Collection',
    packages: ['Microsoft.MicrosoftSolitaireCollection'],
    description: 'Bundled card game suite'
  },
  { key: 'news', name: 'Bing News', packages: ['Microsoft.BingNews'], description: 'News feed and widgets' },
  { key: 'weather', name: 'Bing Weather', packages: ['Microsoft.BingWeather'], description: 'Weather app and live tile' },
  { key: 'get-help', name: 'Get Help', packages: ['Microsoft.GetHelp'], description: 'Support surface' },
  { key: 'tips', name: 'Tips', packages: ['Microsoft.Getstarted'], description: 'Windows tips and suggestions' },
  {
    key: 'feedback',
    name: 'Feedback Hub',
    packages: ['Microsoft.WindowsFeedbackHub'],
    description: 'Insider feedback client'
  },
  { key: 'maps', name: 'Windows Maps', packages: ['Microsoft.WindowsMaps'], description: 'Offline maps client' },
  { key: 'people', name: 'People', packages: ['Microsoft.People'], description: 'Contact aggregation app' },
  { key: 'skype', name: 'Skype', packages: ['Microsoft.SkypeApp'], description: 'Preinstalled Skype client' },
  { key: 'clipchamp', name: 'Clipchamp', packages: ['Clipchamp.Clipchamp'], description: 'Preinstalled video editor' },
  { key: 'phone-link', name: 'Phone Link', packages: ['Microsoft.YourPhone'], description: 'Android/iPhone pairing client' },
  { key: 'office-hub', name: 'Microsoft Office Hub', packages: ['Microsoft.MicrosoftOfficeHub'], description: 'Office launch surface' },
  {
    key: 'power-automate',
    name: 'Power Automate',
    packages: ['Microsoft.PowerAutomateDesktop'],
    description: 'Desktop flow automation'
  },
  {
    key: 'mixed-reality',
    name: 'Mixed Reality Portal',
    packages: ['Microsoft.MixedReality.Portal'],
    description: 'Headset portal'
  },
  { key: '3d-viewer', name: '3D Viewer', packages: ['Microsoft.Microsoft3DViewer'], description: '3D model viewer' }
]

const APP_MAP = new Map(BLOAT_APPS.map((app) => [app.key, app]))

interface AppxUndo {
  version: 1
  kind: 'appx'
  apps: string[]
}

export class DebloatService {
  async preview(): Promise<DebloatPreviewItem[]> {
    const targetLines = BLOAT_APPS.map(
      (app) =>
        `[pscustomobject]@{ Key = ${psQuote(app.key)}; Names = @(${app.packages
          .map((pkg) => psQuote(pkg))
          .join(', ')}) }`
    ).join(',\n')
    const script = `
$targets = @(
${targetLines}
)
$installed = Get-AppxPackage -ErrorAction SilentlyContinue
$found = @()
foreach ($target in $targets) {
  foreach ($name in $target.Names) {
    $app = $installed | Where-Object { $_.Name -eq $name -or $_.Name -like ($name + '_*') } | Select-Object -First 1
    if ($app) {
      $found += [pscustomobject]@{ Id = $target.Key; Name = $app.Name }
      break
    }
  }
}
ConvertTo-Json -InputObject @($found) -Compress -Depth 3
`
    const result = await runJson<{ Id: string; Name: string }[] | { Id: string; Name: string } | null>(script, {
      timeoutMs: 60_000
    })
    const rows = Array.isArray(result) ? result : result ? [result] : []
    return rows
      .filter((row) => APP_MAP.has(row.Id))
      .map((row) => {
        const app = APP_MAP.get(row.Id)!
        return { id: app.key, name: app.name, packageName: row.Name }
      })
  }

  async apply(ids: string[], confirmation: string): Promise<DebloatResult> {
    if (String(confirmation ?? '').trim().toUpperCase() !== 'DEBLOAT') {
      throw new Error('Type DEBLOAT to confirm app removal.')
    }
    if (!Array.isArray(ids) || ids.length === 0) throw new Error('Select at least one app to remove.')
    const unique = [...new Set(ids.filter((id): id is string => typeof id === 'string'))]
    if (unique.length === 0 || unique.length > BLOAT_APPS.length) throw new Error('Unknown app selection.')
    for (const id of unique) {
      if (!APP_MAP.has(id)) throw new Error('Unknown app selected.')
    }

    await snapshots.createExtremeSafety('Before app debloat')

    const removed: string[] = []
    const failed: { name: string; error: string }[] = []
    const undoApps: string[] = []

    for (const id of unique) {
      const app = APP_MAP.get(id)!
      const packageList = app.packages.map((pkg) => psQuote(pkg)).join(', ')
      const script = `
$targets = @(${packageList})
$target = $null
foreach ($name in $targets) {
  $target = Get-AppxPackage -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq $name -or $_.Name -like ($name + '_*') } | Select-Object -First 1
  if ($target) { break }
}
if (-not $target) { throw 'The app is not installed for this user.' }
$packageName = $target.PackageFullName
$appName = $target.Name
Remove-AppxPackage -Package $packageName -ErrorAction Stop
try {
  $prov = Get-AppxProvisionedPackage -Online -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -eq $appName } | Select-Object -First 1
  if ($prov) { Remove-AppxProvisionedPackage -Online -PackageName $prov.PackageName -ErrorAction SilentlyContinue | Out-Null }
} catch {}
[pscustomobject]@{ removed = $appName } | ConvertTo-Json -Compress
`
      try {
        await runPowerShell(script, { timeoutMs: 2 * 60_000 })
        removed.push(app.name)
        undoApps.push(id)
      } catch (error) {
        failed.push({ name: app.name, error: error instanceof Error ? error.message : String(error) })
      }
    }

    if (removed.length > 0) {
      const undo: AppxUndo = { version: 1, kind: 'appx', apps: undoApps }
      getDb().addLog('appx.debloat', `Removed ${removed.join(', ')}.`, undo, 'Extreme')
      getDb().completeRoadmapStep('debloat')
    }
    logger.info('debloat.finished', { removed: removed.length, failed: failed.length })
    return { removed, failed }
  }

  async revertAll(): Promise<{ reverted: number; failed: number }> {
    const logs = getDb().listLogs(500).filter((log) => log.action === 'appx.debloat' && log.undoAvailable)
    let reverted = 0
    let failed = 0
    for (const log of logs) {
      try {
        await this.revertLog(log.id)
        reverted++
      } catch (error) {
        failed++
        logger.warn('debloat.revert-failed', { id: log.id, error })
      }
    }
    return { reverted, failed }
  }

  async revertLog(id: number): Promise<{ reverted: string }> {
    const log = getDb().getLog(id)
    if (!log || log.action !== 'appx.debloat') throw new Error('That entry is not a debloat action.')
    if (log.reverted) throw new Error('Those apps have already been restored.')
    if (!log.undo || typeof log.undo !== 'object') throw new Error('No undo data for this app removal.')
    const undo = log.undo as AppxUndo
    if (!Array.isArray(undo.apps)) throw new Error('No app list stored for this removal.')
    const restored: string[] = []
    for (const id of undo.apps) {
      const app = APP_MAP.get(id)
      if (!app) continue
      const packages = app.packages.map((pkg) => psQuote(pkg)).join(', ')
      const script = `
$targets = @(${packages})
$result = $null
foreach ($name in $targets) {
  $candidate = Get-AppxPackage -AllUsers -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq $name -or $_.Name -like ($name + '_*') } | Select-Object -First 1
  if ($candidate) {
    try {
      Add-AppxPackage -Register (Join-Path $candidate.InstallLocation 'AppxManifest.xml') -DisableDevelopmentMode -ErrorAction Stop
      $result = $candidate.Name
      break
    } catch {}
  }
}
if (-not $result) {
  $provisioned = Get-AppxProvisionedPackage -Online -ErrorAction SilentlyContinue | Where-Object { $name = $_; $targets | Where-Object { $name.DisplayName -like ($_ + '*') } } | Select-Object -First 1
  if ($provisioned) {
    Add-AppxProvisionedPackage -Online -PackagePath $provisioned.PackageName -SkipLicense -ErrorAction Stop | Out-Null
    $result = 'provisioned'
  }
}
if (-not $result) { throw 'The app payload is no longer present. Reinstall it from the Microsoft Store.' }
$result
`
      try {
        await runPowerShell(script, { timeoutMs: 2 * 60_000 })
        restored.push(app.name)
      } catch (error) {
        throw new Error(`${app.name}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    getDb().markLogReverted(id)
    getDb().addLog('appx.restore', `Restored ${restored.join(', ')}.`, null, null)
    return { reverted: restored.join(', ') }
  }
}

export const debloat = new DebloatService()
