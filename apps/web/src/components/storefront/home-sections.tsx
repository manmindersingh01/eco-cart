import type { HomeSection, ProductCard as ProductCardData } from '@ecokart/core'
import Link from 'next/link'
import type { ComponentType, ReactNode, SVGProps } from 'react'
import {
  ArrowRightIcon,
  LeafIcon,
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

/*
 * The sections of the storefront home page. Server components: only the
 * product photos (next/image with our loader) run in the browser.
 */

/** A photo shown as decoration beside text that already names it. */
function decorative(image: ProductPhotoImage): ProductPhotoImage {
  return { ...image, alt: '' }
}

/** A small "See all" link to a category, for the right end of its heading. */
function SeeAllLink({
  category,
}: {
  category: { name: string; slug: string }
}) {
  return (
    <Link
      href={`/categories/${category.slug}`}
      className="inline-flex min-h-11 items-center gap-1 text-sm text-muted transition-colors hover:text-foreground pointer-fine:min-h-8"
    >
      See all<span className="sr-only"> in {category.name}</span>
      <ArrowRightIcon className="size-3.5" />
    </Link>
  )
}

export function SectionHeading({
  id,
  title,
  description,
  action,
}: {
  id: string
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <div className="flex items-end justify-between gap-6">
      <div className="max-w-2xl min-w-0">
        <h2 id={id} className="text-xl font-semibold text-balance">
          {title}
        </h2>
        {description ? (
          <p className="mt-1 text-sm text-muted">{description}</p>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  )
}

export function HomeHero({
  picks,
  hasProducts,
}: {
  /** Products for the photos beside the headline; it needs three. */
  picks: readonly ProductCardData[]
  hasProducts: boolean
}) {
  return (
    <section aria-labelledby="home-title" className="border-b">
      <div className="page-container grid items-center gap-12 py-12 sm:py-16 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-20 lg:py-20">
        <div className="max-w-xl min-w-0">
          <h1
            id="home-title"
            className="text-3xl font-semibold text-balance sm:text-4xl lg:text-5xl"
          >
            Thoughtful products from independent sellers across India.
          </h1>
          <p className="mt-4 max-w-md text-muted sm:mt-5 sm:text-lg">
            Everyday goods from businesses across the country, with prices that
            already include GST.
          </p>
          <div className="mt-7 flex flex-wrap gap-2 sm:mt-9">
            <a
              href={hasProducts ? '#new-arrivals' : '#categories'}
              className={buttonClasses('primary')}
            >
              {hasProducts ? 'Shop new arrivals' : 'Explore categories'}
            </a>
            <a href="#categories" className={buttonClasses('secondary')}>
              Browse categories
            </a>
          </div>
        </div>
        <HeroPhotos picks={picks} />
      </div>
    </section>
  )
}

/*
 * Three real listings: one large photo and two small ones beside it, on a
 * wide screen only (a phone sees the same products just below). Nothing
 * until there are three products with photos.
 */
function HeroPhotos({ picks }: { picks: readonly ProductCardData[] }) {
  const [first, second, third] = picks
  if (!first?.image || !second?.image || !third?.image) return null
  return (
    <ul
      aria-label="From the catalogue"
      className="hidden aspect-[3/2] w-full grid-cols-3 grid-rows-2 gap-3 lg:grid"
    >
      <HeroPhoto
        product={first}
        image={first.image}
        className="col-span-2 row-span-2"
        sizes="(min-width: 1280px) 440px, 36vw"
      />
      <HeroPhoto
        product={second}
        image={second.image}
        sizes="(min-width: 1280px) 220px, 18vw"
      />
      <HeroPhoto
        product={third}
        image={third.image}
        sizes="(min-width: 1280px) 220px, 18vw"
      />
    </ul>
  )
}

function HeroPhoto({
  product,
  image,
  className,
  sizes,
}: {
  product: ProductCardData
  image: ProductPhotoImage
  className?: string
  sizes: string
}) {
  return (
    <li className={cx('min-h-0', className)}>
      <Link
        href={`/products/${product.slug}`}
        className="group block h-full overflow-hidden rounded-xl bg-surface-subtle"
      >
        <span className="sr-only">{product.title}</span>
        <ProductPhoto
          image={decorative(image)}
          sizes={sizes}
          priority
          className="transition-transform duration-700 ease-out group-hover:scale-[1.02]"
        />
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

/** Four promises in one quiet row under the hero. */
export function TrustStrip() {
  return (
    <section aria-labelledby="promises-title" className="border-b">
      <h2 id="promises-title" className="sr-only">
        Why shop on EcoKart
      </h2>
      <ul className="page-container grid grid-cols-2 gap-x-6 gap-y-6 py-8 lg:grid-cols-4 lg:gap-x-10">
        {PROMISES.map(({ icon: Icon, title, text }) => (
          <li key={title} className="flex min-w-0 gap-3">
            <Icon
              strokeWidth={1.5}
              className="mt-px size-[1.125rem] shrink-0 text-brand"
            />
            <div className="min-w-0">
              <h3 className="text-sm font-medium">{title}</h3>
              <p className="mt-0.5 text-sm text-muted">{text}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

/*
 * A category row shows only as many products as fill whole rows: one row
 * of six on a wide screen, two of four on a laptop, two of three on a
 * tablet. A phone scrolls the whole row sideways.
 */
function hiddenOnSomeScreens(index: number): string | undefined {
  return index >= 6 ? 'sm:hidden lg:block xl:hidden' : undefined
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
      className="page-container scroll-mt-28 pt-16 sm:pt-24"
    >
      <SectionHeading
        id={`${id}-title`}
        title={category ? category.name : 'New arrivals'}
        description={
          category ? undefined : 'The latest listings from our sellers.'
        }
        action={category ? <SeeAllLink category={category} /> : null}
      />
      <ul className="no-scrollbar -mx-[var(--page-gutter)] mt-6 flex snap-x snap-mandatory scroll-px-[var(--page-gutter)] gap-4 overflow-x-auto px-[var(--page-gutter)] sm:mx-0 sm:grid sm:snap-none sm:grid-cols-3 sm:gap-x-5 sm:gap-y-10 sm:overflow-visible sm:px-0 lg:grid-cols-4 xl:grid-cols-6">
        {section.products.map((product, index) => (
          <li
            key={product.id}
            className={cx(
              'w-[42%] min-w-0 shrink-0 snap-start sm:w-auto',
              category && hiddenOnSomeScreens(index),
            )}
          >
            <ProductCard product={product} priority={index < priority} />
          </li>
        ))}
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
      className="page-container scroll-mt-28 pt-16 sm:pt-24"
    >
      <SectionHeading
        id="categories-title"
        title="Shop by category"
        description="Each category has filters for brand, price, and stock."
      />
      {categories.length ? (
        <ul className="mt-6 grid grid-cols-2 gap-x-4 gap-y-8 sm:gap-x-5 lg:grid-cols-4">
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
    <li className="group relative min-w-0">
      <div className="aspect-[4/3] overflow-hidden rounded-xl bg-surface-subtle">
        {photo ? (
          <ProductPhoto
            image={decorative(photo)}
            sizes="(min-width: 1280px) 300px, (min-width: 1024px) 23vw, 50vw"
            className="transition-transform duration-700 ease-out group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full items-center justify-center">
            <LeafIcon className="size-8 text-muted opacity-25" />
          </div>
        )}
      </div>
      <h3 className="mt-3 text-sm font-medium">
        {/* The name's link covers the whole tile. */}
        <Link
          href={`/categories/${category.slug}`}
          className="rounded-sm after:absolute after:inset-0"
        >
          {category.name}
        </Link>
      </h3>
      {category.children.length ? (
        <p className="mt-0.5 truncate text-sm text-muted">
          {category.children.map((child) => child.name).join(', ')}
        </p>
      ) : null}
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
      className="page-container pt-16 sm:pt-24"
    >
      <div className="grid gap-10 rounded-2xl bg-surface-subtle px-6 py-10 sm:px-10 sm:py-14 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-16 lg:px-14">
        <div>
          <h2 id="sell-title" className="text-2xl font-semibold text-balance">
            Sell your products on EcoKart
          </h2>
          <p className="mt-2 max-w-md text-muted">
            Reach buyers across India, and run your listings, orders, and
            earnings from one seller portal.
          </p>
          <Link
            href="/account/seller-application"
            className={buttonClasses('primary', 'mt-6')}
          >
            Apply to sell
          </Link>
        </div>
        <ol className="grid gap-8 sm:grid-cols-3 sm:gap-6">
          {SELLER_STEPS.map((step, index) => (
            <li key={step.title} className="border-t border-border-strong pt-4">
              <span aria-hidden="true" className="text-xs text-muted">
                {String(index + 1).padStart(2, '0')}
              </span>
              <h3 className="mt-2 text-sm font-medium">{step.title}</h3>
              <p className="mt-1 text-sm text-muted">{step.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
