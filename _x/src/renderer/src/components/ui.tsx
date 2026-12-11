import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { AlertTriangle, Check, ChevronDown, CircleAlert, Info, ShieldAlert } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { Risk } from '@shared/types'

export function Spinner({ large = false }: { large?: boolean }): ReactNode {
  return <span className={large ? 'spinner lg' : 'spinner'} aria-hidden="true" />
}

type BadgeTone = 'neutral' | 'accent' | 'success' | 'warn' | 'danger' | 'info'

export function Badge({
  tone = 'neutral',
  icon: Icon,
  children
}: {
  tone?: BadgeTone
  icon?: LucideIcon
  children: ReactNode
}): ReactNode {
  return (
    <span className={`badge badge-${tone}`}>
      {Icon ? <Icon aria-hidden="true" /> : null}
      {children}
    </span>
  )
}

export function RiskBadge({ risk }: { risk: Risk }): ReactNode {
  if (risk === 'Safe') return <Badge tone="success">Safe</Badge>
  if (risk === 'Moderate') return <Badge tone="warn">Moderate</Badge>
  return <Badge tone="danger" icon={ShieldAlert}>Extreme</Badge>
}

export function Toggle({
  checked,
  onChange,
  disabled = false,
  label
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  label: string
}): ReactNode {
  return (
    <button
      type="button"
      className="switch"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-on={checked ? 'true' : 'false'}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  )
}

export function CheckBox({
  checked,
  onChange,
  label,
  disabled = false
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  disabled?: boolean
}): ReactNode {
  return (
    <button
      type="button"
      className="check"
      data-checked={checked ? 'true' : 'false'}
      aria-pressed={checked}
      aria-label={label}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation()
        onChange(!checked)
      }}
    >
      <Check aria-hidden="true" />
    </button>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
  label: string
}): ReactNode {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={`segment${option.value === value ? ' active' : ''}`}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function Select({
  value,
  options,
  onChange,
  disabled = false,
  label
}: {
  value: string
  options: { value: string; label: string }[]
  onChange: (value: string) => void
  disabled?: boolean
  label: string
}): ReactNode {
  return (
    <div className="select-wrap">
      <select
        className="select"
        value={value}
        aria-label={label}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown aria-hidden="true" />
    </div>
  )
}

export function Field({
  label,
  hint,
  children
}: {
  label: string
  hint?: string
  children: ReactNode
}): ReactNode {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  )
}

type NoticeTone = 'neutral' | 'warn' | 'danger' | 'success' | 'accent'

export function Notice({
  tone = 'neutral',
  icon: Icon,
  children
}: {
  tone?: NoticeTone
  icon?: LucideIcon
  children: ReactNode
}): ReactNode {
  const DefaultIcon = tone === 'warn' ? AlertTriangle : tone === 'danger' ? CircleAlert : Info
  const IconComponent = Icon ?? DefaultIcon
  return (
    <div className={`notice${tone === 'neutral' ? '' : ` ${tone}`}`}>
      <IconComponent aria-hidden="true" />
      <div>{children}</div>
    </div>
  )
}

export function EmptyState({
  icon: Icon,
  title,
  text,
  action
}: {
  icon: LucideIcon
  title: string
  text: string
  action?: ReactNode
}): ReactNode {
  return (
    <div className="empty">
      <Icon aria-hidden="true" />
      <div className="empty-title">{title}</div>
      <div className="empty-text">{text}</div>
      {action ? <div className="mt-8">{action}</div> : null}
    </div>
  )
}

export function IconButton({
  label,
  icon: Icon,
  ...props
}: {
  label: string
  icon: LucideIcon
} & ButtonHTMLAttributes<HTMLButtonElement>): ReactNode {
  return (
    <button type="button" className="icon-btn" aria-label={label} title={label} {...props}>
      <Icon aria-hidden="true" />
    </button>
  )
}

export function LoadingLine({ text = 'Loading' }: { text?: string }): ReactNode {
  return (
    <div className="loading-inline" role="status">
      <Spinner />
      <span>{text}</span>
    </div>
  )
}
