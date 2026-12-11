import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import {
  Check,
  Crosshair,
  Gamepad2,
  MonitorPlay,
  Play,
  ShieldCheck,
  Square,
  Timer,
  Zap
} from 'lucide-react'
import type { DetectedGame, GameModeState } from '@shared/types'
import { PageHeader } from '../components/PageHeader'
import { Badge, EmptyState, Notice, Spinner } from '../components/ui'
import { useAppStore } from '../store/app'
import { notify, notifyError } from '../store/toast'
import { formatDurationMs, formatRelative, initials } from '../lib/format'

const PLANNED_TWEAKS = [
  'Switch the active power plan to the selected game profile',
  'Raise the foreground process priority for the launcher target',
  'Set the Windows game mode and GPU scheduling hints',
  'Suppress background notification toasts',
  'Hold a high-resolution timer request for the session',
  'Restore every captured setting when the process exits'
]

export function GameModePage(): ReactNode {
  const [state, setState] = useState<GameModeState | null>(null)
  const [games, setGames] = useState<DetectedGame[]>([])
  const [selectedId, setSelectedId] = useState<string>('manual')
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(Date.now())
  const loadModes = useAppStore((store) => store.loadModes)

  const load = async (): Promise<void> => {
    try {
      const [gameMode, detected] = await Promise.all([window.vex.gameMode.state(), window.vex.games.list()])
      setState(gameMode)
      setGames(detected)
      if (gameMode.gameId) setSelectedId(gameMode.gameId)
      else if (detected[0]) setSelectedId(detected[0].id)
    } catch (error) {
      notifyError('Game Mode state could not be read', error)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  useEffect(() => {
    if (!state?.active) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [state?.active])

  const start = async (): Promise<void> => {
    setBusy(true)
    try {
      const selected = games.find((game) => game.id === selectedId)
      const next = await window.vex.gameMode.start({
        gameId: selected?.id ?? null,
        gameName: selected?.name ?? 'Manual session',
        executable: selected?.executable ?? null
      })
      setState(next)
      setNow(Date.now())
      void loadModes()
      notify({
        title: 'Game Mode started',
        description: selected
          ? `${selected.name} profile armed. Tweaks revert when the process exits or you stop the session.`
          : 'Manual session started. Tweaks stay active until you stop Game Mode.',
        tone: 'success'
      })
    } catch (error) {
      notifyError('Game Mode could not start', error)
    } finally {
      setBusy(false)
    }
  }

  const stop = async (): Promise<void> => {
    setBusy(true)
    try {
      const next = await window.vex.gameMode.stop()
      setState(next)
      void loadModes()
      notify({
        title: 'Game Mode stopped',
        description: 'Applied tweaks were restored from their captured state.',
        tone: 'success'
      })
    } catch (error) {
      notifyError('Game Mode could not restore cleanly', error)
    } finally {
      setBusy(false)
    }
  }

  const revertRemaining = state?.revertsAt ? new Date(state.revertsAt).getTime() - now : 0
  const armedGame = games.find((game) => game.id === state?.gameId) ?? null

  return (
    <div className="page">
      <PageHeader
        page="gameMode"
        title="Game Mode"
        subtitle="Arm a per-title session that applies its profile when the executable starts, watches the process, and restores the prior Windows state on exit."
        actions={
          state?.active ? (
            <button type="button" className="btn btn-danger" onClick={() => void stop()} disabled={busy}>
              {busy ? <Spinner /> : <Square aria-hidden="true" />}
              Stop Game Mode
            </button>
          ) : (
            <span className="badge badge-neutral">Not armed</span>
          )
        }
      />

      <div className="gamemode-layout">
        <section className="mode-stage">
          <div className="row-between">
            <span className={`badge ${state?.active ? 'badge-success' : 'badge-neutral'}`}>
              {state?.active ? (state.seenRunning ? 'Running' : 'Armed') : 'Ready'}
            </span>
            {state?.active && state.revertsAt ? (
              <span className="faint" style={{ fontSize: 10 }}>
                <Timer size={11} aria-hidden="true" style={{ verticalAlign: '-1px', marginRight: 4 }} />
                Auto-revert in {formatDurationMs(Math.max(0, revertRemaining))}
              </span>
            ) : null}
          </div>
          <h2 className="mode-stage-title">
            {state?.active
              ? state.gameName
                ? `${state.gameName} is${state.seenRunning ? ' running' : ' armed'}`
                : 'Game Mode is active'
              : 'Route this machine at one game'}
          </h2>
          <p className="mode-stage-sub">
            {state?.active
              ? state.seenRunning
                ? 'The watched executable is running. Every tweak below was applied through the same logged, reversible path used by the rest of the suite.'
                : state.watchingExecutable
                  ? `Watching for ${state.watchingExecutable}. Launch the game from here or any launcher; Game Mode applies when the process appears.`
                  : 'No executable is being watched. This manual session stays active until you stop it.'
              : 'Game Mode is not a game booster score. It switches real Windows settings while a title runs and puts them back afterwards.'}
          </p>

          <div className="mode-tweaks">
            {(state?.active ? state.appliedTweaks : PLANNED_TWEAKS).map((tweak) => (
              <div key={tweak} className="mode-tweak">
                <Check aria-hidden="true" />
                {tweak}
              </div>
            ))}
          </div>

          {state?.active ? (
            <div className="mode-actions">
              <button type="button" className="btn btn-danger" onClick={() => void stop()} disabled={busy}>
                {busy ? <Spinner /> : <Square aria-hidden="true" />}
                Stop and restore
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => useAppStore.getState().setPage('resources')}
              >
                <MonitorPlay aria-hidden="true" />
                Open live resources
              </button>
            </div>
          ) : (
            <div className="mode-actions">
              <button type="button" className="btn btn-primary" onClick={() => void start()} disabled={busy}>
                {busy ? <Spinner /> : <Crosshair aria-hidden="true" />}
                {busy ? 'Arming…' : 'Start Game Mode'}
              </button>
              <button type="button" className="btn" onClick={() => useAppStore.getState().setPage('games')}>
                <Gamepad2 aria-hidden="true" />
                Manage profiles
              </button>
            </div>
          )}

          {state?.active ? (
            <div className="notice success mt-16">
              <ShieldCheck aria-hidden="true" />
              <div>
                Started {state.startedAt ? formatRelative(state.startedAt) : 'this session'}. If the app is closed while a
                session is active, it restores the captured state before exiting.
              </div>
            </div>
          ) : null}
        </section>

        <div className="stack">
          <section className="card">
            <div className="card-head">
              <div>
                <div className="card-title">
                  <Gamepad2 aria-hidden="true" />
                  Target title
                </div>
                <div className="card-sub">A profile is optional. Manual sessions apply global Game Mode tweaks only.</div>
              </div>
              <Badge tone="neutral">{games.length} detected</Badge>
            </div>

            {games.length === 0 ? (
              <EmptyState
                icon={Crosshair}
                title="No detected game installs"
                text="Use a manual session now, or rescan libraries from the Games page. Game Mode does not invent a game entry."
                action={
                  <button type="button" className="btn btn-sm" onClick={() => setSelectedId('manual')}>
                    Use manual session
                  </button>
                }
              />
            ) : (
              <div className="profile-options">
                <button
                  type="button"
                  role="radio"
                  aria-checked={selectedId === 'manual'}
                  className={`profile-option${selectedId === 'manual' ? ' active' : ''}`}
                  disabled={state?.active === true}
                  onClick={() => setSelectedId('manual')}
                >
                  <Zap aria-hidden="true" />
                  <span className="profile-copy">
                    <span className="profile-name">Manual session</span>
                    <span className="profile-desc">No executable watch · stop manually</span>
                  </span>
                  {selectedId === 'manual' ? <Check size={14} aria-hidden="true" /> : null}
                </button>
                {games.slice(0, 8).map((game) => (
                  <button
                    key={game.id}
                    type="button"
                    role="radio"
                    aria-checked={selectedId === game.id}
                    className={`profile-option${selectedId === game.id ? ' active' : ''}`}
                    disabled={state?.active === true}
                    onClick={() => setSelectedId(game.id)}
                  >
                    <span className="game-initials" style={{ width: 24, height: 24, fontSize: 9 }}>
                      {initials(game.name)}
                    </span>
                    <span className="profile-copy">
                      <span className="profile-name">{game.name}</span>
                      <span className="profile-desc">
                        {game.profile ? `${game.profile.baseClass} profile · ${game.profile.frameCap} FPS cap` : 'No profile · defaults'}
                      </span>
                    </span>
                    {selectedId === game.id ? <Check size={14} aria-hidden="true" /> : null}
                  </button>
                ))}
              </div>
            )}

            {armedGame ? (
              <div className="notice accent mt-12">
                <Crosshair aria-hidden="true" />
                <div>
                  Watching for <span className="mono">{armedGame.executable ?? 'manual start'}</span>. Installed at{' '}
                  <span className="mono">{armedGame.installDir}</span>
                </div>
              </div>
            ) : null}
          </section>

          <section className="card">
            <div className="card-title">
              <ShieldCheck aria-hidden="true" />
              What is captured
            </div>
            <div className="stack-sm mt-12">
              <div className="setting-row" style={{ padding: '8px 0' }}>
                <div className="setting-copy">
                  <div className="setting-name">Power and timer state</div>
                  <div className="setting-desc">Active scheme plus any timer resolution request held by this app.</div>
                </div>
                <Badge tone="success">Reversible</Badge>
              </div>
              <div className="setting-row" style={{ padding: '8px 0' }}>
                <div className="setting-copy">
                  <div className="setting-name">Foreground hints</div>
                  <div className="setting-desc">Process priority and game mode hints captured before each write.</div>
                </div>
                <Badge tone="success">Reversible</Badge>
              </div>
              <div className="setting-row" style={{ padding: '8px 0' }}>
                <div className="setting-copy">
                  <div className="setting-name">Notification state</div>
                  <div className="setting-desc">The prior toast suppression state is stored with the session.</div>
                </div>
                <Badge tone="success">Reversible</Badge>
              </div>
            </div>
            <Notice tone="warn" icon={Timer}>
              If the app crashes or is force-killed, the restore still runs on the next launch from its session marker.
              A reboot is the final fallback.
            </Notice>
          </section>
        </div>
      </div>
    </div>
  )
}
