'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Card, Notice } from '@/components/ui/feedback'
import { apiRequest } from '@/lib/api-client'
import { formatIndianDate } from '@/lib/format'
import { useClientReady } from '@/lib/use-client-ready'

export function OrderAcknowledgement({
  orderId,
  acknowledgedAt,
  canAcknowledge,
}: {
  orderId: string
  acknowledgedAt: string | null
  canAcknowledge: boolean
}) {
  const router = useRouter()
  const ready = useClientReady()
  const [saved, setSaved] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const date = acknowledgedAt ?? saved

  if (!date && !canAcknowledge) return null
  return (
    <Card className="grid gap-3">
      <h2 className="text-lg font-semibold">Order acknowledgement</h2>
      {date ? (
        <output>
          Acknowledged on {formatIndianDate(date, { includeTime: true })}
        </output>
      ) : (
        <>
          <p className="text-sm text-muted">
            Confirm that you have seen this order.
          </p>
          <div>
            <Button
              disabled={!ready || pending}
              onClick={async () => {
                setPending(true)
                setError(null)
                try {
                  const result = await apiRequest<{ acknowledgedAt: string }>(
                    `/api/seller/orders/${orderId}/acknowledgement`,
                    { method: 'POST' },
                  )
                  setSaved(result.acknowledgedAt)
                  router.refresh()
                } catch (cause) {
                  setError(
                    cause instanceof Error
                      ? cause.message
                      : 'Could not acknowledge the order',
                  )
                } finally {
                  setPending(false)
                }
              }}
            >
              {pending ? 'Acknowledging…' : 'Acknowledge order'}
            </Button>
          </div>
        </>
      )}
      {error ? (
        <Notice tone="danger" title="Order acknowledgement failed">
          {error}
        </Notice>
      ) : null}
    </Card>
  )
}
