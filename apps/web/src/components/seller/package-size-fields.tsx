'use client'

import { Field, Input } from '@/components/ui/form-controls'
import type { PackageSizeFields } from '@/lib/package-size'

/**
 * The packed weight and size of one unit, or of one parcel: weight in
 * kilograms and three sides in centimetres, two to a row on a phone and
 * four on a wide screen. `error` gives a field's problems by its name.
 */
export function PackageSizeInputs({
  prefix,
  values,
  onChange,
  disabled,
  required,
  error,
}: {
  prefix: string
  values: PackageSizeFields
  onChange: (values: PackageSizeFields) => void
  disabled?: boolean
  required?: boolean
  error?: (
    field: 'weightGrams' | 'lengthCm' | 'breadthCm' | 'heightCm',
  ) => string | undefined
}) {
  const side = (name: 'lengthCm' | 'breadthCm' | 'heightCm', label: string) => (
    <Field
      label={label}
      htmlFor={`${prefix}-${name}`}
      error={error?.(name)}
      required={required}
    >
      <Input
        type="number"
        inputMode="numeric"
        min={1}
        max={500}
        step={1}
        value={values[name]}
        onChange={(event) =>
          onChange({ ...values, [name]: event.target.value })
        }
        disabled={disabled}
        required={required}
      />
    </Field>
  )
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <Field
        label="Weight (kg)"
        htmlFor={`${prefix}-weightKg`}
        hint="0.75 for 750 g"
        error={error?.('weightGrams')}
        required={required}
      >
        <Input
          type="number"
          inputMode="decimal"
          min={0.001}
          max={100}
          step={0.001}
          value={values.weightKg}
          onChange={(event) =>
            onChange({ ...values, weightKg: event.target.value })
          }
          disabled={disabled}
          required={required}
        />
      </Field>
      {side('lengthCm', 'Length (cm)')}
      {side('breadthCm', 'Breadth (cm)')}
      {side('heightCm', 'Height (cm)')}
    </div>
  )
}
