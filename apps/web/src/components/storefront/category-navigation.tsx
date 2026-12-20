import Link from 'next/link'
import { connection } from 'next/server'
import { ChevronDownIcon } from './icons'
import { getPublicCategories } from '@/lib/public-catalogue'

export async function CategoryNavigation() {
  await connection()
  const categories = await getPublicCategories()

  return (
    <nav aria-label="Public catalogue" className="border-t">
      <div className="page-container relative flex min-h-11 items-center gap-5 text-sm sm:gap-7">
        {categories.length ? (
          <details className="group relative shrink-0">
            {/* list-none and the marker rule hide the browser's triangle. */}
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-md font-medium text-foreground transition-colors hover:text-muted [&::-webkit-details-marker]:hidden">
              Browse categories
              <ChevronDownIcon className="size-3.5 text-muted transition-transform group-open:rotate-180" />
            </summary>
            <div className="absolute left-0 z-30 mt-px max-h-[70vh] w-[min(36rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border bg-surface p-6 shadow-[var(--shadow-raised)]">
              <CategoryMenu categories={categories} />
            </div>
          </details>
        ) : (
          <span className="shrink-0 text-muted">
            Categories are being prepared
          </span>
        )}
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-5 overflow-x-auto py-1 sm:gap-7">
          <Link
            href="/#new-arrivals"
            className="shrink-0 rounded-md text-muted transition-colors hover:text-foreground"
          >
            New arrivals
          </Link>
          <Link
            href="/#brands"
            className="shrink-0 rounded-md text-muted transition-colors hover:text-foreground"
          >
            Discover brands
          </Link>
        </div>
      </div>
    </nav>
  )
}

function CategoryMenu({
  categories,
}: {
  categories: Awaited<ReturnType<typeof getPublicCategories>>
}) {
  return (
    <ul className="grid gap-x-8 gap-y-6 sm:grid-cols-2">
      {categories.map((category) => (
        <li key={category.id}>
          <Link
            href={`/categories/${category.slug}`}
            className="font-medium underline-offset-4 hover:underline"
          >
            {category.name}
          </Link>
          {category.children.length ? (
            <ul className="mt-2.5 grid gap-2 text-muted">
              {category.children.map((child) => (
                <li key={child.id}>
                  <Link
                    href={`/categories/${child.slug}`}
                    className="transition-colors hover:text-foreground"
                  >
                    {child.name}
                  </Link>
                  {child.children.length ? (
                    <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1 pl-3 text-xs">
                      {child.children.map((leaf) => (
                        <li key={leaf.id}>
                          <Link
                            href={`/categories/${leaf.slug}`}
                            className="transition-colors hover:text-foreground"
                          >
                            {leaf.name}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  )
}
