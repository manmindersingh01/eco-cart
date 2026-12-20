import {
  loadAuthConfig,
  requestPaymentSettingsChange,
  withContext,
} from '@ecokart/core'
import { clientIp, handleErrors, readJsonBody } from '@/lib/api'
import { getDatabase } from '@/lib/db'
import { getJobQueue } from '@/lib/queue'
import { requireAdmin } from '@/lib/request-context'

export const POST = handleErrors(async (request: Request) => {
  const { session, context } = await requireAdmin(request.headers)
  const body = await readJsonBody(request)
  const queue = await getJobQueue()
  const { encryptionKey } = loadAuthConfig()
  const change = await withContext(getDatabase(), context, (tx) =>
    requestPaymentSettingsChange(
      tx,
      context,
      session.user,
      body,
      queue,
      encryptionKey,
      clientIp(request),
    ),
  )
  return Response.json(change, { status: 202 })
})
