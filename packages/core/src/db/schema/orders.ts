import { sql } from 'drizzle-orm'
import {
  bigserial,
  boolean,
  char,
  check,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core'
import { users } from './auth.ts'
import { coupons } from './cart.ts'
import { productVariants, products } from './catalogue.ts'
import {
  actorRoleCheck,
  createdAt,
  paise,
  timestamptz,
  updatedAt,
  uuidPrimaryKey,
} from './columns.ts'
import { refunds } from './payments.ts'
import {
  currentSellerId,
  currentUserId,
  fullAccess,
  isOrderBuyer,
  webInsert,
  webRole,
  webSelect,
  webUpdate,
  workerPolicy,
} from './rls.ts'
import { sellers } from './sellers.ts'

/** Snapshot of the delivery address taken at checkout. */
export interface ShippingAddressSnapshot {
  fullName: string
  phone: string
  line1: string
  line2: string | null
  landmark: string | null
  city: string
  stateCode: string
  pincode: string
}

/**
 * One buyer order, which can hold items from several sellers. The status only
 * tracks payment and cancellation; fulfilment lives on the items and
 * shipments (design doc 5.7).
 */
export const orders = pgTable(
  'orders',
  {
    id: uuidPrimaryKey(),
    orderNumber: text('order_number').notNull().unique(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    status: text('status').notNull(),
    paymentMethod: text('payment_method').notNull(),
    subtotalPaise: paise('subtotal_paise').notNull(),
    discountPaise: paise('discount_paise').notNull().default(0),
    deliveryPaise: paise('delivery_paise').notNull().default(0),
    taxPaise: paise('tax_paise').notNull(),
    totalPaise: paise('total_paise').notNull(),
    couponId: uuid('coupon_id').references(() => coupons.id),
    couponCode: text('coupon_code'),
    shippingAddress: jsonb('shipping_address')
      .$type<ShippingAddressSnapshot>()
      .notNull(),
    buyerName: text('buyer_name').notNull(),
    buyerPhone: text('buyer_phone').notNull(),
    buyerEmail: text('buyer_email'),
    placedAt: timestamptz('placed_at').notNull().defaultNow(),
    paidAt: timestamptz('paid_at'),
    cancelledAt: timestamptz('cancelled_at'),
    completedAt: timestamptz('completed_at'),
    cancelReason: text('cancel_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('orders_user_id_created_at_idx').on(
      t.userId,
      t.createdAt.desc(),
      t.id.desc(),
    ),
    index('orders_status_created_at_idx').on(t.status, t.createdAt, t.id),
    // The administrators' list of every order, newest first.
    index('orders_created_at_idx').on(t.createdAt.desc(), t.id.desc()),
    check(
      'orders_status_check',
      sql`status in ('pending_payment', 'confirmed', 'cancelled', 'completed')`,
    ),
    check(
      'orders_payment_method_check',
      sql`payment_method in ('razorpay', 'cod')`,
    ),
    check(
      'orders_amounts_check',
      sql`subtotal_paise >= 0 and discount_paise >= 0 and delivery_paise >= 0 and tax_paise >= 0 and discount_paise <= subtotal_paise`,
    ),
    // Prices are tax inclusive, so tax is already inside the subtotal.
    check(
      'orders_total_check',
      sql`total_paise = subtotal_paise - discount_paise + delivery_paise`,
    ),
    webSelect(
      sql`user_id = ${currentUserId} or ${fullAccess} or app.is_order_seller(orders.id)`,
    ),
    webInsert(sql`user_id = ${currentUserId} or ${fullAccess}`),
    webUpdate(fullAccess),
    workerPolicy(),
  ],
).enableRLS()

/**
 * One parcel from one seller (design doc 5.7 and 6.4). A seller records a
 * parcel sent with their own courier (`manual`), or books it with
 * Shiprocket, which assigns the courier and the tracking number (AWB) and
 * then reports its progress.
 */
export const shipments = pgTable(
  'shipments',
  {
    id: uuidPrimaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => sellers.id),
    provider: text('provider').notNull().default('manual'),
    courierName: text('courier_name').notNull(),
    // Null while a Shiprocket booking waits for its AWB.
    trackingNumber: text('tracking_number'),
    trackingUrl: text('tracking_url'),
    status: text('status').notNull().default('dispatched'),
    // The packed parcel, which Shiprocket charges by; null for manual ones.
    weightGrams: integer('weight_grams'),
    lengthCm: integer('length_cm'),
    breadthCm: integer('breadth_cm'),
    heightCm: integer('height_cm'),
    // Shiprocket's own order and shipment ids, kept as the text it sent.
    providerOrderId: text('provider_order_id'),
    providerShipmentId: text('provider_shipment_id'),
    // What the courier collects on delivery: the parcel's share of a cash
    // on delivery order, 0 for one paid online; null for manual parcels.
    collectPaise: paise('collect_paise'),
    // What the courier last reported, in its own words, such as IN TRANSIT.
    courierStatus: text('courier_status'),
    courierStatusAt: timestamptz('courier_status_at'),
    // When the tracking refresh job last asked Shiprocket about it.
    trackingCheckedAt: timestamptz('tracking_checked_at'),
    // The shipping label PDF, copied into the private bucket.
    labelStorageKey: text('label_storage_key'),
    // Why a booking failed, for the seller.
    failureReason: text('failure_reason'),
    dispatchedAt: timestamptz('dispatched_at').notNull().defaultNow(),
    // When the courier collected a Shiprocket parcel; the buyer is told it
    // has shipped then, as on other marketplaces.
    pickedUpAt: timestamptz('picked_up_at'),
    deliveredAt: timestamptz('delivered_at'),
    cancelledAt: timestamptz('cancelled_at'),
    returnedAt: timestamptz('returned_at'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('shipments_order_id_seller_id_idx').on(t.orderId, t.sellerId),
    // Tracking updates find their parcel by its AWB.
    index('shipments_provider_tracking_number_idx')
      .on(t.provider, t.trackingNumber)
      .where(sql`tracking_number is not null`),
    // The tracking refresh job takes the parcels it checked longest ago.
    index('shipments_courier_refresh_idx')
      .on(t.status, t.trackingCheckedAt)
      .where(sql`provider = 'shiprocket'`),
    check(
      'shipments_status_check',
      sql`status in ('booking', 'booking_failed', 'dispatched', 'delivered', 'cancelled', 'returned')`,
    ),
    check(
      'shipments_provider_check',
      sql`provider in ('manual', 'shiprocket')`,
    ),
    check(
      'shipments_tracking_number_check',
      sql`tracking_number is not null or status in ('booking', 'booking_failed', 'cancelled')`,
    ),
    check(
      'shipments_manual_status_check',
      sql`provider <> 'manual' or status in ('dispatched', 'delivered')`,
    ),
    check(
      'shipments_parcel_check',
      sql`provider <> 'shiprocket' or (weight_grams between 1 and 100000 and length_cm between 1 and 500 and breadth_cm between 1 and 500 and height_cm between 1 and 500 and collect_paise >= 0)`,
    ),
    webSelect(
      sql`seller_id = ${currentSellerId} or ${fullAccess} or ${isOrderBuyer('shipments.order_id')}`,
    ),
    webInsert(sql`seller_id = ${currentSellerId} or ${fullAccess}`),
    webUpdate(sql`seller_id = ${currentSellerId} or ${fullAccess}`),
    workerPolicy(),
  ],
).enableRLS()

/** Everything the line shows is a snapshot taken at checkout (design doc 5.1). */
export const orderItems = pgTable(
  'order_items',
  {
    id: uuidPrimaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => sellers.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id),
    shipmentId: uuid('shipment_id').references(() => shipments.id),
    title: text('title').notNull(),
    sku: text('sku').notNull(),
    options: jsonb('options').$type<Record<string, string>>().notNull(),
    imageKey: text('image_key'),
    hsnCode: text('hsn_code').notNull(),
    gstRateBps: integer('gst_rate_bps').notNull(),
    unitPricePaise: paise('unit_price_paise').notNull(),
    unitMrpPaise: paise('unit_mrp_paise').notNull(),
    quantity: integer('quantity').notNull(),
    lineTotalPaise: paise('line_total_paise').notNull(),
    discountSharePaise: paise('discount_share_paise').notNull().default(0),
    taxablePaise: paise('taxable_paise').notNull(),
    taxPaise: paise('tax_paise').notNull(),
    commissionBps: integer('commission_bps').notNull(),
    commissionPaise: paise('commission_paise').notNull(),
    status: text('status').notNull().default('confirmed'),
    // 1, 2, 3 in the order the buyer added the items, so the order page and
    // the invoices list the lines as the cart did (backend spec step 12).
    lineNumber: integer('line_number').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('order_items_order_id_idx').on(t.orderId),
    check('order_items_line_number_check', sql`line_number > 0`),
    index('order_items_seller_id_status_created_at_idx').on(
      t.sellerId,
      t.status,
      t.createdAt.desc(),
      t.id.desc(),
    ),
    check(
      'order_items_status_check',
      sql`status in ('confirmed', 'dispatched', 'delivered', 'cancelled', 'return_requested', 'returned')`,
    ),
    check('order_items_quantity_check', sql`quantity > 0`),
    check(
      'order_items_prices_check',
      sql`unit_price_paise > 0 and unit_mrp_paise >= unit_price_paise`,
    ),
    check(
      'order_items_line_total_check',
      sql`line_total_paise = unit_price_paise * quantity`,
    ),
    check(
      'order_items_discount_share_check',
      sql`discount_share_paise between 0 and line_total_paise`,
    ),
    // Tax is back-calculated from the tax-inclusive amount after discount.
    check(
      'order_items_tax_check',
      sql`taxable_paise >= 0 and tax_paise >= 0 and taxable_paise + tax_paise = line_total_paise - discount_share_paise`,
    ),
    check(
      'order_items_gst_rate_bps_check',
      sql`gst_rate_bps between 0 and 10000`,
    ),
    check(
      'order_items_commission_check',
      sql`commission_bps between 0 and 10000 and commission_paise >= 0`,
    ),
    // Sellers see only their own lines; the buyer sees every line of the order.
    webSelect(
      sql`seller_id = ${currentSellerId} or ${fullAccess} or ${isOrderBuyer('order_items.order_id')}`,
    ),
    webInsert(fullAccess),
    webUpdate(sql`seller_id = ${currentSellerId} or ${fullAccess}`),
    workerPolicy(),
  ],
).enableRLS()

/**
 * What the courier reported about a Shiprocket parcel, oldest first
 * (design doc 6.4): append only, and each report is kept once however
 * often it arrives.
 */
export const shipmentTrackingEvents = pgTable(
  'shipment_tracking_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    shipmentId: uuid('shipment_id')
      .notNull()
      .references(() => shipments.id),
    // The courier's words, such as IN TRANSIT: Shiprocket's, not ours to list.
    courierStatus: text('courier_status').notNull(),
    statusCode: integer('status_code'),
    location: text('location'),
    // When the courier says it happened, in India time as Shiprocket sent it.
    happenedAt: timestamptz('happened_at'),
    source: text('source').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('shipment_tracking_events_shipment_id_idx').on(
      t.shipmentId,
      t.createdAt,
      t.id,
    ),
    unique('shipment_tracking_events_report_key')
      .on(t.shipmentId, t.courierStatus, t.happenedAt)
      .nullsNotDistinct(),
    check(
      'shipment_tracking_events_source_check',
      sql`source in ('webhook', 'refresh', 'booking')`,
    ),
    // Visible to whoever may see the parcel itself.
    webSelect(
      sql`${fullAccess} or exists (select 1 from shipments s where s.id = shipment_tracking_events.shipment_id)`,
    ),
    webInsert(fullAccess),
    workerPolicy(),
  ],
).enableRLS()

