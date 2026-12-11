import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import {
  Crosshair,
  Gamepad2,
  Gauge,
  MonitorPlay,
  Pencil,
  Play,
  RefreshCw,
  Rocket,
  Save,
  Search,
  ShieldCheck
} from 'lucide-react'
import type { DetectedGame, GameModeState, GameProfile } from '@shared/types'
import { PageHeader } from '../components/PageHeader'
import { Modal } from '../components/Modal'
import { Badge, EmptyState, Field, LoadingLine, Segmented, Select, Spinner } from '../components/ui'
import { useAppStore } from '../store/app'
import { notify, notifyError } from '../store/toast'
import { formatRelative, initials, shortPath, titleCase } from '../lib/format'

const DEFAULT_PROFILE: GameProfile = {
  baseClass: 'Competitive',
  configTemplate: 'esports',
  frameCap: 240,
  resolutionGuidance: 'Native resolution · 1440p competitive preset',
  appliedTweaks: []
}

export function GamesPage(): ReactNode {
  const [games, setGames] = useState<DetectedGame[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<GameModeState | null>(null)
  const [editing, setEditing] = useState<DetectedGame | null>(null)
  const [profile, setProfile] = useState<GameProfile>(DEFAULT_PROFILE)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [launching, setLaunching] = useState<string | null>(null)
  const [arming, setArming] = useState<string | null>(null)
  const loadModes = useAppStore((state) => state.loadModes)

  const load = async (force = false): Promise<void> => {
    setLoading(true)
    try {
      const [detected, gameMode] = await Promise.all([window.vex.games.list(force), window.vex.gameMode.state()])
      setGames(detected)
      setMode(gameMode)
    } catch (error) {
      notifyError('Installed games could not be listed', error)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const launch = async (game: DetectedGame): Promise<void> => {
    setLaunching(game.id)
    try {
      const result = await window.vex.games.launch(game.id)
      notify({
        title: result.launched ? `Launching ${result.game}` : `${result.game} did not launch`,
        description: result.message,
        tone: result.launched ? 'success' : 'warn'
      })
    } catch (error) {
      notifyError('The game could not be launched', error)
    } finally {
      setLaunching(null)
    }
  }

  const startGameMode = async (game: DetectedGame): Promise<void> => {
    setArming(game.id)
    try {
      const next = await window.vex.gameMode.start({
        gameId: game.id,
        gameName: game.name,
        executable: game.executable
      })
      setMode(next)
      void loadModes()
      notify({
        title: 'Game Mode armed',
        description: next.watchingExecutable
          ? `Watching for ${game.name}. Tweaks apply when the process appears and revert when it exits.`
          : 'Tweaks will stay active until you stop Game Mode manually.',
        tone: 'success'
      })
    } catch (error) {
      notifyError('Game Mode could not start', error)
    } finally {
      setArming(null)
    }
  }

  const openProfile = (game: DetectedGame): void => {
    setEditing(game)
    setProfile(game.profile ?? { ...DEFAULT_PROFILE, appliedTweaks: [] })
    setSaveError(null)
  }

  const saveProfile = async (): Promise<void> => {
    if (!editing) return
    setSaving(true)
    setSaveError(null)
    try {
      const saved = await window.vex.games.saveProfile(editing.id, profile)
      setGames((current) =>
        current.map((game) => (game.id === editing.id ? { ...game, profile: saved } : game))
      )
      setEditing(null)
      notify({
        title: `${editing.name} profile saved`,
        description: `${saved.baseClass} base · ${saved.configTemplate} template · ${saved.frameCap} FPS cap.`,
        tone: 'success'
      })
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  const visible = games.filter((game) => {
    const value = query.trim().toLowerCase()
    if (!value) return true
    return `${game.name} ${game.source} ${game.installDir}`.toLowerCase().includes(value)
  })

  const armedGame = games.find((game) => game.id === mode?.gameId) ?? null

  return (
    <div className="page">
      <PageHeader
        page="games"
        title="Games"
        subtitle="Detected Steam, Epic and registry installs with a per-title profile that feeds Game Mode. Profiles tune the app's own behavior; they never inject into the game."
        actions={
          <>
            <button type="button" className="btn" onClick={() => void load(true)} disabled={loading}>
              {loading ? <Spinner /> : <RefreshCw aria-hidden="true" />}
              Rescan
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void load(true)} disabled={loading}>
              <Gamepad2 aria-hidden="true" />
              Detect games
            </button>
          </>
        }
      />

      {mode?.active ? (
        <section className={`mode-banner${mode.seenRunning ? ' success' : ''}`}>
          <span className="mode-banner-icon">
            <Crosshair aria-hidden="true" />
          </span>
          <div className="mode-banner-copy">
            <div className="mode-banner-title">
              Game Mode active{mode.gameName ? ` · ${mode.gameName}` : ''}
            </div>
            <div className="mode-banner-sub">
              {mode.seenRunning
                ? 'Executable detected. Tweaks are applied and will revert when the game exits.'
                : mode.watchingExecutable
                  ? `Watching for ${mode.watchingExecutable}.`
                  : 'Tweaks are applied until Game Mode is stopped.'}
              {mode.revertsAt ? ` Auto-revert at ${new Date(mode.revertsAt).toLocaleTimeString()}.` : ''}
            </div>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => useAppStore.getState().setPage('gameMode')}>
            Open Game Mode
          </button>
        </section>
      ) : null}

      <div className="games-toolbar">
        <div className="row">
          <div style={{ position: 'relative', width: 230 }}>
            <Search
              aria-hidden="true"
              size={13}
              style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text-faint)' }}
            />
            <input
              className="input"
              style={{ paddingLeft: 30 }}
              placeholder="Filter detected games…"
              value={query}
              aria-label="Filter games"
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <span className="faint" style={{ fontSize: 10.5 }}>
            {games.length} detected · {games.filter((game) => game.profile).length} profiled
          </span>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => useAppStore.getState().setPage('gameMode')}>
          <Crosshair aria-hidden="true" />
          Game Mode
        </button>
      </div>

      {loading ? (
        <div className="stack-sm">
          <LoadingLine text="Scanning Steam, Epic and uninstall registry keys…" />
          <div className="games-grid">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="skeleton" style={{ height: 178 }} />
            ))}
          </div>
        </div>
      ) : visible.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Gamepad2}
            title={games.length === 0 ? 'No game installs detected' : 'No game matches this filter'}
            text={
              games.length === 0
                ? 'VEX OPTI reads Steam library folders, Epic manifests and the Windows uninstall registry. Install a game through a supported launcher, then rescan. Manual profiles are not fabricated.'
                : 'Clear the search to see every detected title.'
            }
            action={
              games.length === 0 ? (
                <button type="button" className="btn btn-sm" onClick={() => void load(true)}>
                  <RefreshCw aria-hidden="true" />
                  Rescan libraries
                </button>
              ) : (
                <button type="button" className="btn btn-sm" onClick={() => setQuery('')}>
                  Clear filter
                </button>
              )
            }
          />
        </div>
      ) : (
        <div className="games-grid">
          {visible.map((game) => (
            <article key={game.id} className="game-card">
              <div className="game-art">
                <span className="game-initials">{initials(game.name)}</span>
                <span className="game-art-name">{game.name}</span>
                <span className="game-source">{game.source}</span>
              </div>
              <div className="game-path" title={game.installDir}>
                {shortPath(game.installDir, 60)}
              </div>
              <div className="game-profile-line">
                {game.profile ? (
                  <>
                    <Badge tone="accent">{game.profile.baseClass}</Badge>
                    <span>
                      {game.profile.frameCap} FPS cap · {game.profile.configTemplate}
                    </span>
                  </>
                ) : (
                  <>
                    <Badge tone="neutral">No profile</Badge>
                    <span>Game Mode will use global defaults</span>
                  </>
                )}
              </div>
              <div className="game-actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => openProfile(game)}
                  disabled={!game.executable}
                  title={game.executable ? 'Edit game profile' : 'No executable detected for this install'}
                >
                  <Pencil aria-hidden="true" />
                  Profile
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void startGameMode(game)}
                  disabled={arming === game.id || (mode?.active === true && mode.gameId === game.id)}
                >
                  {arming === game.id ? <Spinner /> : <Crosshair aria-hidden="true" />}
                  {mode?.active && mode.gameId === game.id ? 'Armed' : 'Game Mode'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => void launch(game)}
                  disabled={launching === game.id}
                >
                  {launching === game.id ? <Spinner /> : <Play aria-hidden="true" />}
                  Play
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {armedGame ? (
        <div className="notice accent mt-16">
          <ShieldCheck aria-hidden="true" />
          <div>
            {armedGame.name} is armed. Game Mode applies its profile when the executable starts and restores the previous
            Windows state when the process exits or when the revert timer expires.
          </div>
        </div>
      ) : null}

      {editing ? (
        <Modal
          title={`${editing.name} profile`}
          subtitle="These values guide Game Mode and the config recommendation. VEX OPTI does not write game config files without an explicit file operation."
          onClose={() => {
            if (!saving) setEditing(null)
          }}
          footer={
            <>
              <button type="button" className="btn" disabled={saving} onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void saveProfile()}>
                {saving ? <Spinner /> : <Save aria-hidden="true" />}
                {saving ? 'Saving…' : 'Save profile'}
              </button>
            </>
          }
        >
          {saveError ? <div className="modal-error">{saveError}</div> : null}
          <div className="game-form">
            <Field label="Base class">
              <Segmented
                value={profile.baseClass}
                label="Base class"
                options={[
                  { value: 'Competitive', label: 'Competitive' },
                  { value: 'Balanced', label: 'Balanced' },
                  { value: 'Cinematic', label: 'Cinematic' }
                ]}
                onChange={(baseClass) => setProfile((current) => ({ ...current, baseClass }))}
              />
            </Field>
            <Field label="Config template">
              <Select
                value={profile.configTemplate}
                label="Config template"
                options={[
                  { value: 'esports', label: 'Esports (low latency)' },
                  { value: 'balanced', label: 'Balanced' },
                  { value: 'quality', label: 'Quality' }
                ]}
                onChange={(configTemplate) =>
                  setProfile((current) => ({
                    ...current,
                    configTemplate: configTemplate as GameProfile['configTemplate']
                  }))
                }
              />
            </Field>
            <Field label="Frame cap" hint="Applied through the app's guidance and Game Mode; the game itself owns its FPS limiter.">
              <input
                type="number"
                className="input"
                min={30}
                max={1000}
                step={1}
                value={profile.frameCap}
                onChange={(event) =>
                  setProfile((current) => ({
                    ...current,
                    frameCap: Math.max(30, Math.min(1000, Number(event.target.value) || 240))
                  }))
                }
              />
            </Field>
            <Field label="Resolution guidance">
              <input
                className="input"
                value={profile.resolutionGuidance}
                onChange={(event) =>
                  setProfile((current) => ({ ...current, resolutionGuidance: event.target.value }))
                }
              />
            </Field>
            <div className="span-2">
              <div className="notice">
                <MonitorPlay aria-hidden="true" />
                <div>
                  Detected executable:{' '}
                  <span className="mono">{editing.executable ?? 'not found'}</span>
                  <br />
                  Template applies {profile.baseClass === 'Competitive' ? 'latency-first' : profile.baseClass === 'Balanced' ? 'stable' : 'visual'} guidance to Game Mode.
                </div>
              </div>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  )
}
