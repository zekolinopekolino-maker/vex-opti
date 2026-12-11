import type { ReactNode } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Pause, Play, RefreshCw, Search } from 'lucide-react'
import { PAGE_META, SHORTCUT_PAGES } from '@shared/constants'
import type { PageId } from '@shared/types'
import { navigate, useAppStore } from '../store/app'
import { setMonitoringPaused, useTelemetryStore } from '../store/telemetry'
import { notify, notifyError } from '../store/toast'
import { PAGE_ICONS } from '../lib/navigation'

interface PaletteEntry {
  id: string
  label: string
  description: string
  icon: typeof Search
  kbd?: string
  run: () => void
}

const ALL_PAGES: PageId[] = [
  'home',
  'backup',
  'optimizations',
  'cleanup',
  'games',
  'additional',
  'extreme',
  'focus',
  'gameMode',
  'resources',
  'account',
  'settings'
]

export function CommandPalette(): ReactNode {
  const open = useAppStore((state) => state.paletteOpen)
  const setPaletteOpen = useAppStore((state) => state.setPaletteOpen)
  const loadDashboard = useAppStore((state) => state.loadDashboard)
  const paused = useTelemetryStore((state) => state.paused)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setSelected(0)
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30)
    return () => window.clearTimeout(timer)
  }, [open])

  const entries = useMemo<PaletteEntry[]>(() => {
    const pages: PaletteEntry[] = ALL_PAGES.map((page) => {
      const index = SHORTCUT_PAGES.indexOf(page)
      return {
        id: `page:${page}`,
        label: PAGE_META[page].label,
        description: PAGE_META[page].crumb,
        icon: PAGE_ICONS[page],
        kbd: index >= 0 ? `Ctrl ${index + 1}` : undefined,
        run: () => navigate(page)
      }
    })
    const actions: PaletteEntry[] = [
      {
        id: 'action:pause',
        label: paused ? 'Resume live monitoring' : 'Pause live monitoring',
        description: paused ? 'Start sampling CPU and memory again' : 'Freeze the live dashboard feed',
        icon: paused ? Play : Pause,
        run: () => {
          void setMonitoringPaused(!paused)
            .then(() => notify({ title: paused ? 'Monitoring resumed' : 'Monitoring paused', tone: 'default' }))
            .catch((error: unknown) => notifyError('Monitoring could not change', error))
        }
      },
      {
        id: 'action:refresh',
        label: 'Refresh dashboard',
        description: 'Reload snapshot counts, plan and roadmap progress',
        icon: RefreshCw,
        run: () => {
          void loadDashboard()
          notify({ title: 'Dashboard refreshed', tone: 'success' })
        }
      }
    ]
    return [...pages, ...actions]
  }, [paused, loadDashboard])

  const filtered = useMemo(() => {
    const value = query.trim().toLowerCase()
    if (!value) return entries
    return entries.filter((entry) =>
      `${entry.label} ${entry.description}`.toLowerCase().includes(value)
    )
  }, [entries, query])

  useEffect(() => {
    if (selected > filtered.length - 1) setSelected(Math.max(0, filtered.length - 1))
  }, [filtered.length, selected])

  if (!open) return null

  const choose = (entry: PaletteEntry): void => {
    entry.run()
    setPaletteOpen(false)
  }

  return (
    <div
      className="palette-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setPaletteOpen(false)
      }}
    >
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            setPaletteOpen(false)
          } else if (event.key === 'ArrowDown') {
            event.preventDefault()
            setSelected((current) => Math.min(filtered.length - 1, current + 1))
          } else if (event.key === 'ArrowUp') {
            event.preventDefault()
            setSelected((current) => Math.max(0, current - 1))
          } else if (event.key === 'Enter' && filtered[selected]) {
            event.preventDefault()
            choose(filtered[selected])
          }
        }}
      >
        <div className="palette-input-row">
          <Search aria-hidden="true" />
          <input
            ref={inputRef}
            className="palette-input"
            value={query}
            placeholder="Search pages and actions…"
            aria-label="Search pages and actions"
            onChange={(event) => {
              setQuery(event.target.value)
              setSelected(0)
            }}
          />
          <span className="kbd">Esc</span>
        </div>
        <div className="palette-list">
          {filtered.length === 0 ? (
            <div className="palette-empty">No page or action matches “{query}”.</div>
          ) : (
            <>
              <div className="palette-section">Pages and actions</div>
              {filtered.map((entry, index) => {
                const Icon = entry.icon
                return (
                  <button
                    key={entry.id}
                    type="button"
                    className={`palette-item${index === selected ? ' active' : ''}`}
                    onMouseEnter={() => setSelected(index)}
                    onClick={() => choose(entry)}
                  >
                    <Icon aria-hidden="true" />
                    <span>{entry.label}</span>
                    {entry.kbd ? <span className="kbd">{entry.kbd}</span> : <ArrowRight aria-hidden="true" />}
                  </button>
                )
              })}
            </>
          )}
        </div>
        <div className="palette-foot">
          <span>
            <span className="kbd">↑↓</span> Navigate
          </span>
          <span>
            <span className="kbd">Enter</span> Open
          </span>
          <span>
            <span className="kbd">Ctrl K</span> Toggle
          </span>
        </div>
      </div>
    </div>
  )
}