/**
 * The pickup addresses registered with Shiprocket, one per seller address:
 * a seller who moves gets a new one, so parcels already booked keep theirs.
 */
export const courierPickupLocations = pgTable(
  'courier_pickup_locations',
  {
    id: uuidPrimaryKey(),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => sellers.id),
    provider: text('provider').notNull(),
    // A hash of the address and contact details it was registered with.
    addressHash: text('address_hash').notNull(),
    // The nickname Shiprocket knows it by.
    locationName: text('location_name').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('courier_pickup_locations_address_key').on(
      t.provider,
      t.sellerId,
      t.addressHash,
    ),
    check(
      'courier_pickup_locations_provider_check',
      sql`provider = 'shiprocket'`,
    ),
    webSelect(fullAccess),
    workerPolicy(),
  ],
).enableRLS()

/** Append-only history of every order state change (design doc 5.7). */
export const orderEvents = pgTable(
  'order_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    orderItemId: uuid('order_item_id').references(() => orderItems.id),
    actorUserId: uuid('actor_user_id'),
    actorRole: text('actor_role').notNull(),
    eventType: text('event_type').notNull(),
    fromStatus: text('from_status'),
    toStatus: text('to_status'),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [
    index('order_events_order_id_created_at_idx').on(t.orderId, t.createdAt),
    check('order_events_actor_role_check', actorRoleCheck()),
    // Visible with the order, limited to the lines the viewer can see.
    webSelect(
      sql`${fullAccess} or (exists (select 1 from orders o where o.id = order_events.order_id) and (order_events.order_item_id is null or exists (select 1 from order_items oi where oi.id = order_events.order_item_id)))`,
    ),
    webInsert(
      sql`${fullAccess} or exists (select 1 from orders o where o.id = order_events.order_id)`,
    ),
    workerPolicy(),
  ],
).enableRLS()

