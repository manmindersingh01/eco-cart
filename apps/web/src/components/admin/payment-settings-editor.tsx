'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/feedback'
import { Field, Input, Select } from '@/components/ui/form-controls'
import {
  basisPointsToPercentInput,
  parsePercentToBasisPoints,
} from '@/lib/admin-settings'
import { ApiError, apiRequest } from '@/lib/api-client'
import { useClientReady } from '@/lib/use-client-ready'

const endpoint = '/api/admin/settings/payment-change'

export function PaymentSettingsEditor({
  commissionBps,
  payoutIntervalDays,
}: {
  commissionBps: number
  payoutIntervalDays: number
}) {
  const router = useRouter()
  const ready = useClientReady()
  const [percent, setPercent] = useState(() =>
    basisPointsToPercentInput(commissionBps),
  )
  const [interval, setInterval] = useState(String(payoutIntervalDays))
  const [challenge, setChallenge] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const codeField = useRef<HTMLInputElement>(null)
  const shareField = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (challenge) codeField.current?.focus()
  }, [challenge])

  const proposed = parsePercentToBasisPoints(percent)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    setError(null)
    setNotice(null)
    if (!proposed.ok || proposed.value > 10_000) {
      setError(
        proposed.ok
          ? 'Enter a platform share from 0% to 100%.'
          : proposed.error,
      )
      return
    }
    if (challenge && !/^\d{6}$/.test(code)) {
      setError('Enter the six-digit code from your email.')
      return
    }
    setPending(true)
    try {
      if (challenge) {
        await apiRequest(`${endpoint}/confirm`, {
          method: 'POST',
          json: { id: challenge, code },
        })
        setNotice('Payment settings saved.')
        setChallenge(null)
        setCode('')
        router.refresh()
      } else {
        const response = await apiRequest<{ id: string }>(endpoint, {
          method: 'POST',
          json: {
            commissionBps: proposed.value,
            payoutIntervalDays: Number(interval),
          },
        })
        setChallenge(response.id)
      }
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        window.location.assign(
          '/sign-in?returnTo=%2Fadmin%2Fsettings&reason=session-ended',
        )
        return
      }
      if (cause instanceof ApiError && cause.status === 409) {
        setChallenge(null)
        setCode('')
        router.refresh()
      }
      setError(
        cause instanceof ApiError
          ? cause.message
          : 'Could not reach EcoKart. Check your connection and try again.',
      )
    } finally {
      setPending(false)
    }
  }

  return (
    <Card>
      <form className="grid gap-5" onSubmit={submit} noValidate>
        <div>
          <h3 className="text-lg font-semibold">
            Payment split and payout cadence
          </h3>
          <p className="mt-1 text-sm text-muted">
            The platform share applies to each seller’s sales after discounts.
            Confirm edits with a code sent to your administrator email.
          </p>
        </div>
        <dl
          aria-label="Active payment settings"
          className="grid gap-3 rounded-lg border p-4 text-sm sm:grid-cols-3"
        >
          <div>
            <dt className="text-muted">Active platform share</dt>
            <dd className="font-semibold">
              {basisPointsToPercentInput(commissionBps)}%
            </dd>
          </div>
          <div>
            <dt className="text-muted">Active seller share</dt>
            <dd className="font-semibold">
              {basisPointsToPercentInput(10_000 - commissionBps)}%
            </dd>
          </div>
          <div>
            <dt className="text-muted">Active payout cadence</dt>
            <dd className="font-semibold">
              Every {payoutIntervalDays}{' '}
              {payoutIntervalDays === 1 ? 'day' : 'days'}
            </dd>
          </div>
        </dl>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Platform share (%)"
            htmlFor="payment-platform-share"
            hint={
              proposed.ok && proposed.value <= 10_000
                ? `Proposed seller share ${basisPointsToPercentInput(10_000 - proposed.value)}%.`
                : undefined
            }
          >
            <Input
              ref={shareField}
              inputMode="decimal"
              value={percent}
              onChange={(event) => setPercent(event.target.value)}
              readOnly={pending || Boolean(challenge)}
            />
          </Field>
          <Field label="Payout cadence" htmlFor="payment-payout-cadence">
            <Select
              value={interval}
              onChange={(event) => setInterval(event.target.value)}
              disabled={pending || Boolean(challenge)}
            >
              <option value="1">Every day</option>
              <option value="5">Every 5 days</option>
              <option value="7">Every 7 days</option>
            </Select>
          </Field>
        </div>
        {challenge ? (
          <Field
            label="Email confirmation code"
            htmlFor="payment-confirmation-code"
            hint="Check your email for a six-digit code. It expires in 10 minutes."
          >
            <Input
              ref={codeField}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              readOnly={pending}
            />
          </Field>
        ) : null}
        {error ? <Notice title={error} tone="danger" /> : null}
        {notice ? <Notice title={notice} tone="success" /> : null}
        <div className="flex flex-wrap gap-3">
          {challenge ? (
            <>
              <Button type="submit" disabled={pending}>
                {pending ? 'Confirming…' : 'Confirm payment settings'}
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={pending}
                onClick={() => {
                  setChallenge(null)
                  setCode('')
                  setError(null)
                  shareField.current?.focus()
                }}
              >
                Edit proposal
              </Button>
            </>
          ) : (
            <Button type="submit" disabled={pending || !ready}>
              {pending ? 'Requesting code…' : 'Save and email code'}
            </Button>
          )}
        </div>
      </form>
    </Card>
  )
}
