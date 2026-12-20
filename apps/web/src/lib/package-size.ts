import type { PackageSize } from '@ecokart/core'

/*
 * One unit as packed for the courier (design doc 5.5): typed as kilograms
 * and centimetres, sent as whole grams and centimetres. Shared by the new
 * product form, the variant editor, and the dispatch panel. It runs in the
 * browser too, so it imports only a type from @ecokart/core.
 */

export const MAX_PACKAGE_GRAMS = 100_000
export const MAX_PACKAGE_CM = 500

export type PackageSizeFields = {
  weightKg: string
  lengthCm: string
  breadthCm: string
  heightCm: string
}

export const emptyPackageFields = (): PackageSizeFields => ({
  weightKg: '',
  lengthCm: '',
  breadthCm: '',
  heightCm: '',
})

/** 0.75 for 750 g: up to three decimals, without trailing zeros. */
export const kilograms = (grams: number) => String(grams / 1000)

export function packageFieldsOf(size: PackageSize | null): PackageSizeFields {
  return size
    ? {
        weightKg: kilograms(size.weightGrams),
        lengthCm: String(size.lengthCm),
        breadthCm: String(size.breadthCm),
        heightCm: String(size.heightCm),
      }
    : emptyPackageFields()
}

const isBlank = (fields: PackageSizeFields) =>
  Object.values(fields).every((value) => value.trim() === '')

/**
 * The packed size the fields describe, null when all four are empty and
 * that is allowed, or the problems in the API's own words, under `path`
 * (for example `variants.0.packageSize`), so each shows next to its field.
 */
export function parsePackageSize(
  fields: PackageSizeFields,
  { path = 'packageSize', required = false } = {},
): { ok: true; value: PackageSize | null } | { ok: false; issues: string[] } {
  if (isBlank(fields) && !required) return { ok: true, value: null }
  const issues: string[] = []
  const weight = fields.weightKg.trim()
  const kg = /^\d+(\.\d{1,3})?$/.test(weight) ? Number(weight) : Number.NaN
  const weightGrams = Math.round(kg * 1000)
  if (!(weightGrams >= 1 && weightGrams <= MAX_PACKAGE_GRAMS)) {
    issues.push(
      `${path}.weightGrams must be kilograms from 0.001 to ${MAX_PACKAGE_GRAMS / 1000}, such as 0.75`,
    )
  }
  const centimetres = (name: 'lengthCm' | 'breadthCm' | 'heightCm') => {
    const text = fields[name].trim()
    const value = /^\d+$/.test(text) ? Number(text) : Number.NaN
    if (!(value >= 1 && value <= MAX_PACKAGE_CM)) {
      issues.push(
        `${path}.${name} must be a whole number of centimetres from 1 to ${MAX_PACKAGE_CM}`,
      )
    }
    return value
  }
  const lengthCm = centimetres('lengthCm')
  const breadthCm = centimetres('breadthCm')
  const heightCm = centimetres('heightCm')
  return issues.length > 0
    ? { ok: false, issues }
    : { ok: true, value: { weightGrams, lengthCm, breadthCm, heightCm } }
}

/**
 * A first guess at the box for several units packed together, for the
 * seller to check: their weights added up, the longest length and the
 * widest breadth, and the units stacked in height. Null when a unit has
 * no packed size on its listing.
 */
export function suggestParcel(
  units: readonly { size: PackageSize | undefined; quantity: number }[],
): PackageSize | null {
  if (units.length === 0 || units.some((unit) => !unit.size)) return null
  const sizes = units.map((unit) => ({
    ...unit.size!,
    quantity: unit.quantity,
  }))
  return {
    weightGrams: Math.min(
      MAX_PACKAGE_GRAMS,
      sizes.reduce((sum, size) => sum + size.weightGrams * size.quantity, 0),
    ),
    lengthCm: Math.max(...sizes.map((size) => size.lengthCm)),
    breadthCm: Math.max(...sizes.map((size) => size.breadthCm)),
    heightCm: Math.min(
      MAX_PACKAGE_CM,
      sizes.reduce((sum, size) => sum + size.heightCm * size.quantity, 0),
    ),
  }
}
