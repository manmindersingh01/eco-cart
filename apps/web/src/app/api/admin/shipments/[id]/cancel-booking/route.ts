import { cancelCourierBooking } from '@ecokart/core'
import { clientIp, handleErrors } from '@/lib/api'
import { getDatabase } from '@/lib/db'
import { requireAdmin } from '@/lib/request-context'
import { getShiprocket } from '@/lib/shiprocket'

type Route = RouteContext<'/api/admin/shipments/[id]/cancel-booking'>

/** Cancels a parcel's Shiprocket pickup for its seller, before collection. */
export const POST = handleErrors(async (request: Request, route: Route) => {
  const { context } = await requireAdmin(request.headers)
  const { id } = await route.params
  const result = await cancelCourierBooking(
    getDatabase(),
    { shiprocket: getShiprocket() },
    context,
    id,
    clientIp(request),
  )
  return Response.json(result)
})
