'use client'

import type { NumberFieldClientComponent } from 'payload'

import { FieldDescription, FieldError, FieldLabel, useField } from '@payloadcms/ui'
import React from 'react'

import { fieldId } from '@/components/admin/helpers/fieldId'
import { labelText } from '@/components/admin/helpers/labelText'
import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'

import { RangeSlider } from './RangeSlider'

/**
 * Payload field wrapper around `RangeSlider`: `min` and `max` come from the
 * number field itself, `step` from `admin.step`, and the tick labels from
 * `admin.custom.labels` (`{ 1: 'Low', 3: 'Medium', 5: 'High' }`).
 */
const RangeSliderField: NumberFieldClientComponent = ({ field, readOnly }) => {
  const {
    name,
    label,
    localized,
    required,
    min,
    max,
    admin: { description, className, step, custom } = {},
  } = field

  const { value, setValue, showError } = useField<number | null>()

  const labels = custom?.labels as Record<number, string> | undefined

  const effectiveMin = min ?? 0
  const effectiveMax = max ?? 10
  const effectiveStep = (step as number | undefined) ?? 1

  // Build CSS classes following PayloadCMS conventions
  const fieldClasses = [
    'field-type',
    'number',
    className,
    showError && 'error',
    readOnly && 'read-only',
  ]
    .filter(Boolean)
    .join(' ')

  // Generate aria-label for accessibility (StaticLabel handling)
  const ariaLabel = labelText(label, name)

  return (
    <div className={fieldClasses} id={fieldId(name)} style={mergeFieldStyles(field.admin)}>
      <FieldLabel label={label} localized={localized} required={required} />

      <div className="field-type__wrap">
        <FieldError path={name} showError={showError} />
        <RangeSlider
          value={value}
          onChange={setValue}
          min={effectiveMin}
          max={effectiveMax}
          step={effectiveStep}
          labels={labels}
          readOnly={readOnly}
          aria-label={ariaLabel}
        />
      </div>

      <FieldDescription description={description} path={name} />
    </div>
  )
}

export default RangeSliderField
