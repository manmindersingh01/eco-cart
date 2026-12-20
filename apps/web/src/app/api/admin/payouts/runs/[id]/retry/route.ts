import { retryPayoutRun, withContext } from '@ecokart/core'
import { clientIp, handleErrors } from '@/lib/api'
import { getDatabase } from '@/lib/db'
import { requireAdmin } from '@/lib/request-context'

export const POST = handleErrors(
  async (
    request: Request,
    route: RouteContext<'/api/admin/payouts/runs/[id]/retry'>,
  ) => {
    const { context } = await requireAdmin(request.headers)
    const { id } = await route.params
    await withContext(getDatabase(), context, (tx) =>
      retryPayoutRun(tx, context, id, clientIp(request)),
    )
    return Response.json({ status: 'pending' }, { status: 202 })
  },
)
