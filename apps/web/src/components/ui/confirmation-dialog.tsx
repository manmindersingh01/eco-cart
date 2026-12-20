'use client'

import { useId, useRef, type ReactNode } from 'react'
import { Button, type ButtonProps } from './button'

type ConfirmationDialogProps = {
  title: string
  description: string
  trigger: ReactNode
  triggerVariant?: ButtonProps['variant']
  confirmLabel: string
  /** The button that closes the dialog and does nothing. */
  dismissLabel?: string
  onConfirm: () => void
  danger?: boolean
  triggerDisabled?: boolean
  confirmDisabled?: boolean
}

export function ConfirmationDialog({
  title,
  description,
  trigger,
  triggerVariant = 'secondary',
  confirmLabel,
  dismissLabel = 'Cancel',
  onConfirm,
  danger = false,
  triggerDisabled = false,
  confirmDisabled = false,
}: ConfirmationDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const descriptionId = useId()

  function openDialog() {
    dialogRef.current?.showModal()
  }

  function closeDialog() {
    dialogRef.current?.close()
  }

  function restoreFocus() {
    triggerRef.current?.focus()
  }

  function confirm() {
    closeDialog()
    onConfirm()
  }

  return (
    <>
      <Button
        ref={triggerRef}
        variant={triggerVariant}
        onClick={openDialog}
        disabled={triggerDisabled}
      >
        {trigger}
      </Button>
      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        onClose={restoreFocus}
        onKeyDown={(event) => {
          if (event.key !== 'Tab') return
          // Native modal dialogs can send boundary Tab presses to browser
          // chrome. Keep keyboard navigation within the decision controls.
          const controls =
            event.currentTarget.querySelectorAll<HTMLButtonElement>(
              'button:not(:disabled)',
            )
          const first = controls[0]
          const last = controls[controls.length - 1]
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault()
            last?.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first?.focus()
          }
        }}
        className="m-auto w-[min(28rem,calc(100%-2rem))] rounded-xl border bg-surface p-0 text-foreground shadow-[var(--shadow-raised)] backdrop:bg-black/40"
      >
        <div className="p-6">
          <h2 id={titleId} className="text-lg font-semibold">
            {title}
          </h2>
          <p id={descriptionId} className="mt-1.5 text-sm text-muted">
            {description}
          </p>
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={closeDialog}>
              {dismissLabel}
            </Button>
            <Button
              variant={danger ? 'danger' : 'primary'}
              onClick={confirm}
              disabled={confirmDisabled}
            >
              {confirmLabel}
            </Button>
          </div>
        </div>
      </dialog>
    </>
  )
}
