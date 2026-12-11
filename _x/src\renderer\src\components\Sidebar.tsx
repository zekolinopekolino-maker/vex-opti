import type { ReactNode } from 'react'
import { ChevronRight, Gauge } from 'lucide-react'
import { PAGE_META } from '@shared/constants'
import { navigate, useAppStore } from '../store/app'
import { NAV_GROUPS, PAGE_ICONS } from '../lib/navigation'
import { initials } from '../lib/format'

export function Sidebar(): ReactNode {
  const page = useAppStore((state) => state.page)
  const dashboard = useAppStore((state) => state.dashboard)
  const focusActive = useAppStore((state) => state.focusActive)
  const gameActive = useAppStore((state) => state.gameActive)

  return (
    <aside className="sidebar" aria-label="Primary navigation">
      <div className="brand">
        <div className="brand-mark">
          <Gauge aria-hidden="true" />
        </div>
        <div className="brand-copy">
          <div className="brand-name">
            VEX <span>OPTI</span>
          </div>
          <div className="brand-tag">Performance Suite</div>
        </div>
      </div>

      <nav className="nav">
        {NAV_GROUPS.map((group, groupIndex) => (
          <div key={group.join('-')} style={{ display: 'contents' }}>
            {groupIndex > 0 ? <div className="nav-divider" role="separator" /> : null}
            {group.map((item) => {
              const Icon = PAGE_ICONS[item]
              const active = page === item
              const modeDot =
                item === 'focus' && focusActive ? 'focus' : item === 'gameMode' && gameActive ? 'game' : null
              return (
                <button
                  key={item}
                  type="button"
                  className={`nav-item${active ? ' active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => navigate(item)}
                >
                  <Icon aria-hidden="true" />
                  <span>{PAGE_META[item].label}</span>
                  {modeDot ? <span className={`nav-dot ${modeDot}`} aria-label="Active" /> : null}
                </button>
              )
            })}
          </div>
        ))}
      </nav>

      <div className="sidebar-foot">
        <button type="button" className="user-card" onClick={() => navigate('account')}>
          <span className="avatar">{initials(dashboard?.username ?? 'Milos')}</span>
          <span className="user-copy">
            <span className="user-name">{dashboard?.username ?? 'Milos'}</span>
            <span className="user-plan">{dashboard?.plan ?? 'Premium'} plan</span>
          </span>
          <ChevronRight aria-hidden="true" />
        </button>
      </div>
    </aside>
  )
}