const ownsAcknowledgement = sql`seller_id = ${currentSellerId}`

export const orderAcknowledgements = pgTable(
  'order_acknowledgements',
  {
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => sellers.id),
    actorUserId: uuid('actor_user_id')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.orderId, t.sellerId] }),
    webSelect(sql`${fullAccess} or (${ownsAcknowledgement})`),
    webInsert(sql`${ownsAcknowledgement} and actor_user_id = ${currentUserId}
      and exists (
        select 1 from order_items oi join orders o on o.id = oi.order_id
        where oi.order_id = order_acknowledgements.order_id
          and oi.seller_id = order_acknowledgements.seller_id
          and oi.status <> 'cancelled' and o.status = 'confirmed'
      )`),
    workerPolicy(),
  ],
).enableRLS()

export const returnRequests = pgTable(
  'return_requests',
  {
    id: uuidPrimaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    orderItemId: uuid('order_item_id')
      .notNull()
      .references(() => orderItems.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => sellers.id),
    quantity: integer('quantity').notNull(),
    reasonCode: text('reason_code').notNull(),
    reasonText: text('reason_text'),
    // Storage keys of the buyer's photos.
    images: jsonb('images')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    status: text('status').notNull().default('requested'),
    adminNote: text('admin_note'),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamptz('decided_at'),
    refundId: uuid('refund_id').references((): AnyPgColumn => refunds.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('return_requests_status_created_at_idx').on(
      t.status,
      t.createdAt,
      t.id,
    ),
    // The buyer's and the seller's lists of returns, newest first.
    index('return_requests_user_id_created_at_idx').on(
      t.userId,
      t.createdAt.desc(),
      t.id.desc(),
    ),
    index('return_requests_seller_id_created_at_idx').on(
      t.sellerId,
      t.createdAt.desc(),
      t.id.desc(),
    ),
    // A line has at most one return waiting for a decision or a refund.
    uniqueIndex('return_requests_open_line_key')
      .on(t.orderItemId)
      .where(sql`status in ('requested', 'approved')`),
    check(
      'return_requests_status_check',
      sql`status in ('requested', 'approved', 'rejected', 'refunded')`,
    ),
    check('return_requests_quantity_check', sql`quantity > 0`),
    webSelect(
      sql`user_id = ${currentUserId} or seller_id = ${currentSellerId} or ${fullAccess}`,
    ),
    webInsert(sql`user_id = ${currentUserId} or ${fullAccess}`),
    webUpdate(fullAccess),
    workerPolicy(),
  ],
).enableRLS()

/**
 * A photo a buyer uploads for a return (design doc 5.7). The worker checks
 * it and keeps a re-encoded private copy; the photo joins a return request
 * when the buyer sends the request, which copies its storage key into
 * `return_requests.images`.
 */
export const returnPhotos = pgTable(
  'return_photos',
  {
    id: uuidPrimaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    returnRequestId: uuid('return_request_id').references(
      () => returnRequests.id,
    ),
    // The file as the browser sent it, read only by the worker.
    uploadKey: text('upload_key').notNull().unique(),
    // The checked copy, set once the worker accepts the photo.
    storageKey: text('storage_key'),
    status: text('status').notNull().default('processing'),
    failureReason: text('failure_reason'),
    contentHash: text('content_hash'),
    width: integer('width'),
    height: integer('height'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('return_photos_user_id_created_at_idx').on(
      t.userId,
      t.createdAt.desc(),
      t.id.desc(),
    ),
    index('return_photos_return_request_id_idx').on(t.returnRequestId),
    check(
      'return_photos_status_check',
      sql`status in ('processing', 'ready', 'failed')`,
    ),
    check(
      'return_photos_ready_check',
      sql`(status = 'ready') = (storage_key is not null and content_hash is not null and width is not null and height is not null)`,
    ),
    check(
      'return_photos_failure_check',
      sql`(status = 'failed') = (failure_reason is not null)`,
    ),
    check(
      'return_photos_attached_check',
      sql`return_request_id is null or status = 'ready'`,
    ),
    // The seller sees the photos of a return of theirs.
    webSelect(
      sql`user_id = ${currentUserId} or ${fullAccess} or exists (select 1 from return_requests r where r.id = return_photos.return_request_id and r.seller_id = ${currentSellerId})`,
    ),
    // A buyer adds their own photos, unchecked and not yet part of a return.
    webInsert(
      sql`${fullAccess} or (user_id = ${currentUserId} and status = 'processing' and return_request_id is null)`,
    ),
    // A buyer attaches their own photos to their own return.
    pgPolicy('web_update', {
      for: 'update',
      to: webRole,
      using: sql`user_id = ${currentUserId} or ${fullAccess}`,
      withCheck: sql`${fullAccess} or (user_id = ${currentUserId} and exists (select 1 from return_requests r where r.id = return_photos.return_request_id and r.user_id = ${currentUserId}))`,
    }),
    workerPolicy(),
  ],
).enableRLS()

/** One GST invoice per order per seller, frozen as printed (design doc 5.7). */
export const invoices = pgTable(
  'invoices',
  {
    id: uuidPrimaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => sellers.id),
    invoiceNumber: text('invoice_number').notNull().unique(),
    issuedAt: timestamptz('issued_at').notNull(),
    sellerSnapshot: jsonb('seller_snapshot').notNull(),
    buyerSnapshot: jsonb('buyer_snapshot').notNull(),
    placeOfSupplyStateCode: char('place_of_supply_state_code', {
      length: 2,
    }).notNull(),
    isInterstate: boolean('is_interstate').notNull(),
    taxablePaise: paise('taxable_paise').notNull(),
    cgstPaise: paise('cgst_paise').notNull().default(0),
    sgstPaise: paise('sgst_paise').notNull().default(0),
    igstPaise: paise('igst_paise').notNull().default(0),
    totalPaise: paise('total_paise').notNull(),
    lines: jsonb('lines').notNull(),
    pdfStorageKey: text('pdf_storage_key'),
    // Set when the order is cancelled before dispatch; the number stays used.
    cancelledAt: timestamptz('cancelled_at'),
    cancelReason: text('cancel_reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('invoices_order_id_seller_id_key').on(t.orderId, t.sellerId),
    // The seller's invoice list: newest first (backend spec step 14).
    index('invoices_seller_id_issued_at_idx').on(
      t.sellerId,
      t.issuedAt.desc(),
      t.id.desc(),
    ),
    // GST Rule 46: at most 16 letters, digits, "/" and "-".
    check(
      'invoices_invoice_number_check',
      sql`invoice_number ~ '^[A-Z0-9][A-Z0-9/-]{0,15}$'`,
    ),
    check(
      'invoices_cancellation_check',
      sql`(cancelled_at is null) = (cancel_reason is null)`,
    ),
    check(
      'invoices_lines_check',
      sql`case when jsonb_typeof(lines) = 'array' then jsonb_array_length(lines) > 0 else false end`,
    ),
    check(
      'invoices_place_of_supply_check',
      sql`place_of_supply_state_code ~ '^[0-9]{2}$'`,
    ),
    // Intra-state invoices use CGST plus SGST, inter-state ones use IGST.
    check(
      'invoices_gst_split_check',
      sql`(is_interstate and cgst_paise = 0 and sgst_paise = 0) or (not is_interstate and igst_paise = 0)`,
    ),
    check(
      'invoices_amounts_check',
      sql`taxable_paise >= 0 and cgst_paise >= 0 and sgst_paise >= 0 and igst_paise >= 0 and total_paise = taxable_paise + cgst_paise + sgst_paise + igst_paise`,
    ),
    webSelect(
      sql`seller_id = ${currentSellerId} or ${fullAccess} or ${isOrderBuyer('invoices.order_id')}`,
    ),
    webInsert(fullAccess),
    webUpdate(fullAccess),
    workerPolicy(),
  ],
).enableRLS()
