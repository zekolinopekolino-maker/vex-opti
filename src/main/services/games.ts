import { shell } from 'electron'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { DetectedGame, GameProfile } from '../../shared/types'
import { getDb } from '../db'
import { logger } from '../logger'
import { runJson, runPowerShell } from '../powershell/runner'
import { gameMode } from './gameMode'

interface RegistryGameRow {
  DisplayName: string
  DisplayIcon: string | null
  InstallLocation: string | null
  Publisher: string | null
}

const EXCLUDED_DIRS = new Set([
  'redist',
  'redistributables',
  'directx',
  'vcredist',
  'support',
  'installers',
  'installer',
  'docs',
  'documentation',
  'easyanticheat',
  'battleye',
  'tools',
  'editor',
  'crashreportclient',
  'engine'
])

const EXCLUDED_EXE = /(unins|uninstall|setup|installer|crash|report|eac|be|redist|vc_redist|dxsetup|easyanticheat|battleye|updater|update)/i
const NON_GAME_NAME =
  /(runtime|redistributable|sdk|driver|update|launcher|anticheat|visual c\+\+|directx|\.net|edge|webview|office|bonjour|support assistant|dependency|amd|nvidia|intel|realtek|apple|google|adobe|ableton|antares|fabfilter|focusrite|valhalla|slate digital|capcut|cmake|copilot|crystaldisk|discord|latencymon|malwarebytes|mechvibes|obs studio|ollama|opencode|optivex|python|qbittorrent|redragon|retrac|\bgit\b|\bsteam\b|riot client|riot vanguard|tiktok|visual studio|build tools|msbuild|winrar|chrome|onedrive|photos|\bbun\b)/i
const NON_GAME_EXE =
  /(unins|setup|install|service|helper|update|crash|report|python|chrome|copilot|discord|obs64|qbittorrent|winrar|7z|latmon|malwarebytes|mechvibes|opencode|\bbun\b)/i

export class GamesService {
  private cache: { at: number; games: DetectedGame[] } | null = null

  async list(force = false): Promise<DetectedGame[]> {
    if (!force && this.cache && Date.now() - this.cache.at < 60_000) return this.cache.games
    const games: DetectedGame[] = []
    try {
      games.push(...(await this.scanSteam()))
    } catch (error) {
      logger.warn('games.steam-scan-failed', error)
    }
    try {
      games.push(...this.scanEpic())
    } catch (error) {
      logger.warn('games.epic-scan-failed', error)
    }
    try {
      games.push(...(await this.scanRegistry()))
    } catch (error) {
      logger.warn('games.registry-scan-failed', error)
    }
    const deduped: DetectedGame[] = []
    const seen = new Set<string>()
    for (const game of games) {
      const key = `${game.name.toLowerCase()}|${game.installDir.toLowerCase()}`
      if (seen.has(key) || !game.name.trim()) continue
      seen.add(key)
      deduped.push({ ...game, profile: getDb().getGameProfile(game.id) })
    }
    deduped.sort((a, b) => {
      const sourceWeight = (source: DetectedGame['source']) => (source === 'steam' || source === 'epic' ? 0 : 1)
      return sourceWeight(a.source) - sourceWeight(b.source) || a.name.localeCompare(b.name)
    })
    const result = deduped.slice(0, 120)
    this.cache = { at: Date.now(), games: result }
    return result
  }

  async saveProfile(gameId: string, input: GameProfile): Promise<GameProfile> {
    if (typeof gameId !== 'string' || gameId.length < 1 || gameId.length > 250) {
      throw new Error('Invalid game identifier.')
    }
    const baseClass = ['Competitive', 'Balanced', 'Cinematic'].includes(input?.baseClass)
      ? input.baseClass
      : 'Balanced'
    const configTemplate = ['esports', 'balanced', 'quality'].includes(input?.configTemplate)
      ? input.configTemplate
      : 'balanced'
    const frameCap = Math.max(30, Math.min(1000, Math.round(Number(input?.frameCap) || 144)))
    const resolutionGuidance =
      typeof input?.resolutionGuidance === 'string'
        ? input.resolutionGuidance.trim().slice(0, 220)
        : 'Native resolution'
    const appliedTweaks = Array.isArray(input?.appliedTweaks)
      ? input.appliedTweaks.filter((entry): entry is string => typeof entry === 'string').slice(0, 20)
      : []
    const profile: GameProfile = { baseClass, configTemplate, frameCap, resolutionGuidance, appliedTweaks }
    getDb().saveGameProfile(gameId, profile)
    getDb().completeRoadmapStep('game-profile')
    getDb().addLog('games.profile', `Saved ${profile.baseClass} profile for ${gameId} (${frameCap} FPS cap).`, null, null)
    this.cache = null
    return profile
  }

