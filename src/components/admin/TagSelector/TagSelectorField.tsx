'use client'

import type { FieldClientComponent, RelationshipFieldClient } from 'payload'

import { FieldDescription, FieldError, FieldLabel, useField, usePayloadAPI } from '@payloadcms/ui'
import React, { useMemo } from 'react'

import { fieldId } from '@/components/admin/helpers/fieldId'
import { labelText } from '@/components/admin/helpers/labelText'
import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'

import { TagSelector, type TagOption, type TagSelectorSize } from './TagSelector'

/**
 * `TagSelector` as a Payload relationship field, marked up as Payload's own
 * relationship fields are. It serves any tag collection carrying `id` and
 * `title`, with `url` and `color` optional, and fetches those four columns
 * alone from the collection the field's `relationTo` names.
 */
const TagSelectorField: FieldClientComponent = ({ field, readOnly }) => {
  // Extract field properties with nested destructuring for admin
  const {
    name,
    label,
    localized,
    required,
    relationTo,
    hasMany = false,
    minRows,
    maxRows,
    admin: { description, className, custom } = {},
  } = field as RelationshipFieldClient

  // Extract size from custom config with type safety
  const size = (custom?.size as TagSelectorSize) || 'default'

  // Use Payload's field hook for state management
  const { value, setValue, showError } = useField<(string | number)[] | string | number | null>()

  // Extract filter query from custom config (e.g., { 'where[isParent][not_equals]': 'true' })
  const filterQuery = custom?.filterQuery as Record<string, string> | undefined

  // Fetch tags from API with PayloadCMS API hook
  const collection = Array.isArray(relationTo) ? relationTo[0] : relationTo
  const [{ data, isLoading, isError }] = usePayloadAPI(`/api/${collection}`, {
    initialParams: {
      limit: 100,
      depth: 0,
      select: { title: true, url: true, color: true, filename: true },
      ...filterQuery,
    },
  })

  // Map API docs to TagOption format
  const tags: TagOption[] = useMemo(() => {
    return (data?.docs || []) as TagOption[]
  }, [data?.docs])

  // Normalize value to array for consistent handling
  const selectedIds = useMemo(() => {
    if (!value) return []
    if (Array.isArray(value)) {
      return value.map((v) =>
        typeof v === 'object' && v !== null ? (v as { id: string | number }).id : v,
      )
    }
    return [
      typeof value === 'object' && value !== null ? (value as { id: string | number }).id : value,
    ]
  }, [value])

  // Handle value changes from TagSelector
  const handleChange = (newIds: (string | number)[]) => {
    if (hasMany) {
      setValue(newIds.length > 0 ? newIds : null)
    } else {
      setValue(newIds.length > 0 ? newIds[0] : null)
    }
  }

  // Build CSS classes following PayloadCMS conventions
  const fieldClasses = [
    'field-type',
    'relationship',
    className,
    showError && 'error',
    readOnly && 'read-only',
  ]
    .filter(Boolean)
    .join(' ')

  const ariaLabel = labelText(label, name)

  return (
    <div className={fieldClasses} id={fieldId(name)} style={mergeFieldStyles(field.admin)}>
      <FieldLabel label={label} localized={localized} required={required} />

      <div className="field-type__wrap">
        <FieldError path={name} showError={showError} />

        {isLoading && (
          <div
            style={{
              padding: 'calc(var(--base) * 0.5)',
              color: 'var(--theme-elevation-500)',
              fontSize: 'var(--admin-body-size)',
            }}
          >
            Loading tags...
          </div>
        )}

        {isError && (
          <div
            style={{
              padding: 'calc(var(--base) * 0.5)',
              color: 'var(--theme-error-500)',
              fontSize: 'var(--admin-body-size)',
            }}
          >
            Error loading tags
          </div>
        )}

        {!isLoading && !isError && tags.length === 0 && (
          <div
            style={{
              padding: 'calc(var(--base) * 0.5)',
              color: 'var(--theme-elevation-500)',
              fontSize: 'var(--admin-body-size)',
            }}
          >
            No tags available
          </div>
        )}

        {!isLoading && !isError && tags.length > 0 && (
          <TagSelector
            value={selectedIds}
            onChange={handleChange}
            options={tags}
            hasMany={hasMany}
            readOnly={readOnly}
            required={required}
            minRows={minRows}
            maxRows={maxRows}
            size={size}
            aria-label={ariaLabel}
          />
        )}
      </div>

      <FieldDescription description={description} path={name} />
    </div>
  )
}

export default TagSelectorField
