import type { ComponentPropsWithRef, HTMLAttributes, ReactNode } from 'react'
import { cx } from '@/lib/classes'

type Tone = 'neutral' | 'success' | 'warning' | 'danger'

const tones: Record<Tone, string> = {
  neutral: 'border-border bg-surface-subtle text-foreground',
  success: 'border-success/20 bg-success-soft text-success',
  warning: 'border-warning/20 bg-warning-soft text-warning',
  danger: 'border-danger/20 bg-danger-soft text-danger',
}

const badgeTones: Record<Tone, string> = {
  neutral: 'bg-surface-subtle text-muted ring-border',
  success: 'bg-success-soft text-success ring-success/15',
  warning: 'bg-warning-soft text-warning ring-warning/15',
  danger: 'bg-danger-soft text-danger ring-danger/15',
}

export function Card({
  className,
  flush = false,
  ...props
}: ComponentPropsWithRef<'div'> & {
  /**
   * No padding, for a card whose sections pad themselves. A `p-0` class
   * cannot do it: both classes apply, and the stylesheet puts p-5 last.
   */
  flush?: boolean
}) {
  return (
    <div
      className={cx(
        'rounded-xl border bg-surface',
        flush ? 'overflow-hidden' : 'p-5 sm:p-6',
        className,
      )}
      {...props}
    />
  )
}

export function StatusBadge({
  tone = 'neutral',
  className,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { tone?: Tone }) {
  return (
    <span
      className={cx(
        // w-fit: a badge in a grid cell would otherwise stretch to the cell.
        'inline-flex w-fit items-center rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset',
        badgeTones[tone],
        className,
      )}
      {...props}
    />
  )
}

export function Notice({
  title,
  tone = 'neutral',
  children,
  className,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  title?: string
  tone?: Tone
}) {
  const live = tone === 'danger' ? 'assertive' : 'polite'
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      aria-live={live}
      className={cx(
        'rounded-lg border px-4 py-3 text-sm',
        tones[tone],
        className,
      )}
      {...props}
    >
      {title ? <p className="font-medium">{title}</p> : null}
      {children ? (
        <div className={cx(title && 'mt-0.5 opacity-90')}>{children}</div>
      ) : null}
    </div>
  )
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className="rounded-xl border bg-surface px-6 py-12 text-center sm:py-16">
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="mx-auto mt-1.5 max-w-md text-sm text-muted">
        {description}
      </p>
      {action ? <div className="mt-6 flex justify-center">{action}</div> : null}
    </div>
  )
}

export function Skeleton({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cx('animate-pulse rounded-md bg-border/70', className)}
      {...props}
    />
  )
}
