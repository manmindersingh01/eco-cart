import type { HomeSection, ProductCard } from '@ecokart/core'
import type { Metadata } from 'next'
import { connection } from 'next/server'
import { BrandDiscovery } from '@/components/storefront/brand-discovery'
import {
  CategoryTiles,
  HomeHero,
  SectionHeading,
  SellerInvite,
  Shelf,
  TrustStrip,
} from '@/components/storefront/home-sections'
import type { ProductPhotoImage } from '@/components/storefront/product-photo'
import { EmptyState } from '@/components/ui/feedback'
import { cx } from '@/lib/classes'
import { displayFont } from '@/lib/fonts'
import { getPublicBrands, getPublicCategories } from '@/lib/public-catalogue'
import { readHomePage } from '@/lib/storefront'

export const metadata: Metadata = {
  // absolute: the root template would add a second "| EcoKart".
  title: { absolute: 'EcoKart | Independent sellers across India' },
  description:
    'Shop reviewed products from independent sellers across India, with prices that include GST.',
}

export default async function HomePage() {
  await connection()
  const [categories, brands, sections] = await Promise.all([
    getPublicCategories(),
    getPublicBrands({ limit: 12 }),
    readHomePage(),
  ])
  const shelves = sections.filter((section) => section.products.length > 0)
  const newArrivals = shelves.find((section) => section.kind === 'new_arrivals')
  const categoryShelves = shelves.filter(
    (section) => section.kind === 'category',
  )
  const picks = heroPicks(shelves)

  return (
    // The display serif's variable is set here, so only this page loads it.
    <main
      id="main-content"
      className={cx(displayFont.variable, 'min-w-0 flex-1')}
    >
      <HomeHero
        categories={categories}
        picks={picks}
        hasProducts={Boolean(newArrivals)}
      />
      <TrustStrip />

      {newArrivals ? (
        <Shelf section={newArrivals} priority={6} />
      ) : (
        <section className="page-container pt-14 sm:pt-20">
          <EmptyState
            title="Products are on their way"
            description="Sellers' listings appear here once they are reviewed. Browse the categories below in the meantime."
          />
        </section>
      )}

      <CategoryTiles
        categories={categories}
        photos={categoryPhotos(categoryShelves, picks)}
      />

      {categoryShelves.map((section) => (
        <Shelf key={section.category?.id} section={section} />
      ))}

      <SellerInvite />

      <section
        id="brands"
        aria-labelledby="brands-title"
        className="page-container scroll-mt-28 py-14 sm:py-20"
      >
        <SectionHeading
          id="brands-title"
          eyebrow="Meet the makers"
          title="Brands on EcoKart"
          description="Search for a brand, or open one to see what it sells."
        />
        <div className="mt-6">
          <BrandDiscovery initialPage={brands} />
        </div>
      </section>
    </main>
  )
}

/**
 * Three products with photos for the hero: one from each category first,
 * so the mosaic shows the range, then the newest.
 */
function heroPicks(shelves: readonly HomeSection[]): ProductCard[] {
  const picks: ProductCard[] = []
  const canTake = (product: ProductCard) =>
    product.image !== null && !picks.some(({ id }) => id === product.id)
  for (const shelf of shelves) {
    const product = shelf.category ? shelf.products.find(canTake) : undefined
    if (product) picks.push(product)
  }
  for (const shelf of shelves) {
    for (const product of shelf.products) {
      if (canTake(product)) picks.push(product)
    }
  }
  return picks.slice(0, 3)
}

/**
 * A photo for each top-level category from its own products, preferring
 * one the hero does not already show.
 */
function categoryPhotos(
  shelves: readonly HomeSection[],
  picks: readonly ProductCard[],
): Map<string, ProductPhotoImage> {
  const shown = new Set(picks.map(({ id }) => id))
  const photos = new Map<string, ProductPhotoImage>()
  for (const shelf of shelves) {
    if (!shelf.category) continue
    const withPhotos = shelf.products.filter((product) => product.image)
    const product =
      withPhotos.find(({ id }) => !shown.has(id)) ?? withPhotos.at(0)
    if (product?.image) photos.set(shelf.category.id, product.image)
  }
  return photos
}
