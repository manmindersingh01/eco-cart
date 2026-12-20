import { cancelOwnOrder } from '@ecokart/core'
import { handleErrors, readOptionalJsonBody } from '@/lib/api'
import { getDatabase } from '@/lib/db'
import { getJobQueue } from '@/lib/queue'
import { getShiprocket } from '@/lib/shiprocket'
import { requireBuyer } from '@/lib/request-context'
import { getStorage } from '@/lib/storage'

type Route = RouteContext<'/api/account/orders/[id]/cancel'>

/**
 * The buyer cancels their order until the courier has collected anything
 * in it, which also cancels any pickup booked for it:
 * `{ "reason"?: "Ordered the wrong size" }`.
 */
export const POST = handleErrors(async (request: Request, route: Route) => {
  const { context } = await requireBuyer(request.headers)
  const { id } = await route.params
  const input = await readOptionalJsonBody(request)
  const order = await cancelOwnOrder(
    getDatabase(),
    {
      queue: await getJobQueue(),
      photos: getStorage(),
      shiprocket: getShiprocket(),
    },
    context,
    id,
    input,
  )
  return Response.json({ order })
})
