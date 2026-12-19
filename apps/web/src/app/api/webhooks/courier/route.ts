import { handleCourierWebhook, ValidationError } from '@ecokart/core'
import { handleErrors } from '@/lib/api'
import { getDatabase } from '@/lib/db'
import { getJobQueue } from '@/lib/queue'
import { getShiprocket } from '@/lib/shiprocket'

/** A delivery is a few kilobytes; anything far bigger is not one. */
const MAX_BODY_BYTES = 256 * 1024

/**
 * Shiprocket's tracking webhook (design doc 6.4, backend spec step 21). The
 * address avoids the words Shiprocket refuses in webhook addresses, such as
 * "shiprocket" and "sr". Shiprocket sends the token typed into its webhook
 * settings as x-api-key, and wants 200 for every delivery it should not
 * send again: one that was handled, was a repeat, or is about a parcel we
 * do not know. One that could not be processed answers 500.
 */
export const POST = handleErrors(async (request: Request) => {
  const rawBody = await request.text()
  if (Buffer.byteLength(rawBody) > MAX_BODY_BYTES) {
    throw new ValidationError('The webhook body is too large')
  }
  const outcome = await handleCourierWebhook(
    getDatabase(),
    { queue: await getJobQueue(), shiprocket: getShiprocket() },
    { token: request.headers.get('x-api-key'), rawBody },
  )
  return Response.json({ outcome })
})
