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
 * `ToggleGroup` as a Payload `select` field, marked up as `SelectInput` is.
 * Single-select initializes its value from `defaultValue` or the first option,
 * unless `admin.custom.startEmpty` leaves the choice to the reader; `hasMany`
 * does not, an empty array being a valid answer. The description is
 * `SelectDescription`'s, so `admin.custom.descriptions` reaches it.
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
