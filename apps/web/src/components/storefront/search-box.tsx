import Form from 'next/form'
import { cx } from '@/lib/classes'

/**
 * Keyword search: a GET form to /search, so it works before scripts load
 * and its results have an address to share.
 */
export function SearchBox({
  defaultValue = '',
  id = 'search-page-query',
  className,
}: {
  defaultValue?: string
  id?: string
  className?: string
}) {
  return (
    <search className={cx('min-w-0', className)}>
      <Form
        action="/search"
        className="relative flex w-full min-w-0 items-center"
      >
        <label htmlFor={id} className="sr-only">
          Search products
        </label>
        <input
          id={id}
          type="search"
          name="q"
          defaultValue={defaultValue}
          placeholder="Search products, brands, materials"
          maxLength={100}
          required
          className="min-h-11 w-full min-w-0 flex-1 rounded-lg border border-transparent bg-surface-subtle py-1.5 pr-11 pl-3.5 text-sm text-foreground transition-colors placeholder:text-muted hover:border-border-strong focus:border-border-strong focus:bg-surface pointer-coarse:text-[16px] pointer-fine:min-h-10 [&::-webkit-search-cancel-button]:hidden"
        />
        {/* Inside the field's right end; Enter searches too. */}
        <button
          type="submit"
          aria-label="Search"
          className="absolute right-1 inline-flex size-9 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:text-foreground pointer-fine:size-8"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 20 20"
            className="size-[1.125rem]"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          >
            <circle cx="9" cy="9" r="5.5" />
            <path d="m13.5 13.5 3.5 3.5" />
          </svg>
        </button>
      </Form>
    </search>
  )
}
