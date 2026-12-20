import {
  ConflictError,
  ValidationError,
  confirmPaymentSettingsChange,
  loadAuthConfig,
  withContext,
} from '@ecokart/core'
import { clientIp, handleErrors, readJsonBody } from '@/lib/api'
import { getDatabase } from '@/lib/db'
import { requireAdmin } from '@/lib/request-context'

export const POST = handleErrors(async (request: Request) => {
  const { session, context } = await requireAdmin(request.headers)
  const body = await readJsonBody(request)
  const { encryptionKey } = loadAuthConfig()
  const result = await withContext(getDatabase(), context, (tx) =>
    confirmPaymentSettingsChange(
      tx,
      context,
      session.user,
      body,
      encryptionKey,
      clientIp(request),
    ),
  )
  // Commit failed attempts and expired challenges before returning the error.
  if (result.status === 'incorrect')
    throw new ValidationError('That code is incorrect. Try again.')
  if (result.status === 'unavailable')
    throw new ConflictError(
      'This code can no longer be used. Request a new code.',
    )
  if (result.status === 'stale')
    throw new ConflictError(
      'Payment settings changed. Review the active values and try again.',
    )
  return Response.json({ saved: true })
})
