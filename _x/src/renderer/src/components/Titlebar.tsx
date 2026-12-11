import type { ReactNode } from 'react'
import { Search, Settings } from 'lucide-react'
import { PAGE_META } from '@shared/constants'
import { navigate, useAppStore } from '../store/app'

export function Titlebar(): ReactNode {
  const page = useAppStore((state) => state.page)
  const setPaletteOpen = useAppStore((state) => state.setPaletteOpen)

  return (
    <header
      className="titlebar"
      onDoubleClick={(event) => {
        if ((event.target as HTMLElement).closest('button')) return
        void window.vex.win.maximize()
      }}
    >
      <div className="titlebar-context">
        <span>Workspace</span>
        <span className="sep">/</span>
        <span>{PAGE_META[page].label}</span>
      </div>
      <div className="titlebar-actions">
        <button
          type="button"
          className="search-trigger"
          onClick={() => setPaletteOpen(true)}
          aria-label="Open command palette"
        >
          <Search aria-hidden="true" size={13} />
          <span>Search or jump to…</span>
          <span className="shortcut">
            <span className="kbd">Ctrl K</span>
          </span>
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Open Settings"
          title="Settings"
          onClick={() => navigate('settings')}
        >
          <Settings aria-hidden="true" />
        </button>
        <div className="window-dots">
          <button
            type="button"
            className="win-dot win-dot-min"
            aria-label="Minimize window"
            title="Minimize"
            onClick={() => void window.vex.win.minimize()}
          />
          <button
            type="button"
            className="win-dot win-dot-max"
            aria-label="Maximize or restore window"
            title="Maximize"
            onClick={() => void window.vex.win.maximize()}
          />
          <button
            type="button"
            className="win-dot win-dot-close"
            aria-label="Close window"
            title="Close"
            onClick={() => void window.vex.win.close()}
          />
        </div>
      </div>
    </header>
  )
}
