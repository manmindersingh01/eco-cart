import { CONTENT_PAGES, CONTENT_SLUGS, NotConfiguredError } from '@ecokart/core'
import Link from 'next/link'
import { connection } from 'next/server'
import { Suspense } from 'react'
import { LeafIcon } from './icons'
import { readCompanyDetails } from '@/lib/storefront'
import { formatPhone } from '@/lib/storefront-display'

const footerLink =
  'inline-flex min-h-11 items-center text-muted underline-offset-4 transition-colors hover:text-brand-strong hover:underline'

export function PolicyFooter() {
  return (
    <footer className="mt-auto border-t bg-surface">
      <div className="page-container grid gap-10 py-12 text-sm lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,2fr)] lg:gap-12">
        <div className="max-w-xs">
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-md text-lg font-semibold text-brand-strong"
          >
            <LeafIcon className="size-6 text-brand" />
            EcoKart
          </Link>
          <p className="mt-3 text-muted">
            EcoKart connects buyers with independent sellers across India.
          </p>
        </div>
        <nav aria-labelledby="footer-policies">
          <h2 id="footer-policies" className="font-semibold">
            Policies
          </h2>
          <ul className="mt-1 grid grid-cols-2 gap-x-6 lg:grid-cols-1">
            {CONTENT_SLUGS.map((slug) => (
              <li key={slug}>
                <Link className={footerLink} href={`/policies/${slug}`}>
                  {CONTENT_PAGES[slug]}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <Suspense
          fallback={<p className="text-muted">Loading company details…</p>}
        >
          <CompanyDetails />
        </Suspense>
      </div>
    </footer>
  )
}

export async function CompanyDetails() {
  // Read at request time: the footer is in the storefront layout, so
  // without this `next build` prerenders it and needs the database.
  await connection()
  let company
  try {
    company = await readCompanyDetails()
  } catch (cause) {
    if (cause instanceof NotConfiguredError)
      return (
        <p className="text-muted">
          Company details will be available here soon.
        </p>
      )
    throw cause
  }
  const { address, grievanceOfficer } = company
  return (
    <section
      aria-label="Company details"
      className="grid min-w-0 gap-8 break-words sm:grid-cols-2"
    >
      <div className="grid content-start gap-1.5">
        <h2 className="font-semibold">{company.legalName}</h2>
        <address className="mt-1 text-muted not-italic">
          {[
            address.line1,
            address.line2,
            address.city,
            address.stateName,
            address.pincode,
          ]
            .filter(Boolean)
            .join(', ')}
        </address>
        <p className="text-muted">GSTIN: {company.gstin}</p>
        <a
          className="w-fit text-brand-strong underline underline-offset-4"
          href={`mailto:${company.supportEmail}`}
        >
          {company.supportEmail}
        </a>
        <a
          className="w-fit text-brand-strong underline underline-offset-4"
          href={`tel:${company.supportPhone}`}
        >
          {formatPhone(company.supportPhone)}
        </a>
      </div>
      <div className="grid content-start gap-1.5">
        <h2 className="font-semibold">Grievance officer</h2>
        <p className="mt-1 text-muted">{grievanceOfficer.name}</p>
        <a
          className="w-fit text-brand-strong underline underline-offset-4"
          href={`mailto:${grievanceOfficer.email}`}
        >
          {grievanceOfficer.email}
        </a>
        <a
          className="w-fit text-brand-strong underline underline-offset-4"
          href={`tel:${grievanceOfficer.phone}`}
        >
          {formatPhone(grievanceOfficer.phone)}
        </a>
      </div>
    </section>
  )
}
