import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import {
  addresses,
  brands,
  categories,
  coupons,
  orderItems,
  orders,
  platformSettings,
  productImages,
  productVariants,
  products,
  returnRequests,
  sellerLedgerEntries,
  sellers,
  users,
} from '../db/schema/index.ts'
import type { OrderToInvoice } from '../modules/invoices/types.ts'

/*
 * Test data, inserted as the database owner so row-level security does not
 * apply. Application code reads and writes users only through Better Auth;
 * tests insert them directly because they only need the row to exist.
 * Every value is unique, so test files can run in parallel on one database.
 */

const uniqueSuffix = () => randomUUID().replaceAll('-', '').slice(0, 10)

export async function createTestUser(
  db: Database,
  role: 'buyer' | 'seller' | 'admin' = 'buyer',
) {
  const suffix = uniqueSuffix()
  const [user] = await db
    .insert(users)
    .values({
      name: `Test ${role} ${suffix}`,
      email: `${role}-${suffix}@example.test`,
      emailVerified: true,
      role,
    })
    .returning()
  return user!
}

export async function createTestSeller(
  db: Database,
  status: 'pending' | 'approved' | 'suspended' = 'approved',
) {
  const owner = await createTestUser(db, 'seller')
  const suffix = uniqueSuffix()
  const [seller] = await db
    .insert(sellers)
    .values({
      ownerUserId: owner.id,
      slug: `seller-${suffix}`,
      displayName: `Seller ${suffix}`,
      legalName: `Seller ${suffix} Private Limited`,
      line1: '12 MG Road',
      city: 'Pune',
      stateCode: '27',
      pincode: '411001',
      supportEmail: `support-${suffix}@example.test`,
      supportPhone: '+919800000000',
      invoicePrefix: (await testInvoicePrefixes(db))[0]!,
      status,
    })
    .returning()
  return { owner, seller: seller! }
}

/**
 * Free invoice prefixes such as T01A, unique within the test run. Prefixes
 * have only 4 characters, so the test database counts them out
 * (testing/database.ts) instead of leaving them to chance.
 */
export async function testInvoicePrefixes(
  db: Database,
  count = 1,
): Promise<string[]> {
  const result = await db.execute<{ n: string }>(
    sql`select nextval('test_invoice_prefixes') as n from generate_series(1, ${count})`,
  )
  return result.rows.map(
    ({ n }) => `T${Number(n).toString(36).toUpperCase().padStart(3, '0')}`,
  )
}

export async function createTestCategory(db: Database) {
  const suffix = uniqueSuffix()
  const [category] = await db
    .insert(categories)
    .values({
      name: `Category ${suffix}`,
      slug: `category-${suffix}`,
      gstRateBps: 1800,
      defaultHsnCode: '3924',
    })
    .returning()
  return category!
}

export async function createTestBrand(db: Database, isActive = true) {
  const suffix = uniqueSuffix()
  const [brand] = await db
    .insert(brands)
    .values({ name: `Brand ${suffix}`, slug: `brand-${suffix}`, isActive })
    .returning()
  return brand!
}

/** A product with one variant priced at ₹500 (MRP ₹600) and 5 in stock. */
export async function createTestProduct(
  db: Database,
  options: {
    sellerId: string
    categoryId: string
    brandId?: string
    status?: 'draft' | 'pending_review' | 'approved' | 'rejected' | 'archived'
    /**
     * When it was first approved (storefront lists show only published
     * products); null for one that never was.
     */
    publishedAt?: Date | null
  },
) {
  const suffix = uniqueSuffix()
  const status = options.status ?? 'approved'
  const [product] = await db
    .insert(products)
    .values({
      sellerId: options.sellerId,
      categoryId: options.categoryId,
      brandId: options.brandId ?? null,
      title: `Bamboo bottle ${suffix}`,
      slug: `bamboo-bottle-${suffix}`,
      status,
      // An approved product has been published (backend spec step 7).
      publishedAt:
        options.publishedAt !== undefined
          ? options.publishedAt
          : status === 'approved' || status === 'archived'
            ? new Date()
            : null,
      hsnCode: '3924',
      gstRateBps: 1800,
      minPricePaise: 50_000,
      maxPricePaise: 50_000,
      minMrpPaise: 60_000,
      totalStock: 5,
      searchText: `bamboo bottle ${suffix}`,
    })
    .returning()
  const [variant] = await db
    .insert(productVariants)
    .values({
      productId: product!.id,
      sku: `SKU-${suffix}`,
      pricePaise: 50_000,
      mrpPaise: 60_000,
      stock: 5,
      // Packed for the courier, as a listing needs before it goes on sale.
      packageWeightGrams: 400,
      packageLengthCm: 20,
      packageBreadthCm: 10,
      packageHeightCm: 8,
    })
    .returning()
  return { product: product!, variant: variant! }
}

