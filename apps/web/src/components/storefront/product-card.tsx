import type { ProductCard as ProductCardData } from '@ecokart/core'
import Link from 'next/link'
import { NoPhoto, ProductPhoto } from './product-photo'
import {
  discountPercent,
  formatPrice,
  formatRating,
} from '@/lib/storefront-display'

/** Grids of 2, 3, 4, or 6 columns, which a page of 24 products fills. */
export function ProductGrid({
  products,
  priority = 0,
}: {
  products: readonly ProductCardData[]
  /** How many of the first photos to load first, for the top of a page. */
  priority?: number
}) {
  return (
    <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 sm:gap-x-5 sm:gap-y-10 lg:grid-cols-4 xl:grid-cols-6">
      {products.map((product, index) => (
        <li key={product.id} className="min-w-0">
          <ProductCard product={product} priority={index < priority} />
        </li>
      ))}
    </ul>
  )
}

export function ProductCard({
  product,
  priority = false,
}: {
  product: ProductCardData
  priority?: boolean
}) {
  // One price: its MRP and discount mean something. A range of variants
  // shows its lowest price instead, as "From".
  const singlePrice = product.minPricePaise === product.maxPricePaise
  const discount = singlePrice
    ? discountPercent(product.minPricePaise, product.minMrpPaise)
    : null
  return (
    // No frame: the photo and a few lines of text, with the whole card one
    // link. Keyboard focus rings the photo, as hover zooms it.
    <article className="group relative flex h-full flex-col">
      <div className="relative aspect-square overflow-hidden rounded-xl bg-surface-subtle group-focus-within:outline-2 group-focus-within:outline-offset-2 group-focus-within:outline-focus">
        {product.image ? (
          <ProductPhoto
            image={product.image}
            sizes="(min-width: 1280px) 16vw, (min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw"
            priority={priority}
            className="transition-transform duration-700 ease-out group-hover:scale-[1.03]"
          />
        ) : (
          <NoPhoto />
        )}
        {product.inStock ? null : (
          <span className="absolute top-2 left-2 rounded-md bg-surface/95 px-2 py-0.5 text-xs font-medium text-foreground">
            Out of stock
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col pt-3">
        {product.brand ? (
          <p className="truncate text-xs text-muted">{product.brand.name}</p>
        ) : null}
        <h3 className="mt-0.5 line-clamp-2 text-sm leading-snug">
          <Link
            href={`/products/${product.slug}`}
            className="after:absolute after:inset-0 focus-visible:outline-none"
          >
            {product.title}
          </Link>
        </h3>
        {/* Stars only once there are reviews: a line saying there are
            none would repeat on most cards. */}
        {product.ratingCount > 0 ? (
          <Rating
            average={product.ratingAvg}
            count={product.ratingCount}
            className="mt-1"
          />
        ) : null}
        <p className="mt-auto flex flex-wrap items-baseline gap-x-1.5 pt-2 tabular-nums">
          <span className="text-sm font-semibold">
            {singlePrice ? null : (
              <span className="font-normal text-muted">From </span>
            )}
            {formatPrice(product.minPricePaise)}
          </span>
          {discount ? (
            <>
              <s className="text-xs text-muted">
                <span className="sr-only">MRP </span>
                {formatPrice(product.minMrpPaise)}
              </s>
              <span className="text-xs font-medium text-success">
                {discount}% off
              </span>
            </>
          ) : null}
        </p>
        {product.minOrderQuantity > 1 ? (
          <p className="text-xs text-muted">Min. {product.minOrderQuantity}</p>
        ) : null}
      </div>
    </article>
  )
}

/** Stars as a number, for example "★ 4.5 (12)", or that there are none yet. */
export function Rating({
  average,
  count,
  className,
}: {
  average: number
  count: number
  className?: string
}) {
  if (count === 0) {
    return (
      <p className={`text-xs text-muted ${className ?? ''}`}>No reviews yet</p>
    )
  }
  return (
    <p className={`flex items-center gap-1 text-xs ${className ?? ''}`}>
      <span aria-hidden="true" className="text-foreground">
        ★
      </span>
      <span className="font-medium">
        <span className="sr-only">Rated </span>
        {formatRating(average)}
        <span className="sr-only"> out of 5</span>
      </span>
      <span className="text-muted">
        ({count.toLocaleString('en-IN')}
        <span className="sr-only"> {count === 1 ? 'review' : 'reviews'}</span>)
      </span>
    </p>
  )
}
