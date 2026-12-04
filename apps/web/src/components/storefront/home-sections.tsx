import type { HomeSection, ProductCard as ProductCardData } from '@ecokart/core'
import Link from 'next/link'
import type { ComponentType, ReactNode, SVGProps } from 'react'
import {
  ArrowRightIcon,
  LeafIcon,
  LeafOutline,
  PriceTagIcon,
  ReceiptIcon,
  ShieldCheckIcon,
  StoreIcon,
} from './icons'
import { ProductCard } from './product-card'
import { ProductPhoto, type ProductPhotoImage } from './product-photo'
import { buttonClasses } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/feedback'
import { cx } from '@/lib/classes'
import type { PublicCategory } from '@/lib/seller-products'
import { formatPrice } from '@/lib/storefront-display'

/*
 * The sections of the storefront home page. Server components: only the
 * product photos (next/image with our loader) run in the browser.
 */

/** A photo shown as decoration beside text that already names it. */
function decorative(image: ProductPhotoImage): ProductPhotoImage {
  return { ...image, alt: '' }
}

export function SectionHeading({
  id,
  eyebrow,
  title,
  description,
  action,
}: {
  id: string
  eyebrow?: string
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <div className="flex items-end justify-between gap-4">
      <div className="max-w-2xl min-w-0">
        {eyebrow ? (
          <p className="text-xs font-semibold tracking-[0.18em] text-brand-strong uppercase sm:text-sm">
            {eyebrow}
          </p>
        ) : null}
        <h2
          id={id}
          className={cx(
            'font-display text-[1.75rem] leading-tight font-medium tracking-[-0.01em] text-balance sm:text-4xl',
            eyebrow && 'mt-2',
          )}
        >
          {title}
        </h2>
        {description ? (
          <p className="mt-2 text-muted sm:text-lg">{description}</p>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  )
}

export function HomeHero({
  categories,
  picks,
  hasProducts,
}: {
  categories: readonly PublicCategory[]
  /** Products for the photo mosaic; it needs three with photos. */
  picks: readonly ProductCardData[]
  hasProducts: boolean
}) {
  return (
    <section
      aria-labelledby="home-title"
      className="home-hero relative overflow-hidden"
    >
      {/* Short on a phone, so the first products show without scrolling. */}
      <div className="page-container relative grid items-center gap-10 pt-7 pb-12 sm:pt-14 sm:pb-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-16 lg:pt-16 lg:pb-24">
        <div className="min-w-0">
          <p className="hidden items-center gap-2 rounded-full border border-brand/25 bg-surface/70 px-3 py-1 text-sm font-semibold text-brand-strong sm:inline-flex">
            <LeafIcon className="size-4 text-brand" />
            Every listing reviewed before sale
          </p>
          <h1
            id="home-title"
            className="font-display text-[2.15rem] leading-[1.08] font-medium tracking-[-0.02em] text-balance sm:mt-5 sm:text-5xl lg:text-[3.5rem]"
          >
            Thoughtful products from{' '}
            <span className="text-brand-strong">independent sellers</span>{' '}
            across India.
          </h1>
          <p className="mt-3 max-w-xl text-muted sm:mt-5 sm:text-lg">
            Everyday goods from businesses across the country, with prices that
            already include GST.
          </p>
          <div className="mt-5 flex flex-wrap gap-3 sm:mt-8">
            <a
              href={hasProducts ? '#new-arrivals' : '#categories'}
              className={buttonClasses('primary', 'px-5')}
            >
              {hasProducts ? 'Shop new arrivals' : 'Explore categories'}
              <ArrowRightIcon className="size-4" />
            </a>
            <a href="#categories" className={buttonClasses('secondary')}>
              Browse categories
            </a>
          </div>
          {categories.length ? (
            <div className="mt-6 sm:mt-10">
              <p
                id="hero-categories"
                className="sr-only text-sm font-medium text-muted sm:not-sr-only"
              >
                Jump to a category
              </p>
              {/* A phone scrolls the row sideways, edge to edge. */}
              <ul
                aria-labelledby="hero-categories"
                className="no-scrollbar -mx-[var(--page-gutter)] flex sm:mt-3 gap-2 overflow-x-auto px-[var(--page-gutter)] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
              >
                {categories.map((category) => (
                  <li key={category.id} className="shrink-0">
                    <Link
                      href={`/categories/${category.slug}`}
                      className="inline-flex min-h-10 items-center rounded-full border bg-surface/80 px-4 text-sm font-medium transition-colors hover:border-brand hover:text-brand-strong"
                    >
                      {category.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
        <HeroMosaic picks={picks} categoryCount={categories.length} />
      </div>
    </section>
  )
}

/*
 * Three real listings and a green card in a staggered square grid, on a
 * wide screen only (a phone sees the same products just below). Square
 * cells, because product photos are square. A quiet leaf panel until there
 * are three products with photos.
 */
function HeroMosaic({
  picks,
  categoryCount,
}: {
  picks: readonly ProductCardData[]
  categoryCount: number
}) {
  const [first, second, third] = picks
  if (!first?.image || !second?.image || !third?.image) {
    return (
      <div
        aria-hidden="true"
        className="relative hidden aspect-square w-full max-w-[32rem] justify-self-end overflow-hidden rounded-[2rem] bg-brand-soft lg:block"
      >
        <LeafOutline className="absolute -right-10 -bottom-12 size-[30rem] text-brand opacity-30" />
        <LeafIcon className="absolute top-12 left-12 size-24 text-brand opacity-60" />
      </div>
    )
  }
  return (
    <ul
      aria-label="From the catalogue"
      className="hidden w-full max-w-[32rem] grid-cols-2 gap-4 justify-self-end pb-8 lg:grid [&>li:nth-child(even)]:translate-y-8"
    >
      <MosaicTile product={first} image={first.image} />
      <MosaicTile product={second} image={second.image} />
      <li className="aspect-square">
        <a
          href="#categories"
          className="group flex h-full flex-col justify-between overflow-hidden rounded-[1.75rem] bg-forest p-6 text-white shadow-[var(--shadow-raised)]"
        >
          <LeafIcon className="size-10 text-forest-soft" />
          <span>
            <span className="block font-display text-2xl leading-tight font-medium">
              {categoryCount === 1
                ? 'Explore the category'
                : `Explore ${categoryCount.toLocaleString('en-IN')} categories`}
            </span>
            <span className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-forest-soft">
              Shop by category
              <ArrowRightIcon className="size-4 transition-transform group-hover:translate-x-1" />
            </span>
          </span>
        </a>
      </li>
      <MosaicTile product={third} image={third.image} />
    </ul>
  )
}

function MosaicTile({
  product,
  image,
}: {
  product: ProductCardData
  image: ProductPhotoImage
}) {
  const singlePrice = product.minPricePaise === product.maxPricePaise
  return (
    <li className="aspect-square">
      <Link
        href={`/products/${product.slug}`}
        className="group relative block h-full overflow-hidden rounded-[1.75rem] bg-surface-subtle shadow-[var(--shadow-raised)]"
      >
        <ProductPhoto
          image={decorative(image)}
          sizes="(min-width: 1280px) 248px, 22vw"
          className="absolute inset-0 transition-transform duration-700 ease-out group-hover:scale-[1.04]"
        />
        {/* A price tag on the photo; the name is for screen readers. */}
        <span className="absolute bottom-3 left-3 rounded-full bg-surface/90 px-3 py-1.5 text-sm font-semibold shadow-sm backdrop-blur-sm">
          <span className="sr-only">{product.title}, </span>
          {singlePrice ? null : 'From '}
          {formatPrice(product.minPricePaise)}
        </span>
      </Link>
    </li>
  )
}

const PROMISES: {
  icon: ComponentType<SVGProps<SVGSVGElement>>
  title: string
  text: string
}[] = [
  {
    icon: ShieldCheckIcon,
    title: 'Reviewed listings',
    text: 'Our team checks every listing before it goes on sale.',
  },
  {
    icon: PriceTagIcon,
    title: 'GST included',
    text: 'The price you see already includes tax.',
  },
  {
    icon: StoreIcon,
    title: 'Independent sellers',
    text: 'Buy straight from businesses across India.',
  },
  {
    icon: ReceiptIcon,
    title: 'Proper invoices',
    text: 'Each seller sends its own GST invoice for your order.',
  },
]

/** Four promises on a card that overlaps the bottom of the hero. */
export function TrustStrip() {
  return (
    <section
      aria-labelledby="promises-title"
      className="page-container relative z-10 -mt-6 sm:-mt-10"
    >
      <h2 id="promises-title" className="sr-only">
        Why shop on EcoKart
      </h2>
      {/* A phone shows four compact tiles; wider screens one joined card. */}
      <ul className="grid grid-cols-2 gap-2 sm:gap-px sm:overflow-hidden sm:rounded-2xl sm:border sm:bg-border sm:shadow-[var(--shadow-raised)] lg:grid-cols-4">
        {PROMISES.map(({ icon: Icon, title, text }) => (
          <li
            key={title}
            className="flex items-center gap-2.5 rounded-xl border bg-surface p-2 shadow-sm sm:items-start sm:gap-3 sm:rounded-none sm:border-0 sm:p-5 sm:shadow-none"
          >
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand-strong sm:size-10 sm:rounded-xl">
              <Icon className="size-[1.125rem] sm:size-5" />
            </span>
            <div className="min-w-0">
              <h3 className="text-[0.8125rem] leading-tight font-semibold sm:text-base sm:leading-snug">
                {title}
              </h3>
              <p className="mt-0.5 hidden text-sm text-muted sm:block">
                {text}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

/*
 * A category row ends in a "See all" card, and shows only as many products
 * as fill whole rows with it: two rows of three on a tablet, two of four on
 * a laptop, one of six on a wide screen. A phone scrolls the whole row.
 */
function hiddenOnWiderScreens(index: number): string | undefined {
  if (index >= 7) return 'sm:hidden'
  if (index >= 5) return 'sm:hidden lg:block xl:hidden'
  return undefined
}

/** New arrivals, or one top-level category's latest products. */
export function Shelf({
  section,
  priority = 0,
}: {
  section: HomeSection
  /** How many of the first photos to load first, for the top of the page. */
  priority?: number
}) {
  const { category } = section
  const id = category ? `shelf-${category.slug}` : 'new-arrivals'
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="page-container scroll-mt-28 pt-10 sm:pt-20"
    >
      <SectionHeading
        id={`${id}-title`}
        eyebrow={category ? undefined : 'Just listed'}
        title={category ? category.name : 'New arrivals'}
        action={
          category ? (
            <Link
              href={`/categories/${category.slug}`}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border bg-surface px-4 text-sm font-semibold transition-colors hover:border-brand hover:text-brand-strong"
            >
              See all<span className="sr-only"> in {category.name}</span>
              <ArrowRightIcon className="size-4" />
            </Link>
          ) : null
        }
      />
      <ul className="no-scrollbar -mx-[var(--page-gutter)] mt-5 flex snap-x snap-mandatory scroll-px-[var(--page-gutter)] gap-3 overflow-x-auto px-[var(--page-gutter)] pb-1 sm:mx-0 sm:grid sm:snap-none sm:grid-cols-3 sm:gap-4 sm:overflow-visible sm:px-0 sm:pb-0 lg:grid-cols-4 xl:grid-cols-6">
        {section.products.map((product, index) => (
          <li
            key={product.id}
            className={cx(
              'w-[44%] min-w-0 shrink-0 snap-start sm:w-auto',
              category && hiddenOnWiderScreens(index),
            )}
          >
            <ProductCard product={product} priority={index < priority} />
          </li>
        ))}
        {category ? (
          <li className="w-[44%] min-w-0 shrink-0 snap-start sm:w-auto">
            <Link
              href={`/categories/${category.slug}`}
              className="group flex h-full min-h-56 flex-col justify-between gap-6 rounded-xl border border-dashed border-brand/40 bg-brand-soft/50 p-4 text-brand-strong transition-colors hover:border-brand hover:bg-brand-soft sm:p-5"
            >
              <span className="grid size-11 place-items-center rounded-full bg-surface text-brand shadow-sm transition-transform group-hover:translate-x-1">
                <ArrowRightIcon className="size-5" />
              </span>
              <span>
                <span className="block font-display text-xl leading-tight font-medium">
                  See all in {category.name}
                </span>
                <span className="mt-1 block text-sm text-muted">
                  Filter by brand, price, and stock.
                </span>
              </span>
            </Link>
          </li>
        ) : null}
      </ul>
    </section>
  )
}

export function CategoryTiles({
  categories,
  photos,
}: {
  categories: readonly PublicCategory[]
  /** A photo from each category's own products, by category id. */
  photos: ReadonlyMap<string, ProductPhotoImage>
}) {
  return (
    <section
      id="categories"
      aria-labelledby="categories-title"
      className="page-container scroll-mt-28 pt-14 sm:pt-20"
    >
      <SectionHeading
        id="categories-title"
        eyebrow="Shop by category"
        title="Find what you need"
        description="Open a category to see its products, with filters for brand, price, and stock."
      />
      {categories.length ? (
        <ul className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {categories.map((category) => (
            <CategoryTile
              key={category.id}
              category={category}
              photo={photos.get(category.id)}
            />
          ))}
        </ul>
      ) : (
        <div className="mt-6">
          <EmptyState
            title="Categories are being prepared"
            description="The catalogue team has not published any categories yet."
          />
        </div>
      )}
    </section>
  )
}

function CategoryTile({
  category,
  photo,
}: {
  category: PublicCategory
  photo: ProductPhotoImage | undefined
}) {
  return (
    <li className="group relative flex min-w-0 flex-col overflow-hidden rounded-2xl border bg-surface transition-shadow hover:shadow-[var(--shadow-raised)]">
      <div className="relative aspect-[4/3] overflow-hidden bg-sand sm:aspect-[16/10] lg:aspect-[4/3]">
        {photo ? (
          <ProductPhoto
            image={decorative(photo)}
            sizes="(min-width: 1280px) 300px, (min-width: 1024px) 23vw, 50vw"
            className="transition-transform duration-700 ease-out group-hover:scale-[1.04]"
          />
        ) : (
          <div className="flex h-full items-center justify-center">
            <LeafIcon className="size-14 text-brand opacity-40" />
          </div>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-3 p-4 sm:p-5">
        <h3 className="flex items-start justify-between gap-2 font-display text-lg leading-snug font-medium sm:text-xl">
          {/* The name's link covers the whole card. */}
          <Link
            href={`/categories/${category.slug}`}
            className="min-w-0 rounded-sm after:absolute after:inset-0"
          >
            {category.name}
          </Link>
          <ArrowRightIcon className="mt-1 size-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-brand-strong" />
        </h3>
        {category.children.length ? (
          <ul className="relative z-10 hidden flex-wrap gap-1.5 sm:flex">
            {category.children.map((child) => (
              <li key={child.id}>
                <Link
                  href={`/categories/${child.slug}`}
                  className="inline-flex min-h-8 items-center rounded-full border bg-surface-subtle px-3 text-xs font-medium text-muted transition-colors hover:border-brand hover:text-brand-strong"
                >
                  {child.name}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </li>
  )
}

const SELLER_STEPS = [
  {
    title: 'Apply',
    text: 'Share your business details from your EcoKart account.',
  },
  {
    title: 'Get approved',
    text: 'Our team reviews your application and opens your seller portal.',
  },
  {
    title: 'Start selling',
    text: 'List products, dispatch orders, and follow your earnings.',
  },
]

export function SellerInvite() {
  return (
    <section
      aria-labelledby="sell-title"
      className="page-container pt-14 sm:pt-20"
    >
      {/* A soft light in one corner keeps the green from looking flat. */}
      <div className="relative overflow-hidden rounded-3xl bg-forest bg-[radial-gradient(44rem_24rem_at_0%_0%,color-mix(in_oklab,var(--forest-soft)_16%,transparent),transparent_70%)] px-6 py-10 text-white sm:px-10 sm:py-14 lg:px-14">
        <div className="relative grid gap-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-center">
          <div>
            <p className="text-xs font-semibold tracking-[0.18em] text-forest-soft uppercase sm:text-sm">
              For Indian businesses
            </p>
            <h2
              id="sell-title"
              className="mt-3 font-display text-3xl font-medium tracking-[-0.01em] text-balance sm:text-[2.6rem] sm:leading-tight"
            >
              Sell your products on EcoKart
            </h2>
            <p className="mt-4 max-w-xl text-white/80 sm:text-lg">
              Reach buyers across India, and run your listings, orders, and
              earnings from one seller portal.
            </p>
            <Link
              href="/account/seller-application"
              className="mt-7 inline-flex min-h-11 items-center gap-2 rounded-lg bg-white px-5 text-sm font-semibold text-forest transition-colors hover:bg-forest-soft"
            >
              Apply to sell
              <ArrowRightIcon className="size-4" />
            </Link>
          </div>
          <ol className="grid gap-3">
            {SELLER_STEPS.map((step, index) => (
              <li
                key={step.title}
                className="flex gap-4 rounded-2xl bg-white/[0.06] p-4 ring-1 ring-white/10 sm:p-5"
              >
                <span
                  aria-hidden="true"
                  className="grid size-9 shrink-0 place-items-center rounded-full bg-forest-soft font-display text-base font-semibold text-forest"
                >
                  {index + 1}
                </span>
                <div>
                  <h3 className="font-semibold">{step.title}</h3>
                  <p className="mt-0.5 text-sm text-white/75">{step.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  )
}
