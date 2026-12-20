import type { Route } from 'next'
import Link, { type LinkProps } from 'next/link'
import type { AnchorHTMLAttributes, ComponentPropsWithRef } from 'react'
import { cx } from '@/lib/classes'

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'quiet'

// 44px tall for a finger, 36px for a mouse.
const base =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-1.5 text-sm font-medium transition-colors pointer-fine:min-h-9 pointer-fine:px-3.5 disabled:cursor-not-allowed disabled:opacity-50'

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-brand text-white hover:bg-brand-strong dark:text-background',
  secondary:
    'border border-border-strong bg-surface text-foreground hover:bg-surface-subtle',
  danger: 'bg-danger text-white hover:brightness-95 dark:text-background',
  quiet: 'text-foreground hover:bg-surface-subtle',
}

/** A button's look, for a plain link such as a jump to a section. */
export function buttonClasses(
  variant: ButtonVariant = 'primary',
  className?: string,
): string {
  return cx(base, variants[variant], className)
}

export type ButtonProps = ComponentPropsWithRef<'button'> & {
  variant?: ButtonVariant
}

export function Button({
  className,
  type = 'button',
  variant = 'primary',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(base, variants[variant], className)}
      {...props}
    />
  )
}

type IconButtonProps = ButtonProps & { 'aria-label': string }

export function IconButton({ className, ...props }: IconButtonProps) {
  return (
    <Button
      className={cx('size-11 shrink-0 p-0 pointer-fine:size-9', className)}
      {...props}
    />
  )
}

// Generic like Link itself, so a dynamic address such as
// `/categories/${slug}` is checked against the app's routes.
type LinkButtonProps<RouteType> = LinkProps<RouteType> &
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, keyof LinkProps<RouteType>> & {
    variant?: ButtonVariant
  }

export function LinkButton<RouteType = Route>({
  className,
  variant = 'primary',
  ...props
}: LinkButtonProps<RouteType>) {
  return <Link className={cx(base, variants[variant], className)} {...props} />
}

export function PaginationButton(props: ButtonProps) {
  return <Button variant="secondary" {...props} />
}
