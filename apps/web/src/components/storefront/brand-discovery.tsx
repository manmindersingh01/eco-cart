'use client'

import Link from 'next/link'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { EmptyState, Notice } from '@/components/ui/feedback'
import { Field, Input } from '@/components/ui/form-controls'
import { ApiError, apiRequest } from '@/lib/api-client'
import type { PublicBrandPage } from '@/lib/public-catalogue'
import { brandListUrl, mergeBrands } from '@/lib/public-home'
import { listingHref } from '@/lib/storefront-display'

function loadBrandPage(searchTerm: string, cursor?: string) {
  return apiRequest<PublicBrandPage>(brandListUrl(searchTerm, cursor))
}

export function BrandDiscovery({
  initialPage,
}: {
  initialPage: PublicBrandPage
}) {
  const [query, setQuery] = useState('')
  const [activeQuery, setActiveQuery] = useState('')
  const [brands, setBrands] = useState(initialPage.items)
  const [nextCursor, setNextCursor] = useState(initialPage.nextCursor)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPending(true)
    setError(null)
    try {
      const normalised = query.trim()
      const page = await loadBrandPage(normalised)
      setActiveQuery(normalised)
      setBrands(page.items)
      setNextCursor(page.nextCursor)
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? cause.message
          : 'Brands could not be loaded. Check your connection and try again.',
      )
    } finally {
      setPending(false)
    }
  }

  async function loadMore() {
    if (!nextCursor) return
    setPending(true)
    setError(null)
    try {
      const page = await loadBrandPage(activeQuery, nextCursor)
      setBrands((current) => mergeBrands(current, page.items))
      setNextCursor(page.nextCursor)
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? cause.message
          : 'More brands could not be loaded. Check your connection and try again.',
      )
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="grid gap-5" aria-busy={pending}>
      <form onSubmit={submitSearch} className="flex max-w-xl items-end gap-2">
        <Field
          label="Find a brand"
          htmlFor="public-brand-search"
          className="min-w-0 flex-1"
        >
          <Input
            id="public-brand-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            maxLength={80}
            disabled={pending}
          />
        </Field>
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? 'Searching...' : 'Search brands'}
        </Button>
      </form>

      {error ? <Notice tone="danger">{error}</Notice> : null}
      {activeQuery ? (
        <output className="text-sm text-muted">
          Showing active brands matching “{activeQuery}”.
        </output>
      ) : null}

      {brands.length ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {brands.map((brand) => (
            <li key={brand.id} className="min-w-0">
              {/* The brand's products: a search for its name, kept to it. */}
              <Link
                href={listingHref(
                  '/search',
                  {},
                  { q: brand.name, brand: brand.slug },
                )}
                className="group flex h-full min-h-16 items-center gap-3 rounded-2xl border bg-surface p-3 pr-4 transition hover:border-brand hover:shadow-[var(--shadow-card)]"
              >
                <span
                  aria-hidden="true"
                  className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-soft font-display text-lg font-semibold text-brand-strong sm:size-10"
                >
                  {brand.name.trim().charAt(0).toLocaleUpperCase('en-IN')}
                </span>
                <span className="line-clamp-2 min-w-0 leading-snug font-semibold break-words group-hover:text-brand-strong">
                  {brand.name}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          title={
            activeQuery ? 'No matching brands' : 'Brands are being prepared'
          }
          description={
            activeQuery
              ? 'Try a shorter or different brand name.'
              : 'Active brands will appear here after the catalogue team adds them.'
          }
        />
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        {nextCursor ? (
          <Button
            variant="secondary"
            onClick={() => void loadMore()}
            disabled={pending}
          >
            {pending ? 'Loading...' : 'Load more brands'}
          </Button>
        ) : null}
        <p className="text-sm text-muted">
          {brands.length === 1
            ? 'Showing 1 brand'
            : `Showing ${brands.length.toLocaleString('en-IN')} brands`}
        </p>
      </div>
    </div>
  )
}
