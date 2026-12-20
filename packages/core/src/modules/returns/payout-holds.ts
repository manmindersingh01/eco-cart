import { and, eq, exists, inArray } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import type { Transaction } from '../../db/client.ts'
import { returnRequests } from '../../db/schema/index.ts'

export function hasOpenReturn(tx: Transaction, lineId: AnyPgColumn) {
  return exists(
    tx
      .select({ id: returnRequests.id })
      .from(returnRequests)
      .where(
        and(
          eq(returnRequests.orderItemId, lineId),
          inArray(returnRequests.status, ['requested', 'approved']),
        ),
      ),
  )
}
