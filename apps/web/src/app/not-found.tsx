import type { Metadata } from 'next'
import { LinkButton } from '@/components/ui/button'

export const metadata: Metadata = {
  title: 'Page not found',
}

export default function NotFound() {
  return (
    <main
      id="main-content"
      className="page-container flex flex-1 items-center py-16 sm:py-24"
    >
      <div className="mx-auto w-full max-w-xl text-center">
        <p className="text-sm text-muted">Error 404</p>
        <h1 className="mt-2 text-3xl font-semibold">
          This page is not available
        </h1>
        <p className="mx-auto mt-3 max-w-md text-muted">
          The address may be incorrect, or the page may belong to a later
          EcoKart release.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-2">
          <LinkButton href="/">Return to EcoKart</LinkButton>
          <LinkButton href="/sign-in" variant="secondary">
            Sign in
          </LinkButton>
        </div>
      </div>
    </main>
  )
}
