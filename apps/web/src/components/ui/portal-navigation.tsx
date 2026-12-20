'use client'

import type { Route } from 'next'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cx } from '@/lib/classes'

export type NavigationItem = {
  href: Route
  label: string
}

/**
 * The item for the address: the longest one the address starts with, so
 * an order page marks Orders and not the portal's overview.
 */
export function currentItem(
  navigation: readonly NavigationItem[],
  pathname: string,
): NavigationItem | undefined {
  return navigation
    .filter(({ href }) => pathname === href || pathname.startsWith(`${href}/`))
    .toSorted((a, b) => b.href.length - a.href.length)[0]
}

/*
 * On a phone the menu is one row that scrolls sideways: the current page's
 * item scrolls into view as it becomes current, so the seller sees where
 * they are. A function outside the component, so React calls it only then.
 */
function revealCurrent(link: HTMLAnchorElement | null) {
  link?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

export function PortalNavigation({
  portalName,
  navigation,
}: {
  portalName: string
  navigation: readonly NavigationItem[]
}) {
  const current = currentItem(navigation, usePathname())
  return (
    <nav
      aria-label={`${portalName} navigation`}
      className="no-scrollbar overflow-x-auto px-3 pb-2 lg:px-3 lg:pb-6"
    >
      <ul className="flex min-w-max gap-0.5 lg:min-w-0 lg:flex-col">
        {navigation.map((item) => {
          const active = item === current
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                ref={active ? revealCurrent : undefined}
                aria-current={active ? 'page' : undefined}
                className={cx(
                  'flex min-h-10 items-center rounded-md px-3 text-sm transition-colors pointer-fine:min-h-8',
                  active
                    ? 'bg-surface-subtle font-medium text-foreground'
                    : 'text-muted hover:bg-surface-subtle hover:text-foreground',
                )}
              >
                {item.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
