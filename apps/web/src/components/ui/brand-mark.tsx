import { cx } from '@/lib/classes'

/** The EcoKart name with its leaf, as the shop and both portals show it. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 text-[0.9375rem] font-semibold tracking-[-0.02em] text-foreground',
        className,
      )}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="size-[1.125rem] text-brand"
        fill="currentColor"
      >
        <path d="M20 4c-9 0-15 4.5-15 11.5 0 1.6.4 3 1 4.2C8 14 12 10.5 16 8.5c-3.5 2.5-6.6 6-8.4 11.2 1.1.5 2.3.8 3.6.8C18 20.5 20 13 20 4z" />
      </svg>
      EcoKart
    </span>
  )
}
