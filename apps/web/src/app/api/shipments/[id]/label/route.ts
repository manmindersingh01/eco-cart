import { getShippingLabel } from '@ecokart/core'
import { handleErrors } from '@/lib/api'
import { getDatabase } from '@/lib/db'
import { areaOf, requireSignedIn } from '@/lib/request-context'
import { getStorage } from '@/lib/storage'

/**
 * Sends the browser to a five-minute signed link to a Shiprocket parcel's
 * shipping label, for its seller (`?as=seller`, areaOf) or an
 * administrator. 409 while the parcel has no label.
 */
export const GET = handleErrors(
  async (
    request: Request,
    route: RouteContext<'/api/shipments/[id]/label'>,
  ) => {
    const { context } = await requireSignedIn(request.headers, areaOf(request))
    const { id } = await route.params
    const { url } = await getShippingLabel(
      getDatabase(),
      getStorage(),
      context,
      id,
    )
    // The link expires, so no cache may keep the redirect.
    return new Response(null, {
      status: 302,
      headers: { location: url, 'cache-control': 'no-store' },
    })
  },
)
