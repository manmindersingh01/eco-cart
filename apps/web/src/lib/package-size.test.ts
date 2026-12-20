import { describe, expect, test } from 'vitest'
import {
  packageFieldsOf,
  parsePackageSize,
  suggestParcel,
} from './package-size'

describe('packed size', () => {
  test('reads kilograms and centimetres, and shows them back the same way', () => {
    const fields = {
      weightKg: '1.25',
      lengthCm: '30',
      breadthCm: '20',
      heightCm: '10',
    }
    const parsed = parsePackageSize(fields)
    expect(parsed).toEqual({
      ok: true,
      value: { weightGrams: 1250, lengthCm: 30, breadthCm: 20, heightCm: 10 },
    })
    expect(packageFieldsOf(parsed.ok ? parsed.value : null)).toEqual(fields)
  })

  test('all four empty is none, unless it is needed', () => {
    const empty = { weightKg: '', lengthCm: '', breadthCm: '', heightCm: '' }
    expect(parsePackageSize(empty)).toEqual({ ok: true, value: null })
    expect(parsePackageSize(empty, { required: true }).ok).toBe(false)
    expect(parsePackageSize({ ...empty, weightKg: '0.5' })).toEqual({
      ok: false,
      issues: [
        'packageSize.lengthCm must be a whole number of centimetres from 1 to 500',
        'packageSize.breadthCm must be a whole number of centimetres from 1 to 500',
        'packageSize.heightCm must be a whole number of centimetres from 1 to 500',
      ],
    })
  })

  test('guesses one box for units packed together', () => {
    const box = { weightGrams: 450, lengthCm: 20, breadthCm: 14, heightCm: 9 }
    const flat = { weightGrams: 200, lengthCm: 30, breadthCm: 10, heightCm: 2 }
    expect(
      suggestParcel([
        { size: box, quantity: 2 },
        { size: flat, quantity: 1 },
      ]),
    ).toEqual({ weightGrams: 1100, lengthCm: 30, breadthCm: 14, heightCm: 20 })
    expect(suggestParcel([{ size: undefined, quantity: 1 }])).toBeNull()
    expect(suggestParcel([])).toBeNull()
  })
})
