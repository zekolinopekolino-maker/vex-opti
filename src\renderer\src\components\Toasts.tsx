import type { ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react'
import { useToastStore, type ToastItem } from '../store/toast'

function ToastIcon({ tone }: { tone: ToastItem['tone'] }): ReactNode {
  if (tone === 'success') return <CheckCircle2 aria-hidden="true" />
  if (tone === 'warn') return <AlertTriangle aria-hidden="true" />
  if (tone === 'danger') return <XCircle aria-hidden="true" />
  return <Info aria-hidden="true" />
}

export function Toasts(): ReactNode {
  const toasts = useToastStore((state) => state.toasts)
  const dismiss = useToastStore((state) => state.dismiss)

  return (
    <div className="toasts" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast ${toast.tone ?? 'default'}`} role="status">
          <span className="toast-icon">
            <ToastIcon tone={toast.tone} />
          </span>
          <div className="toast-copy">
            <div className="toast-title">{toast.title}</div>
            {toast.description ? <div className="toast-desc">{toast.description}</div> : null}
          </div>
          <button
            type="button"
            className="toast-close"
            aria-label="Dismiss notification"
            onClick={() => dismiss(toast.id)}
          >
            <X aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  )
}