  async launch(gameId: string): Promise<{ launched: boolean; game: string; message: string }> {
    if (gameMode.getState().active) throw new Error('Game Mode is already active. End it before launching another game.')
    const games = await this.list(true)
    const game = games.find((entry) => entry.id === gameId)
    if (!game) throw new Error('That game is no longer in the detected library.')
    if (!game.launchUri) throw new Error('VEX OPTI could not resolve a launcher for this game.')
    await gameMode.start({
      gameId: game.id,
      gameName: game.name,
      executable: game.executable
    })
    try {
      if (game.source === 'steam' || game.source === 'epic') {
        await shell.openExternal(game.launchUri)
      } else if (game.executable && existsSync(game.executable)) {
        const error = await shell.openPath(game.executable)
        if (error) throw new Error(error)
      } else {
        throw new Error('The game executable could not be found.')
      }
    } catch (error) {
      await gameMode.stop('Launch failed')
      throw new Error(`The game could not be launched: ${error instanceof Error ? error.message : String(error)}`)
    }
    getDb().addLog(
      'games.launch',
      `Launched ${game.name} with the game profile. VEX OPTI will restore changes when the process exits.`,
      null,
      null
    )
    return { launched: true, game: game.name, message: 'Launch detected. Game Mode will revert when the game exits.' }
  }

  private async scanSteam(): Promise<DetectedGame[]> {
    let steamRoot = ''
    try {
      const raw = await runPowerShell(
        `try { $path = (Get-ItemProperty -LiteralPath 'HKCU:\\Software\\Valve\\Steam' -Name 'SteamPath' -ErrorAction Stop).SteamPath; $path } catch { '' }`,
        { timeoutMs: 15_000 }
      )
      steamRoot = raw.trim()
    } catch {
      steamRoot = ''
    }
    if (!steamRoot) {
      for (const candidate of ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam']) {
        if (existsSync(candidate)) {
          steamRoot = candidate
          break
        }
      }
    }
    if (!steamRoot || !existsSync(steamRoot)) return []
    const libraries = new Set<string>([steamRoot])
    const libraryFile = join(steamRoot, 'steamapps', 'libraryfolders.vdf')
    if (existsSync(libraryFile)) {
      const content = readFileSync(libraryFile, 'utf8')
      for (const match of content.matchAll(/"path"\s+"([^"]+)"/gi)) {
        const library = match[1].replace(/\\\\/g, '\\')
        if (existsSync(library)) libraries.add(library)
      }
    }
    const games: DetectedGame[] = []
    for (const library of libraries) {
      const steamApps = join(library, 'steamapps')
      if (!existsSync(steamApps)) continue
      for (const entry of readdirSync(steamApps, { withFileTypes: true })) {
        if (!entry.isFile() || !/^appmanifest_\d+\.acf$/i.test(entry.name)) continue
        try {
          const content = readFileSync(join(steamApps, entry.name), 'utf8')
          const appId = entry.name.match(/(\d+)\.acf/)?.[1] ?? ''
          const name = content.match(/"name"\s+"([^"]+)"/i)?.[1] ?? ''
          const installDir = content.match(/"installdir"\s+"([^"]+)"/i)?.[1] ?? ''
          if (!appId || !name || !installDir) continue
          if (/steamworks common redistributables|steamvr|steam linux runtime/i.test(name)) continue
          const fullPath = join(steamApps, 'common', installDir)
          const executable = existsSync(fullPath) ? findBestExecutable(fullPath, name) : null
          games.push({
            id: `steam:${appId}`,
            name,
            source: 'steam',
            installDir: fullPath,
            executable,
            launchUri: `steam://rungameid/${appId}`,
            profile: null
          })
        } catch {
          // A malformed manifest should not stop the rest of the library.
        }
      }
    }
    return games
  }

  private scanEpic(): DetectedGame[] {
    const launcherFile = join(
      process.env.ProgramData ?? 'C:\\ProgramData',
      'Epic',
      'UnrealEngineLauncher',
      'LauncherInstalled.dat'
    )
    if (!existsSync(launcherFile)) return []
    try {
      const parsed = JSON.parse(readFileSync(launcherFile, 'utf8')) as {
        InstallationList?: { InstallLocation?: string; AppName?: string }[]
      }
      const list = Array.isArray(parsed.InstallationList) ? parsed.InstallationList : []
      return list
        .filter((entry) => entry.AppName && entry.InstallLocation && existsSync(entry.InstallLocation))
        .filter((entry) => !/unreal engine|launcher/i.test(entry.AppName ?? ''))
        .map((entry) => {
          const installDir = entry.InstallLocation!
          const name = prettifyEpicName(entry.AppName ?? 'Epic game', installDir)
          return {
            id: `epic:${entry.AppName}`,
            name,
            source: 'epic' as const,
            installDir,
            executable: findBestExecutable(installDir, name),
            launchUri: `com.epicgames.launcher://apps/${encodeURIComponent(entry.AppName!)}?action=launch&silent=true`,
            profile: null
          }
        })
    } catch (error) {
      logger.warn('games.epic-parse-failed', error)
      return []
    }
  }

  private async scanRegistry(): Promise<DetectedGame[]> {
    const raw = await runJson<RegistryGameRow[] | RegistryGameRow | null>(
      `
$roots = @(
  'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
)
$rows = @(Get-ItemProperty -Path $roots -ErrorAction SilentlyContinue |
  Where-Object { $_.DisplayName -and ($_.DisplayIcon -match '\\.exe' -or $_.InstallLocation) } |
  Sort-Object DisplayName |
  Select-Object -First 200 DisplayName, DisplayIcon, InstallLocation, Publisher)
$rows | ConvertTo-Json -Compress -Depth 3
`,
      { timeoutMs: 45_000 }
    )
    const rows = Array.isArray(raw) ? raw : raw ? [raw] : []
    const games: DetectedGame[] = []
    for (const row of rows) {
      const displayName = (row.DisplayName ?? '').replace(/\0/g, '').trim()
      if (!displayName || NON_GAME_NAME.test(displayName)) continue
      if (/^(microsoft|windows|update for)/i.test(displayName)) continue
      const installDir = row.InstallLocation?.trim() ?? ''
      let executable = extractExecutableFromIcon(row.DisplayIcon)
      if (executable && NON_GAME_EXE.test(basename(executable))) executable = null
      if (!executable && installDir && existsSync(installDir)) {
        executable = findBestExecutable(installDir, displayName)
      }
      // A registry entry needs a launchable executable. Plugins, codec packs and
      // uninstall-only entries routinely expose just an InstallLocation.
      if (!executable || NON_GAME_EXE.test(basename(executable))) continue
      // Installed desktop apps frequently ship an Electron/CEF runtime next to
      // their main executable. Those folders are software, not games, even when
      // the display name is generic. A launcher subfolder (Riot) is unaffected.
      if (looksLikeDesktopRuntime(dirname(executable))) continue
      games.push({
        id: `registry:${Buffer.from(displayName).toString('base64url').slice(0, 80)}`,
        name: displayName,
        source: 'registry',
        installDir: installDir || executable.slice(0, Math.max(0, executable.lastIndexOf('\\'))),
        executable,
        launchUri: pathToFileURL(executable).href,
        profile: null
      })
    }
    return games
  }
}

