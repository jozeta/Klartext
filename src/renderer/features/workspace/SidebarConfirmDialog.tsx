import React, { useEffect, useRef } from 'react'

// In-app confirmation for destructive sidebar actions (delete, abort merge). Not window.confirm:
// that blocks the renderer. Escape or Cancel closes it; Cancel has focus first, so Enter alone
// never confirms a delete.

export const SidebarConfirmDialog: React.FC<{
  title: string
  message: string
  confirmLabel: string
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}> = ({ title, message, confirmLabel, busy = false, onConfirm, onCancel }) => {
  const cancelRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    cancelRef.current?.focus()
  }, [])

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-6"
      onClick={() => {
        if (!busy) onCancel()
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="sidebar-confirm-title"
        aria-describedby="sidebar-confirm-message"
        aria-busy={busy}
        data-testid="sidebar-confirm-dialog"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !busy) {
            e.stopPropagation()
            onCancel()
          }
        }}
        className="w-full max-w-sm bg-panel border border-subtle rounded-lg shadow-xl p-4 space-y-3 text-xs select-text"
      >
        <div id="sidebar-confirm-title" className="font-semibold text-sm text-primary break-words">
          {title}
        </div>
        <p id="sidebar-confirm-message" className="text-muted break-words">
          {message}
        </p>
        <div className="flex justify-end gap-2 pt-1">
          <button
            ref={cancelRef}
            type="button"
            data-testid="sidebar-confirm-cancel"
            disabled={busy}
            onClick={onCancel}
            className="min-h-11 px-3 rounded-sm bg-secondary border border-subtle text-primary disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="sidebar-confirm-ok"
            disabled={busy}
            onClick={onConfirm}
            className="min-h-11 px-3 rounded-sm bg-danger text-white font-medium disabled:opacity-50"
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
