'use client'

import type { FieldClientComponent, SelectFieldClient } from 'payload'

import { FieldError, FieldLabel, useField } from '@payloadcms/ui'
import React, { useEffect, useMemo } from 'react'

import { fieldId } from '@/components/admin/helpers/fieldId'
import { labelText } from '@/components/admin/helpers/labelText'
import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import SelectDescription from '@/components/admin/SelectDescription'

import { ToggleGroup, type ToggleGroupOption } from './ToggleGroup'
import styles from './ToggleGroup.module.css'

/**
 * Toggle Group Field Component
 *
 * A PayloadCMS field component wrapper for ToggleGroup that provides:
 * - Field state management via useField hook
 * - Label rendering with FieldLabel
 * - Error display with FieldError
 * - Description display with SelectDescription (supports dynamic descriptions via admin.custom.descriptions)
 * - Automatic value initialization for single-select (uses defaultValue or first option), unless
 *   `admin.custom.startEmpty` leaves the choice to the reader
 * - Multi-select support via `hasMany` field property
 * - Proper field wrapper structure matching PayloadCMS SelectInput
 *
 * Features:
 * - Single-select mode (default): auto-initializes value, radio behavior
 * - Multi-select mode (`hasMany: true`): no auto-init (empty array is valid), toggle behavior
 * - Full integration with PayloadCMS validation and error handling
 * - Read-only mode support
 * - Accessible field structure with proper labels and descriptions
 * - CSS classes matching PayloadCMS field conventions
 *
 * Usage in collection config:
 * ```typescript
 * // Single-select
 * {
 *   name: 'status',
 *   type: 'select',
 *   options: [{ label: 'Draft', value: 'draft' }, { label: 'Published', value: 'published' }],
 *   admin: { components: { Field: '@/components/admin/ToggleGroupField' } },
 * }
 *
 * // Multi-select
 * {
 *   name: 'timings',
 *   type: 'select',
 *   hasMany: true,
 *   options: [{ label: 'Morning', value: 'morning' }, { label: 'Evening', value: 'evening' }],
 *   admin: { components: { Field: '@/components/admin/ToggleGroupField' } },
 * }
 * ```
 */
const ToggleGroupField: FieldClientComponent = ({ field, readOnly }) => {
  const selectField = field as SelectFieldClient
  const {
    name,
    label,
    localized,
    required,
    hasMany = false,
    options: fieldOptions,
    admin: { className, custom } = {},
  } = selectField

  // Use Payload's field hook for state management
  // Path is inferred from context - no need to pass it explicitly
  const { value, setValue, showError } = useField<string | string[]>()

  // Convert field options to ToggleButtonOption format
  // Handle both string and OptionObject formats
  const options: ToggleGroupOption[] = useMemo(
    () =>
      fieldOptions.map((opt) => {
        if (typeof opt === 'string') {
          // String option - use as both label and value
          return { label: opt, value: opt }
        }
        // OptionObject - extract label and value
        const optLabel = typeof opt.label === 'string' ? opt.label : opt.value
        return { label: optLabel, value: opt.value }
      }),
    [fieldOptions],
  )

  // For single-select: ensure we always have a value (use first option if empty)
  // For multi-select: skip auto-initialization (empty array is valid)
  const startEmpty = custom?.startEmpty === true
  useEffect(() => {
    if (!hasMany && !startEmpty && !value && options.length > 0) {
      setValue(options[0].value)
    }
  }, [hasMany, startEmpty, value, options, setValue])

  // Build CSS classes following PayloadCMS conventions
  // Note: PayloadCMS uses 'field-type' as the base class, not 'field'
  const fieldClasses = [
    'field-type',
    'select',
    styles.field,
    className,
    showError && 'error',
    readOnly && 'read-only',
  ]
    .filter(Boolean)
    .join(' ')

  // Generate aria-label for accessibility
  const ariaLabel = labelText(label, name)

  // Normalize value for the ToggleGroup component
  const normalizedValue = hasMany
    ? ((Array.isArray(value) ? value : []) as string[])
    : (value as string) || ''

  return (
    <div className={fieldClasses} id={fieldId(name)} style={mergeFieldStyles(selectField.admin)}>
      <FieldLabel label={label} localized={localized} required={required} />

      <div className="field-type__wrap">
        <FieldError path={name} showError={showError} />

        {hasMany ? (
          <ToggleGroup
            hasMany
            value={normalizedValue as string[]}
            onChange={setValue as (value: string[]) => void}
            options={options}
            readOnly={readOnly}
            clearable={!required}
            aria-label={ariaLabel}
          />
        ) : (
          <ToggleGroup
            value={normalizedValue as string}
            onChange={setValue as (value: string) => void}
            options={options}
            readOnly={readOnly}
            clearable={!required}
            aria-label={ariaLabel}
          />
        )}
      </div>

      <SelectDescription field={field as SelectFieldClient} path={name} />
    </div>
  )
}

export default ToggleGroupField
