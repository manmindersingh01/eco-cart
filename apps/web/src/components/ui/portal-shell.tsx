import Link from 'next/link'
import type { ReactNode } from 'react'
import { BrandMark } from './brand-mark'
import { PortalNavigation, type NavigationItem } from './portal-navigation'

export function PortalShell({
  portalName,
  navigation,
  accountActions,
  children,
}: {
  portalName: string
  navigation: readonly NavigationItem[]
  accountActions?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex min-h-full flex-1 flex-col bg-canvas lg:flex-row">
      {/* On desktop the navigation stays in view on long pages. */}
      <aside className="border-b bg-surface lg:sticky lg:top-0 lg:h-dvh lg:w-60 lg:shrink-0 lg:self-start lg:overflow-y-auto lg:border-r lg:border-b-0">
        <div className="flex items-center justify-between gap-4 px-4 py-4 lg:block lg:px-6 lg:pt-6 lg:pb-7">
          <Link href="/" className="rounded-md">
            <BrandMark />
          </Link>
          <span className="text-xs text-muted lg:mt-1.5 lg:block">
            {portalName}
          </span>
        </div>
        <PortalNavigation portalName={portalName} navigation={navigation} />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="border-b bg-surface">
          <div className="page-container flex min-h-14 items-center justify-between gap-3 py-2">
            <Link
              href="/"
              aria-label="Back to shop"
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md text-sm text-muted transition-colors hover:text-foreground pointer-fine:min-h-8"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                className="size-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12.5 4.5 7 10l5.5 5.5" />
              </svg>
              <span className="sm:hidden">Shop</span>
              <span className="max-sm:hidden">Back to shop</span>
            </Link>
            {accountActions}
          </div>
        </header>
        <main id="main-content" className="flex-1">
          <div className="page-container py-8 sm:py-10">{children}</div>
        </main>
      </div>
    </div>
  )
}
