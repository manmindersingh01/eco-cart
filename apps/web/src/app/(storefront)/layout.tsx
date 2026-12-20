import Link from 'next/link'
import { Suspense } from 'react'
import { AccountControls } from '@/components/auth/account-controls'
import { CartLink } from '@/components/storefront/cart-link'
import { CategoryNavigation } from '@/components/storefront/category-navigation'
import { HeaderSearch } from '@/components/storefront/header-search'
import { SearchBox } from '@/components/storefront/search-box'
import { PolicyFooter } from '@/components/storefront/policy-footer'
import { BrandMark } from '@/components/ui/brand-mark'
import { Skeleton } from '@/components/ui/feedback'

const headerSearchClass =
  'order-3 w-full md:order-2 md:mx-auto md:w-auto md:max-w-md md:flex-1 lg:max-w-lg'

export default function StorefrontLayout({ children }: LayoutProps<'/'>) {
  return (
    <div className="flex min-h-full min-w-0 flex-1 flex-col overflow-x-clip">
      <header className="min-w-0 border-b bg-surface">
        {/* Phone: the logo, account, and cart in one row, search below.
            Wider: one row of logo, search, account, and cart. */}
        <div className="page-container flex min-h-16 flex-wrap items-center gap-x-8 gap-y-2 py-3">
          <Link href="/" className="order-1 rounded-md">
            <BrandMark className="text-base" />
          </Link>
          <div className="order-2 ml-auto flex items-center gap-1 md:order-3 md:ml-0">
            <AccountControls compact />
            <CartLink />
          </div>
          {/* The search page's words come from the address, which is read
              in the browser, so the layout stays the same for every page. */}
          <Suspense
            fallback={
              <SearchBox id="header-search" className={headerSearchClass} />
            }
          >
            <HeaderSearch id="header-search" className={headerSearchClass} />
          </Suspense>
        </div>
        <Suspense
          fallback={
            <div className="border-t">
              <div className="page-container flex min-h-11 items-center gap-6">
                <span className="sr-only">Loading catalogue navigation</span>
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-4 w-24" />
              </div>
            </div>
          }
        >
          <CategoryNavigation />
        </Suspense>
      </header>
      {children}
      <PolicyFooter />
    </div>
  )
}
