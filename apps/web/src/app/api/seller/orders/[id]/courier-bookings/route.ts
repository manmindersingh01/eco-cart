import { requestCourierBooking } from '@ecokart/core'
import { handleErrors, readJsonBody } from '@/lib/api'
import { getDatabase } from '@/lib/db'
import { getJobQueue } from '@/lib/queue'
import { requireSeller } from '@/lib/request-context'
import { getShiprocket } from '@/lib/shiprocket'
import { getStorage } from '@/lib/storage'

type Route = RouteContext<'/api/seller/orders/[id]/courier-bookings'>

/**
 * Asks Shiprocket to collect some of the seller's lines in one parcel:
 * `{ "lineIds": [...], "weightGrams": 750, "lengthCm": 30, "breadthCm": 20,
 * "heightCm": 10 }`. Answers 202 with the order, whose new parcel is
 * `booking` until the worker has its courier and AWB.
 */
export const POST = handleErrors(async (request: Request, route: Route) => {
  const { context } = await requireSeller(request.headers)
  const { id } = await route.params
  const input = await readJsonBody(request)
  const order = await requestCourierBooking(
    getDatabase(),
    {
      queue: await getJobQueue(),
      photos: getStorage(),
      courierBooking: getShiprocket() !== null,
    },
    context,
    id,
    input,
  )
  return Response.json({ order }, { status: 202 })
})
