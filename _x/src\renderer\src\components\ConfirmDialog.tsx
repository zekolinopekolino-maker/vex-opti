import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { Modal } from './Modal'
import { isTypedConfirmation } from '../lib/errors'

export function ConfirmDialog({
  open,
  title,
  description,
  phrase,
  confirmLabel = 'Confirm',
  busy = false,
  error = null,
  danger = true,
  onConfirm,
  onClose
}: {
  open: boolean
  title: string
  description: string
  phrase: string
  confirmLabel?: string
  busy?: boolean
  error?: string | null
  danger?: boolean
  onConfirm: () => void
  onClose: () => void
}): ReactNode {
  const [value, setValue] = useState('')

  useEffect(() => {
    if (open) setValue('')
  }, [open, phrase])

  if (!open) return null
  const matches = isTypedConfirmation(value, phrase)

  return (
    <Modal
      title={title}
      subtitle={description}
      onClose={() => {
        if (!busy) onClose()
      }}
      footer={
        <>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={danger ? 'btn btn-danger' : 'btn btn-primary'}
            disabled={!matches || busy}
            onClick={onConfirm}
          >
            {busy ? <span className="spinner" aria-hidden="true" /> : <ShieldAlert aria-hidden="true" />}
            {busy ? 'Working…' : confirmLabel}
          </button>
        </>
      }
    >
      {error ? <div className="modal-error">{error}</div> : null}
      <div className="confirm-phrase">
        <span className="field-hint">
          Type <code>{phrase}</code> below to confirm. This action cannot be undone automatically.
        </span>
        <input
          className="input"
          value={value}
          autoFocus
          spellCheck={false}
          autoComplete="off"
          aria-label={`Type ${phrase} to confirm`}
          placeholder={phrase}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && matches && !busy) onConfirm()
          }}
        />
      </div>
    </Modal>
  )
}
