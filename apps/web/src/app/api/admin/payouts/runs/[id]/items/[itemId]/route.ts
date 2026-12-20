import { resolvePayoutBatchItem, withContext } from '@ecokart/core'
import { clientIp, handleErrors, readJsonBody } from '@/lib/api'
import { getDatabase } from '@/lib/db'
import { requireAdmin } from '@/lib/request-context'

export const POST = handleErrors(
  async (
    request: Request,
    route: RouteContext<'/api/admin/payouts/runs/[id]/items/[itemId]'>,
  ) => {
    const { context } = await requireAdmin(request.headers)
    const { id, itemId } = await route.params
    const body = await readJsonBody(request)
    const result = await withContext(getDatabase(), context, (tx) =>
      resolvePayoutBatchItem(tx, context, id, itemId, body, clientIp(request)),
    )
    return Response.json(result)
  },
)
