import { cancelCourierBooking } from '@ecokart/core'
import { handleErrors } from '@/lib/api'
import { getDatabase } from '@/lib/db'
import { requireSeller } from '@/lib/request-context'
import { getShiprocket } from '@/lib/shiprocket'

type Route = RouteContext<'/api/seller/shipments/[id]/cancel-booking'>

/**
 * Cancels the Shiprocket pickup of one of the seller's parcels before the
 * courier collects it; its lines go back to waiting for dispatch.
 */
export const POST = handleErrors(async (request: Request, route: Route) => {
  const { context } = await requireSeller(request.headers)
  const { id } = await route.params
  const result = await cancelCourierBooking(
    getDatabase(),
    { shiprocket: getShiprocket() },
    context,
    id,
  )
  return Response.json(result)
})