function findBestExecutable(root: string, gameName: string): string | null {
  const candidates: { path: string; score: number; depth: number }[] = []
  let visited = 0
  const tokens = gameName
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 3)
  const walk = (dir: string, depth: number): void => {
    if (depth > 3 || visited > 4000) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      visited++
      if (visited > 4000) break
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (EXCLUDED_DIRS.has(entry.name.toLowerCase())) continue
        walk(full, depth + 1)
      } else if (entry.isFile() && extname(entry.name).toLowerCase() === '.exe') {
        if (EXCLUDED_EXE.test(entry.name)) continue
        try {
          const size = statSync(full).size
          if (size < 20_000) continue
        } catch {
          continue
        }
        const base = basename(entry.name, '.exe').toLowerCase()
        let score = 0
        for (const token of tokens) {
          if (base.includes(token)) score += 5
        }
        if (basename(dir).toLowerCase().includes(tokens[0] ?? '__')) score += 2
        if (base.length < 28) score += 1
        candidates.push({ path: full, score, depth })
      }
    }
  }
  walk(root, 0)
  candidates.sort((a, b) => b.score - a.score || a.depth - b.depth || a.path.length - b.path.length)
  return candidates[0]?.path ?? null
}

function extractExecutableFromIcon(icon: string | null): string | null {
  if (!icon) return null
  const match = icon.match(/^"?([^",]+\.exe)"?/i)
  if (!match) return null
  const path = match[1].trim().replace(/^"|"$/g, '')
  return existsSync(path) ? path : null
}

function looksLikeDesktopRuntime(dir: string): boolean {
  return [
    'chrome_100_percent.pak',
    'icudtl.dat',
    'resources\\app.asar',
    'vk_swiftshader.dll',
    'libEGL.dll'
  ].some((file) => existsSync(join(dir, file)))
}

function prettifyEpicName(appName: string, installDir: string): string {
  const cleaned = appName.replace(/^[A-Za-z0-9]+:/, '').replace(/[-_]+/g, ' ').trim()
  const looksOpaque = !cleaned || /^[0-9a-f]{16,}$/i.test(cleaned) || /^[0-9]+$/.test(cleaned)
  const base = looksOpaque ? basename(installDir) || cleaned : cleaned
  return base
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
}

export const games = new GamesService()