/**
 * A confirmed order with one ₹500 line per product, each from its own
 * seller. The amounts satisfy every money check on the two tables.
 */
export async function createTestOrder(
  db: Database,
  options: {
    buyerId: string
    lines: {
      sellerId: string
      productId: string
      variantId: string
    }[]
  },
) {
  const unitPricePaise = 50_000
  // 18% GST back-calculated from the tax-inclusive price.
  const taxablePaise = Math.round((unitPricePaise * 10_000) / 11_800)
  const taxPaise = unitPricePaise - taxablePaise
  const subtotalPaise = unitPricePaise * options.lines.length

  const [order] = await db
    .insert(orders)
    .values({
      orderNumber: `EK-TEST-${uniqueSuffix()}`,
      userId: options.buyerId,
      status: 'confirmed',
      paymentMethod: 'cod',
      subtotalPaise,
      taxPaise: taxPaise * options.lines.length,
      totalPaise: subtotalPaise,
      shippingAddress: {
        fullName: 'Asha Patil',
        phone: '+919800000001',
        line1: '4 FC Road',
        line2: null,
        landmark: null,
        city: 'Pune',
        stateCode: '27',
        pincode: '411004',
      },
      buyerName: 'Asha Patil',
      buyerPhone: '+919800000001',
    })
    .returning()

  const items = await db
    .insert(orderItems)
    .values(
      options.lines.map((line) => ({
        orderId: order!.id,
        sellerId: line.sellerId,
        productId: line.productId,
        variantId: line.variantId,
        title: 'Bamboo bottle',
        sku: 'SKU',
        options: {},
        hsnCode: '3924',
        gstRateBps: 1800,
        unitPricePaise,
        unitMrpPaise: 60_000,
        quantity: 1,
        lineTotalPaise: unitPricePaise,
        taxablePaise,
        taxPaise,
        commissionBps: 1000,
        commissionPaise: 5_000,
      })),
    )
    .returning()

  return { order: order!, items }
}

/**
 * A photo of the product in the given state, as if the worker had processed
 * it, so a listing can be submitted for review (backend spec step 7).
 */
export async function createTestPhoto(
  db: Database,
  productId: string,
  status: 'processing' | 'ready' | 'failed' = 'ready',
) {
  const id = randomUUID()
  const [photo] = await db
    .insert(productImages)
    .values({
      id,
      productId,
      storageKey: `images/${id}`,
      status,
      ...(status === 'ready'
        ? { contentHash: `hash-${id}`, width: 1200, height: 1200 }
        : {}),
      ...(status === 'failed' ? { failureReason: 'The file is damaged' } : {}),
    })
    .returning()
  return photo!
}

/**
 * A saved delivery address in Pune (Maharashtra, 27). It is the buyer's
 * default unless it is deleted or `isDefault` says otherwise; the database
 * allows only one live default per buyer.
 */
export async function createTestAddress(
  db: Database,
  options: {
    userId: string
    isDefault?: boolean
    stateCode?: string
    deleted?: boolean
  },
) {
  const [address] = await db
    .insert(addresses)
    .values({
      userId: options.userId,
      fullName: 'Asha Patil',
      phone: '+919800000001',
      line1: '4 FC Road',
      city: 'Pune',
      stateCode: options.stateCode ?? '27',
      pincode: '411004',
      isDefault: options.isDefault ?? !options.deleted,
      deletedAt: options.deleted ? new Date() : null,
    })
    .returning()
  return address!
}

// Invoices (backend spec step 14).

