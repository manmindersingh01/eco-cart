'use client'

import { useRouter } from 'next/navigation'
import { useId, useRef, useState } from 'react'
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog'
import { Notice } from '@/components/ui/feedback'
import { Field, Input } from '@/components/ui/form-controls'
import { paiseToRupeeInput, parseRupeesToPaise } from '@/lib/admin-settings'
import { ApiError, apiRequest } from '@/lib/api-client'
import { formatInr } from '@/lib/format'
import { useClientReady } from '@/lib/use-client-ready'

export function PayoutBatchActions({
  endpoint,
  availablePaise,
  bank,
}: {
  endpoint: string
  availablePaise: number
  bank: { last4: string; version: string } | null
}) {
  const id = useId()
  const router = useRouter()
  const ready = useClientReady()
  const lock = useRef(false)
  const [amount, setAmount] = useState(() =>
    availablePaise > 0 ? paiseToRupeeInput(availablePaise) : '',
  )
  const [reference, setReference] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [closed, setClosed] = useState(false)
  const [error, setError] = useState('')
  const parsed = parseRupeesToPaise(amount)
  const amountPaise = parsed.ok ? parsed.value : 0
  const disabled = !ready || busy || closed
  const allowed =
    bank &&
    amountPaise > 0 &&
    amountPaise <= availablePaise &&
    /^[A-Z0-9/-]{6,40}$/i.test(reference.trim())

  async function resolve(json: object) {
    if (lock.current || disabled) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await apiRequest(endpoint, { method: 'POST', json })
      setClosed(true)
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? [cause.message, ...cause.issues].join(' ')
          : 'Could not confirm the result. Refresh the batch to check the reservation.',
      )
    } finally {
      lock.current = false
      setBusy(false)
      router.refresh()
    }
  }

  return (
    <div className="grid gap-4 border-t pt-4">
      {error ? <Notice tone="danger" title={error} /> : null}
      {closed ? <Notice tone="success" title="Reservation updated" /> : null}
      {bank && availablePaise > 0 ? (
        <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Completed transfer amount (₹)"
              htmlFor={`${id}-amount`}
            >
              <Input
                inputMode="decimal"
                maxLength={20}
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                disabled={disabled}
              />
            </Field>
            <Field
              label="Bank transfer reference (UTR)"
              htmlFor={`${id}-reference`}
              hint="Enter the reference from the completed transfer."
            >
              <Input
                maxLength={40}
                value={reference}
                onChange={(event) => setReference(event.target.value)}
                disabled={disabled}
              />
            </Field>
          </div>
          <div>
            <ConfirmationDialog
              title="Record completed transfer?"
              description={`Confirm that ${formatInr(amountPaise)} has already been paid to the account ending ${bank.last4}, reference ${reference.trim().toUpperCase()}.`}
              trigger="Review transfer record"
              confirmLabel="Record completed transfer"
              triggerDisabled={disabled || !allowed}
              confirmDisabled={disabled || !allowed}
              onConfirm={() =>
                void resolve({
                  action: 'record',
                  confirmed: true,
                  amountPaise,
                  reference,
                  bankVersion: bank.version,
                })
              }
            />
          </div>
        </div>
      ) : (
        <Notice tone="warning">
          {bank
            ? 'No funds from this reservation are currently eligible.'
            : 'Verify the seller’s bank details before paying.'}
        </Notice>
      )}
      <div className="grid gap-3 border-t pt-4">
        <Field
          label="Reason to release unpaid reservation"
          htmlFor={`${id}-reason`}
        >
          <Input
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            disabled={disabled}
          />
        </Field>
        <div>
          <ConfirmationDialog
            title="Release unpaid reservation?"
            description="Confirm that no money was sent for this reservation. Eligible funds can be included in a later batch."
            trigger="Review release"
            confirmLabel="Release reservation"
            triggerDisabled={disabled || !reason.trim()}
            confirmDisabled={disabled || !reason.trim()}
            onConfirm={() => void resolve({ action: 'release', reason })}
          />
        </div>
      </div>
    </div>
  )
}
