import { CONTENT_PAGES, CONTENT_SLUGS, NotConfiguredError } from '@ecokart/core'
import Link from 'next/link'
import { connection } from 'next/server'
import { Suspense } from 'react'
import { BrandMark } from '@/components/ui/brand-mark'
import { readCompanyDetails } from '@/lib/storefront'
import { formatPhone } from '@/lib/storefront-display'

const footerLink =
  'inline-flex min-h-9 w-fit items-center text-muted transition-colors hover:text-foreground pointer-fine:min-h-7'

const contactLink =
  'w-fit text-muted underline-offset-4 transition-colors hover:text-foreground hover:underline'

const footerHeading = 'text-xs font-medium text-foreground'

export function PolicyFooter() {
  return (
    <footer className="mt-auto border-t bg-surface">
      <div className="page-container grid gap-10 pt-14 pb-16 text-sm lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.8fr)_minmax(0,2fr)] lg:gap-16">
        <div className="max-w-xs">
          <Link href="/" className="rounded-md">
            <BrandMark />
          </Link>
          <p className="mt-3 text-muted">
            EcoKart connects buyers with independent sellers across India.
          </p>
        </div>
        <nav aria-labelledby="footer-policies">
          <h2 id="footer-policies" className={footerHeading}>
            Policies
          </h2>
          <ul className="mt-2 grid grid-cols-2 gap-x-6 lg:grid-cols-1">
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
      className="grid min-w-0 gap-10 break-words sm:grid-cols-2"
    >
      <div className="grid content-start gap-1.5">
        <h2 className={footerHeading}>{company.legalName}</h2>
        <address className="mt-2 text-muted not-italic">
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
        <a className={contactLink} href={`mailto:${company.supportEmail}`}>
          {company.supportEmail}
        </a>
        <a className={contactLink} href={`tel:${company.supportPhone}`}>
          {formatPhone(company.supportPhone)}
        </a>
      </div>
      <div className="grid content-start gap-1.5">
        <h2 className={footerHeading}>Grievance officer</h2>
        <p className="mt-2 text-muted">{grievanceOfficer.name}</p>
        <a className={contactLink} href={`mailto:${grievanceOfficer.email}`}>
          {grievanceOfficer.email}
        </a>
        <a className={contactLink} href={`tel:${grievanceOfficer.phone}`}>
          {formatPhone(grievanceOfficer.phone)}
        </a>
      </div>
    </section>
  )
}