/** An approved seller that can issue invoices: a GSTIN and PAN for its state. */
export async function createTestInvoicingSeller(
  db: Database,
  options: { stateCode?: string } = {},
) {
  const stateCode = options.stateCode ?? '27'
  const { owner, seller } = await createTestSeller(db, 'approved')
  const [ready] = await db
    .update(sellers)
    .set({
      stateCode,
      gstin: `${stateCode}AAACE1234F1Z5`,
      pan: 'AAACE1234F',
      approvedAt: new Date(),
    })
    .where(eq(sellers.id, seller.id))
    .returning()
  return { owner, seller: ready! }
}

export interface TestOrderLine {
  sellerId: string
  productId: string
  variantId: string
  title?: string
  options?: Record<string, string>
  hsnCode?: string
  gstRateBps?: number
  unitPricePaise?: number
  quantity?: number
  discountSharePaise?: number
  status?: string
}

/**
 * An order with lines priced as given (by default one ₹500 unit at 18%),
 * delivered in `shippingStateCode`. Tax is back-calculated from each line's
 * tax-inclusive amount after its discount, as checkout does. Lines are
 * inserted one at a time, so they keep the given order.
 */
export async function createTestOrderWithLines(
  db: Database,
  options: {
    buyerId: string
    lines: TestOrderLine[]
    shippingStateCode?: string
    paymentMethod?: 'razorpay' | 'cod'
    status?: 'pending_payment' | 'confirmed' | 'cancelled' | 'completed'
  },
) {
  const lines = options.lines.map((line) => {
    const gstRateBps = line.gstRateBps ?? 1800
    const unitPricePaise = line.unitPricePaise ?? 50_000
    const quantity = line.quantity ?? 1
    const discountSharePaise = line.discountSharePaise ?? 0
    const lineTotalPaise = unitPricePaise * quantity
    const net = lineTotalPaise - discountSharePaise
    const taxablePaise = Math.round((net * 10_000) / (10_000 + gstRateBps))
    return {
      ...line,
      gstRateBps,
      unitPricePaise,
      quantity,
      discountSharePaise,
      lineTotalPaise,
      taxablePaise,
      taxPaise: net - taxablePaise,
      commissionPaise: Math.floor(net / 10),
    }
  })
  const sum = (amount: (line: (typeof lines)[number]) => number) =>
    lines.reduce((total, line) => total + amount(line), 0)
  const subtotalPaise = sum((line) => line.lineTotalPaise)
  const discountPaise = sum((line) => line.discountSharePaise)

  const [order] = await db
    .insert(orders)
    .values({
      orderNumber: `EK-TEST-${uniqueSuffix()}`,
      userId: options.buyerId,
      status: options.status ?? 'confirmed',
      paymentMethod: options.paymentMethod ?? 'razorpay',
      subtotalPaise,
      discountPaise,
      taxPaise: sum((line) => line.taxPaise),
      totalPaise: subtotalPaise - discountPaise,
      shippingAddress: {
        fullName: 'Asha Patil',
        phone: '+919800000001',
        line1: '4 FC Road',
        line2: 'Shivajinagar',
        landmark: null,
        city: 'Pune',
        stateCode: options.shippingStateCode ?? '27',
        pincode: '411004',
      },
      buyerName: 'Asha Patil',
      buyerPhone: '+919800000001',
      buyerEmail: 'asha@example.test',
    })
    .returning()

  const items = []
  for (const line of lines) {
    const [item] = await db
      .insert(orderItems)
      .values({
        orderId: order!.id,
        sellerId: line.sellerId,
        productId: line.productId,
        variantId: line.variantId,
        title: line.title ?? 'Bamboo bottle',
        sku: `SKU-${uniqueSuffix()}`,
        options: line.options ?? {},
        hsnCode: line.hsnCode ?? '3924',
        gstRateBps: line.gstRateBps,
        unitPricePaise: line.unitPricePaise,
        unitMrpPaise: line.unitPricePaise,
        quantity: line.quantity,
        lineTotalPaise: line.lineTotalPaise,
        discountSharePaise: line.discountSharePaise,
        taxablePaise: line.taxablePaise,
        taxPaise: line.taxPaise,
        commissionBps: 1000,
        commissionPaise: line.commissionPaise,
        ...(line.status ? { status: line.status } : {}),
      })
      .returning()
    items.push(item!)
  }
  return { order: order!, items }
}

