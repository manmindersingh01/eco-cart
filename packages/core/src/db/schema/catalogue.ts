import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgPolicy,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
  vector,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core'
import { aiRequests } from './ai.ts'
import { users } from './auth.ts'
import {
  createdAt,
  paise,
  timestamptz,
  tsvector,
  updatedAt,
  uuidPrimaryKey,
} from './columns.ts'
import {
  currentSellerId,
  fullAccess,
  webDelete,
  webInsert,
  webRole,
  webSelect,
  webUpdate,
  workerPolicy,
} from './rls.ts'
import { sellers } from './sellers.ts'

/** Category tree with the GST rate approved per category (design doc 5.5). */
export const categories = pgTable(
  'categories',
  {
    id: uuidPrimaryKey(),
    parentId: uuid('parent_id').references((): AnyPgColumn => categories.id),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    depth: integer('depth').notNull().default(0),
    gstRateBps: integer('gst_rate_bps').notNull(),
    defaultHsnCode: text('default_hsn_code'),
    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('categories_parent_id_sort_order_idx').on(t.parentId, t.sortOrder),
    // Siblings never share a name, ignoring case; top-level categories count
    // as siblings of each other.
    uniqueIndex('categories_parent_id_name_unique').on(
      sql`coalesce(${t.parentId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      sql`lower(${t.name})`,
    ),
    // Three levels at most, for example Home & Kitchen > Kitchen & Dining >
    // Bamboo Kitchenware (backend spec, step 5).
    check('categories_depth_check', sql`depth between 0 and 2`),
    check(
      'categories_depth_parent_check',
      sql`(parent_id is null) = (depth = 0)`,
    ),
    check('categories_slug_check', sql`slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check(
      'categories_gst_rate_bps_check',
      sql`gst_rate_bps between 0 and 10000`,
    ),
    check(
      'categories_default_hsn_code_check',
      sql`default_hsn_code ~ '^([0-9]{4}|[0-9]{6}|[0-9]{8})$'`,
    ),
  ],
)

export const brands = pgTable(
  'brands',
  {
    id: uuidPrimaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // One brand per name ignoring case, and the A to Z order of brand lists.
    uniqueIndex('brands_name_unique').on(sql`lower(${t.name})`),
    check('brands_slug_check', sql`slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
  ],
)

// A product is visible to whoever may see it under the products policies, so
// child tables reuse that rule instead of repeating it.
const productVisible = (column: string) =>
  sql`exists (select 1 from products p where p.id = ${sql.raw(column)})`
const productEditable = (column: string) =>
  sql`exists (select 1 from products p where p.id = ${sql.raw(column)} and (p.seller_id = ${currentSellerId} or ${fullAccess}))`

// The condition of the partial storefront indexes; storefront queries repeat
// it so the planner can use them.
const onSale = sql`status = 'approved' and deleted_at is null`

export const products = pgTable(
  'products',
  {
    id: uuidPrimaryKey(),
    sellerId: uuid('seller_id')
      .notNull()
      .references(() => sellers.id),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id),
    brandId: uuid('brand_id').references(() => brands.id),
    title: text('title').notNull(),
    slug: text('slug').notNull().unique(),
    description: text('description').notNull().default(''),
    highlights: jsonb('highlights')
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    attributes: jsonb('attributes')
      .$type<Record<string, string>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    optionNames: text('option_names')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    hsnCode: text('hsn_code'),
    // The fewest units of one variant a buyer may order at once, for example
    // 5 bamboo straws; the seller changes it at any time, like a price.
    minOrderQuantity: integer('min_order_quantity').notNull().default(1),
    // Copied from the category at approval and frozen on each order line.
    gstRateBps: integer('gst_rate_bps'),
    status: text('status').notNull().default('draft'),
    rejectionReason: text('rejection_reason'),
    publishedAt: timestamptz('published_at'),
    // Summary fields kept current by the catalogue service on every write,
    // so listing and search pages read one table (design doc 5.1).
    minPricePaise: paise('min_price_paise'),
    maxPricePaise: paise('max_price_paise'),
    minMrpPaise: paise('min_mrp_paise'),
    totalStock: integer('total_stock').notNull().default(0),
    inStock: boolean('in_stock').generatedAlwaysAs(sql`total_stock > 0`),
    ratingAvg: numeric('rating_avg', { precision: 3, scale: 2 })
      .notNull()
      .default('0'),
    ratingCount: integer('rating_count').notNull().default(0),
    primaryImageId: uuid('primary_image_id').references(
      (): AnyPgColumn => productImages.id,
      { onDelete: 'set null' },
    ),
    searchText: text('search_text').notNull().default(''),
    // Keyword search must query with the same 'english' configuration.
    searchVector: tsvector('search_vector').generatedAlwaysAs(
      sql`to_tsvector('english', search_text)`,
    ),
    aiDraftRequestId: uuid('ai_draft_request_id').references(
      (): AnyPgColumn => aiRequests.id,
    ),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    // The seller's product list: newest first, optionally by status.
    index('products_seller_id_created_at_idx').on(
      t.sellerId,
      t.createdAt.desc(),
      t.id.desc(),
    ),
    index('products_seller_id_status_created_at_idx').on(
      t.sellerId,
      t.status,
      t.createdAt.desc(),
      t.id.desc(),
    ),
    index('products_category_id_status_idx').on(t.categoryId, t.status),
    index('products_status_created_at_idx').on(
      t.status,
      t.createdAt.desc(),
      t.id.desc(),
    ),
    index('products_status_min_price_paise_idx').on(
      t.status,
      t.minPricePaise,
      t.id,
    ),
    index('products_search_vector_idx').using('gin', t.searchVector),
    index('products_search_text_trgm_idx').using(
      'gin',
      t.searchText.op('gin_trgm_ops'),
    ),
    // Storefront lists (backend spec step 9) read only products on sale, so
    // their indexes leave everything else out.
    index('products_public_category_published_idx')
      .on(t.categoryId, t.publishedAt.desc(), t.id.desc())
      .where(onSale),
    index('products_public_category_price_idx')
      .on(t.categoryId, t.minPricePaise, t.id)
      .where(onSale),
    index('products_public_published_idx')
      .on(t.publishedAt.desc(), t.id.desc())
      .where(onSale),
    index('products_public_brand_idx').on(t.brandId).where(onSale),
    check(
      'products_status_check',
      sql`status in ('draft', 'pending_review', 'approved', 'rejected', 'archived')`,
    ),
    check(
      'products_hsn_code_check',
      sql`hsn_code ~ '^([0-9]{4}|[0-9]{6}|[0-9]{8})$'`,
    ),
    check('products_gst_rate_bps_check', sql`gst_rate_bps between 0 and 10000`),
    check('products_total_stock_check', sql`total_stock >= 0`),
    check(
      'products_min_order_quantity_check',
      sql`min_order_quantity between 1 and 1000`,
    ),
    check(
      'products_price_range_check',
      sql`min_price_paise > 0 and max_price_paise >= min_price_paise and min_mrp_paise >= min_price_paise`,
    ),
    check(
      'products_rating_check',
      sql`rating_avg between 0 and 5 and rating_count >= 0`,
    ),
    // Order lines copy all three, so an approved product must have them
    // (backend spec step 7).
    check(
      'products_approved_check',
      sql`status <> 'approved' or (gst_rate_bps is not null and hsn_code is not null and published_at is not null)`,
    ),
    // Visitors see a product only while both it and its seller are
    // approved, so suspending a seller hides all their listings at once.
    webSelect(
      sql`(status = 'approved' and deleted_at is null and exists (select 1 from sellers s where s.id = products.seller_id and s.status = 'approved')) or seller_id = ${currentSellerId} or ${fullAccess}`,
    ),
    webInsert(sql`seller_id = ${currentSellerId} or ${fullAccess}`),
    webUpdate(sql`seller_id = ${currentSellerId} or ${fullAccess}`),
    workerPolicy(),
  ],
).enableRLS()

export const productVariants = pgTable(
  'product_variants',
  {
    id: uuidPrimaryKey(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    sku: text('sku').notNull(),
    options: jsonb('options')
      .$type<Record<string, string>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    pricePaise: paise('price_paise').notNull(),
    mrpPaise: paise('mrp_paise').notNull(),
    stock: integer('stock').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    // One unit as packed for the courier, which charges by the larger of
    // its weight and its size (design doc 5.5); all four or none.
    packageWeightGrams: integer('package_weight_grams'),
    packageLengthCm: integer('package_length_cm'),
    packageBreadthCm: integer('package_breadth_cm'),
    packageHeightCm: integer('package_height_cm'),
    // The seller's order, for example S, M, L (backend spec step 6).
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('product_variants_product_id_sku_key').on(t.productId, t.sku),
    check('product_variants_price_paise_check', sql`price_paise > 0`),
    check('product_variants_mrp_paise_check', sql`mrp_paise >= price_paise`),
    check('product_variants_stock_check', sql`stock >= 0`),
    check(
      'product_variants_package_check',
      sql`(package_weight_grams is null and package_length_cm is null and package_breadth_cm is null and package_height_cm is null) or (package_weight_grams between 1 and 100000 and package_length_cm between 1 and 500 and package_breadth_cm between 1 and 500 and package_height_cm between 1 and 500)`,
    ),
    webSelect(productVisible('product_variants.product_id')),
    webInsert(productEditable('product_variants.product_id')),
    webUpdate(productEditable('product_variants.product_id')),
    webDelete(productEditable('product_variants.product_id')),
    workerPolicy(),
  ],
).enableRLS()

export const productImages = pgTable(
  'product_images',
  {
    id: uuidPrimaryKey(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    variantId: uuid('variant_id').references(() => productVariants.id),
    // images/{id}: the public sizes are images/{id}/{size}.webp.
    storageKey: text('storage_key').notNull().unique(),
    // processing until the worker has made the sizes (backend spec step 6).
    status: text('status').notNull().default('processing'),
    // The browser's upload; unique, so one upload becomes one photo.
    uploadKey: text('upload_key').unique(),
    // Shown to the seller when the photo cannot be used.
    failureReason: text('failure_reason'),
    // Filled in by the worker once the upload has been processed.
    contentHash: text('content_hash'),
    width: integer('width'),
    height: integer('height'),
    alt: text('alt').notNull().default(''),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('product_images_product_id_sort_order_idx').on(
      t.productId,
      t.sortOrder,
    ),
    check(
      'product_images_status_check',
      sql`status in ('processing', 'ready', 'failed')`,
    ),
    check(
      'product_images_ready_check',
      sql`status <> 'ready' or (content_hash is not null and width is not null and height is not null)`,
    ),
    check(
      'product_images_failed_check',
      sql`(status = 'failed') = (failure_reason is not null)`,
    ),
    check('product_images_dimensions_check', sql`width > 0 and height > 0`),
    webSelect(productVisible('product_images.product_id')),
    webInsert(productEditable('product_images.product_id')),
    webUpdate(productEditable('product_images.product_id')),
    webDelete(productEditable('product_images.product_id')),
    workerPolicy(),
  ],
).enableRLS()

/** A product's one optional video, checked and converted by the worker. */
export const productVideos = pgTable(
  'product_videos',
  {
    id: uuidPrimaryKey(),
    // Unique: a product has at most one video.
    productId: uuid('product_id')
      .notNull()
      .unique()
      .references(() => products.id),
    // videos/{id}: the public files are videos/{id}/video.mp4 and poster.jpg.
    storageKey: text('storage_key').notNull().unique(),
    // processing until the worker has converted it, like a photo.
    status: text('status').notNull().default('processing'),
    // The browser's upload; unique, so one upload becomes one video.
    uploadKey: text('upload_key').unique(),
    // Shown to the seller when the video cannot be used.
    failureReason: text('failure_reason'),
    // The converted file's, filled in by the worker.
    durationMs: integer('duration_ms'),
    width: integer('width'),
    height: integer('height'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [
    check(
      'product_videos_status_check',
      sql`status in ('processing', 'ready', 'failed')`,
    ),
    check(
      'product_videos_ready_check',
      sql`status <> 'ready' or (duration_ms is not null and width is not null and height is not null)`,
    ),
    check(
      'product_videos_failed_check',
      sql`(status = 'failed') = (failure_reason is not null)`,
    ),
    check(
      'product_videos_size_check',
      sql`duration_ms > 0 and width > 0 and height > 0`,
    ),
    webSelect(productVisible('product_videos.product_id')),
    webInsert(productEditable('product_videos.product_id')),
    webUpdate(productEditable('product_videos.product_id')),
    webDelete(productEditable('product_videos.product_id')),
    workerPolicy(),
  ],
).enableRLS()

/** One row per submission, so the review history is kept (design doc 5.5). */
export const productModeration = pgTable(
  'product_moderation',
  {
    id: uuidPrimaryKey(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    submittedAt: timestamptz('submitted_at').notNull().defaultNow(),
    aiFlags: jsonb('ai_flags')
      .$type<{ code: string; detail: string }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    aiRisk: text('ai_risk'),
    // The queue's order: sorting the risk text would give high, low, medium,
    // and a review that is not screened yet goes last (backend spec step 7).
    riskRank: smallint('risk_rank')
      .notNull()
      .generatedAlwaysAs(
        sql`case ai_risk when 'high' then 0 when 'medium' then 1 when 'low' then 2 else 3 end`,
      ),
    aiRequestId: uuid('ai_request_id').references(() => aiRequests.id),
    decision: text('decision'),
    // Null when the system decided, for example the development seed.
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: timestamptz('decided_at'),
    // Shown to the seller on rejection.
    reason: text('reason'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('product_moderation_product_id_created_at_idx').on(
      t.productId,
      t.createdAt.desc(),
    ),
    // The administrator's review queue: riskiest first, then oldest first.
    index('product_moderation_open_queue_idx')
      .on(t.riskRank, t.submittedAt, t.id)
      .where(sql`decision is null`),
    // One open review per product, so two submits cannot open two.
    uniqueIndex('product_moderation_open_product_id_unique')
      .on(t.productId)
      .where(sql`decision is null`),
    check(
      'product_moderation_ai_risk_check',
      sql`ai_risk in ('low', 'medium', 'high')`,
    ),
    check(
      'product_moderation_decision_check',
      // withdrawn: the seller took the listing back before a decision.
      sql`decision in ('approved', 'rejected', 'withdrawn')`,
    ),
    check(
      'product_moderation_decided_check',
      sql`(decision is null) = (decided_at is null) and (decision is not null or decided_by is null)`,
    ),
    check(
      'product_moderation_reason_check',
      sql`decision is distinct from 'rejected' or reason is not null`,
    ),
    webSelect(
      sql`${fullAccess} or exists (select 1 from products p where p.id = product_moderation.product_id and p.seller_id = ${currentSellerId})`,
    ),
    // A seller opens a review; only full access screens or decides one.
    webInsert(
      sql`${fullAccess} or (decision is null and decided_by is null and ai_risk is null and ai_flags = '[]'::jsonb and exists (select 1 from products p where p.id = product_moderation.product_id and p.seller_id = ${currentSellerId}))`,
    ),
    // Full access screens and decides; the owning seller may only withdraw
    // their own open review (backend spec step 7).
    pgPolicy('web_update', {
      for: 'update',
      to: webRole,
      using: sql`${fullAccess} or (decision is null and exists (select 1 from products p where p.id = product_moderation.product_id and p.seller_id = ${currentSellerId}))`,
      withCheck: sql`${fullAccess} or (decision = 'withdrawn' and exists (select 1 from products p where p.id = product_moderation.product_id and p.seller_id = ${currentSellerId}))`,
    }),
    workerPolicy(),
  ],
).enableRLS()

/**
 * One text row per product and one image row per product image, all from the
 * same multimodal model, so text and photos share one index (design doc 5.5).
 * The dimension must match AI_EMBED_DIMENSIONS.
 */
export const productEmbeddings = pgTable(
  'product_embeddings',
  {
    id: uuidPrimaryKey(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    kind: text('kind').notNull(),
    // Removing a photo removes its embedding (backend spec step 18).
    imageId: uuid('image_id').references(() => productImages.id, {
      onDelete: 'cascade',
    }),
    model: text('model').notNull(),
    contentHash: text('content_hash').notNull(),
    embedding: vector('embedding', { dimensions: 1024 }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // NULLS NOT DISTINCT so a product can have only one text row.
    unique('product_embeddings_product_id_kind_image_id_key')
      .on(t.productId, t.kind, t.imageId)
      .nullsNotDistinct(),
    index('product_embeddings_text_hnsw_idx')
      .using('hnsw', t.embedding.op('vector_cosine_ops'))
      .where(sql`kind = 'text'`),
    index('product_embeddings_image_hnsw_idx')
      .using('hnsw', t.embedding.op('vector_cosine_ops'))
      .where(sql`kind = 'image'`),
    check('product_embeddings_kind_check', sql`kind in ('text', 'image')`),
    check(
      'product_embeddings_image_id_check',
      sql`(kind = 'image') = (image_id is not null)`,
    ),
    webSelect(productVisible('product_embeddings.product_id')),
    workerPolicy(),
  ],
).enableRLS()
