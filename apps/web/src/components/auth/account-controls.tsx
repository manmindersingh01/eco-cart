'use client'

import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { Button, LinkButton } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/feedback'
import { ApiError, apiRequest } from '@/lib/api-client'
import { authClient } from '@/lib/auth-client'
import type { CurrentAccount } from '@/lib/auth-routing'
import { ACCOUNT_UPDATED } from '@/lib/account-events'

type AccountControlsProps = {
  initialAccount?: CurrentAccount
  compact?: boolean
}

export function AccountControls({
  initialAccount,
  compact = false,
}: AccountControlsProps) {
  const [account, setAccount] = useState<CurrentAccount | null>(
    initialAccount ?? null,
  )
  const [loading, setLoading] = useState(initialAccount === undefined)
  const [unavailable, setUnavailable] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState<string | null>(null)
  const pathname = usePathname()

  useEffect(() => {
    let controller = new AbortController()
    let active = true
    function loadAccount() {
      controller.abort()
      controller = new AbortController()
      const request = controller
      apiRequest<CurrentAccount>('/api/me', {
        signal: request.signal,
        cache: 'no-store',
      })
        .then((currentAccount) => {
          if (!active || request.signal.aborted) return undefined
          setAccount(currentAccount)
          setUnavailable(false)
          return undefined
        })
        .catch((error: unknown) => {
          if (!active || request.signal.aborted) return undefined
          if (error instanceof DOMException && error.name === 'AbortError') {
            return undefined
          }
          if (error instanceof ApiError && error.status === 401) {
            setAccount(null)
            setUnavailable(false)
            return undefined
          }
          setUnavailable(true)
          return undefined
        })
        .finally(() => {
          if (active && !request.signal.aborted) setLoading(false)
        })
    }
    if (initialAccount === undefined) loadAccount()
    window.addEventListener(ACCOUNT_UPDATED, loadAccount)

    return () => {
      active = false
      controller.abort()
      window.removeEventListener(ACCOUNT_UPDATED, loadAccount)
    }
  }, [initialAccount])

  async function signOut() {
    setSigningOut(true)
    setSignOutError(null)
    try {
      const result = await authClient.signOut()
      if (result.error) {
        setSignOutError(
          result.error.message ?? 'Sign-out failed. Please try again.',
        )
        setSigningOut(false)
        return
      }
      window.location.assign('/')
    } catch {
      setSignOutError('Sign-out failed. Please try again.')
      setSigningOut(false)
    }
  }

  if (loading) {
    return <Skeleton className="h-9 w-20" />
  }

  if (!account) {
    if (unavailable) {
      return (
        <div className="flex flex-wrap items-center justify-end gap-3">
          <span className="text-sm text-danger">Account unavailable</span>
          <Button variant="quiet" disabled={signingOut} onClick={signOut}>
            {signingOut ? 'Signing out...' : 'Sign out'}
          </Button>
          {signOutError ? (
            <p role="alert" className="w-full text-right text-sm text-danger">
              {signOutError}
            </p>
          ) : null}
        </div>
      )
    }
    return (
      <div className="flex items-center">
        <LinkButton href="/sign-in" variant={compact ? 'quiet' : 'secondary'}>
          Sign in
        </LinkButton>
      </div>
    )
  }

  const label =
    account.name || account.email || account.phoneNumber || 'Account'
  const portal = account.roles.includes('admin')
    ? ({
        href: '/admin',
        label: 'Administrator portal',
        short: 'Admin',
      } as const)
    : account.roles.includes('seller')
      ? ({ href: '/seller', label: 'Seller portal', short: 'Seller' } as const)
      : null
  // Inside that portal already, its link would only reload the page.
  const inPortal = portal ? pathname.startsWith(portal.href) : false
  const inPortalArea =
    pathname.startsWith('/seller') || pathname.startsWith('/admin')
  // On a phone the row keeps to one link and Sign out, so it fits beside
  // the logo. `max-sm:hidden` rather than `hidden`: a variant comes later in
  // the stylesheet, so it wins over a button's own inline-flex.
  return (
    <div className="flex max-w-full min-w-0 flex-wrap items-center justify-end gap-x-1 gap-y-2">
      {/* Compact: the name is in Sign out's label, and a hidden block here
          would still take a gap in the row. */}
      {compact ? null : (
        <div className="mr-3 max-w-full min-w-0 text-right max-sm:hidden">
          <p className="truncate text-sm font-medium">{label}</p>
          <p className="text-xs text-muted">{account.role}</p>
        </div>
      )}
      {portal && !inPortal ? (
        <LinkButton href={portal.href} variant="secondary">
          <span className="sm:hidden">{portal.short}</span>
          <span className="max-sm:hidden">{portal.label}</span>
        </LinkButton>
      ) : compact && !portal ? (
        <span className="mx-2 max-w-full min-w-0 text-sm break-all text-muted max-sm:hidden">
          {label}
        </span>
      ) : null}
      {/* In the shop, a buyer's orders and addresses. Its tabs also lead to
          the seller application, so on a phone this one link is enough. */}
      {account.roles.includes('buyer') && !inPortalArea ? (
        <LinkButton href="/account/orders" variant="quiet">
          <span className="sm:hidden">Orders</span>
          <span className="max-sm:hidden">Your orders</span>
        </LinkButton>
      ) : null}
      {/* Approval adds the seller role, and then the seller portal link
          takes the application's place. */}
      {account.roles.includes('buyer') && !account.roles.includes('seller') ? (
        <LinkButton
          href="/account/seller-application"
          variant="quiet"
          className="max-sm:hidden"
        >
          Seller application
        </LinkButton>
      ) : null}
      <Button
        variant="quiet"
        disabled={signingOut}
        aria-label={compact ? `Sign out ${label}` : undefined}
        onClick={signOut}
      >
        {signingOut ? 'Signing out...' : 'Sign out'}
      </Button>
      {signOutError ? (
        <p role="alert" className="w-full text-right text-sm text-danger">
          {signOutError}
        </p>
      ) : null}
    </div>
  )
}
