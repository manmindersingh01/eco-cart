import { acknowledgeSellerOrder, withContext } from '@ecokart/core'
import { handleErrors } from '@/lib/api'
import { getDatabase } from '@/lib/db'
import { requireSeller } from '@/lib/request-context'

export const POST = handleErrors(
  async (
    request: Request,
    route: RouteContext<'/api/seller/orders/[id]/acknowledgement'>,
  ) => {
    const { context } = await requireSeller(request.headers)
    const { id } = await route.params
    const acknowledgedAt = await withContext(getDatabase(), context, (tx) =>
      acknowledgeSellerOrder(tx, context, id),
    )
    return Response.json({ acknowledgedAt })
  },
)
