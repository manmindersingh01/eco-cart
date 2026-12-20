import Link from 'next/link'

/**
 * Home, then the category path from the top level down. The current
 * category is shown but not linked; a product page links every category.
 */
export function Breadcrumbs({
  trail,
  currentId,
}: {
  trail: readonly { id: string; name: string; slug: string }[]
  currentId?: string
}) {
  return (
    <nav aria-label="Breadcrumb" className="text-xs">
      <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-muted">
        <li>
          <Link href="/" className="transition-colors hover:text-foreground">
            Home
          </Link>
        </li>
        {trail.map((step) => (
          <li key={step.id} className="flex items-center gap-1.5">
            <span aria-hidden="true" className="text-border-strong">
              /
            </span>
            {step.id === currentId ? (
              <span aria-current="page" className="text-foreground">
                {step.name}
              </span>
            ) : (
              <Link
                href={`/categories/${step.slug}`}
                className="transition-colors hover:text-foreground"
              >
                {step.name}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
}