/**
 * What payment confirmation (step 12) hands to `issueInvoices` for an order
 * made above: the order's frozen details and its lines in their order,
 * without cancelled ones.
 */
export function orderToInvoiceFor(
  order: typeof orders.$inferSelect,
  items: (typeof orderItems.$inferSelect)[],
): OrderToInvoice {
  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    placedAt: order.placedAt,
    paymentMethod: order.paymentMethod === 'cod' ? 'cod' : 'razorpay',
    buyer: {
      userId: order.userId,
      name: order.buyerName,
      shippingAddress: order.shippingAddress,
    },
    lines: items.filter((item) => item.status !== 'cancelled'),
  }
}

// Cart and checkout (backend spec steps 11 and 12).

/**
 * The commercial settings carts and checkout read: ₹49 delivery, free from
 * ₹499, and 10% commission. The settings tests empty this table, so they
 * run against a database of their own (vitest.config.ts).
 */
export const TEST_SETTINGS = {
  delivery_charge_paise: 4_900,
  free_delivery_threshold_paise: 49_900,
  commission_bps: 1_000,
} as const

export async function saveTestSettings(db: Database) {
  for (const [key, value] of Object.entries(TEST_SETTINGS)) {
    await db
      .insert(platformSettings)
      .values({ key, value })
      .onConflictDoUpdate({ target: platformSettings.key, set: { value } })
  }
}

/** A coupon with a unique code: 10% off, at most ₹100, on ₹500 or more. */
export async function createTestCoupon(
  db: Database,
  createdBy: string,
  overrides: Partial<typeof coupons.$inferInsert> = {},
) {
  const [coupon] = await db
    .insert(coupons)
    .values({
      code: `TEST${uniqueSuffix().toUpperCase()}`,
      description: '10% off',
      discountType: 'percent',
      discountValue: 1_000,
      minOrderPaise: 50_000,
      maxDiscountPaise: 10_000,
      createdBy,
      ...overrides,
    })
    .returning()
  return coupon!
}

// Returns (step 15).

/**
 * A return request on a one-line order from `sellerId`, as if the buyer had
 * opened it, for tests of what hangs off a return.
 */
export async function createTestReturnRequest(
  db: Database,
  options: { buyerId: string; sellerId: string },
) {
  const category = await createTestCategory(db)
  const { product, variant } = await createTestProduct(db, {
    sellerId: options.sellerId,
    categoryId: category.id,
  })
  const { order, items } = await createTestOrder(db, {
    buyerId: options.buyerId,
    lines: [
      {
        sellerId: options.sellerId,
        productId: product.id,
        variantId: variant.id,
      },
    ],
  })
  const [returnRequest] = await db
    .insert(returnRequests)
    .values({
      orderId: order.id,
      orderItemId: items[0]!.id,
      userId: options.buyerId,
      sellerId: options.sellerId,
      quantity: 1,
      reasonCode: 'damaged',
    })
    .returning()
  return { order, item: items[0]!, returnRequest: returnRequest! }
}

// Seller money (step 15).

export interface TestLedgerEntry {
  entryType:
    | 'sale'
    | 'commission'
    | 'refund_reversal'
    | 'commission_reversal'
    | 'payout'
    | 'adjustment'
  amountPaise: number
  description?: string
  reference?: string
  orderId?: string
  createdAt?: Date
}

/**
 * Ledger entries for `sellerId`, inserted together, so entries without a
 * `createdAt` share the same time and are told apart only by id.
 */
export async function addTestLedgerEntries(
  db: Database,
  sellerId: string,
  entries: TestLedgerEntry[],
) {
  return db
    .insert(sellerLedgerEntries)
    .values(
      entries.map((entry) => ({
        sellerId,
        entryType: entry.entryType,
        amountPaise: entry.amountPaise,
        description: entry.description ?? `Test ${entry.entryType}`,
        reference:
          entry.reference ??
          (entry.entryType === 'payout' ? `TEST-${uniqueSuffix()}` : null),
        orderId: entry.orderId ?? null,
        ...(entry.createdAt ? { createdAt: entry.createdAt } : {}),
      })),
    )
    .returning()
}
