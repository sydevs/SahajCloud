'use client'

import type { SlugFieldClientProps } from 'payload'

import { FieldDescription, SlugField } from '@payloadcms/ui'
import React from 'react'

import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'

/**
 * Payload's own slug field, plus the help text `slugField()` resolves into
 * `admin.description` and `SlugField` draws nowhere.
 *
 * ⚠ It reads read-only from `field.admin` alone, and nothing folds a custom
 * Field's server-derived `readOnly` back in, so both are merged below.
 */
const LockedSlugField: React.FC<SlugFieldClientProps> = (props) => {
  const { field, path, readOnly } = props

  return (
    // This root stands in for the field in its row: the description cannot go
    // inside `SlugField`, and a sibling of its root would be a second flex item.
    <div className="field-type" style={mergeFieldStyles(field.admin)}>
      {/* Spread, so an `@experimental` component's own props stay its contract. */}
      <SlugField
        {...props}
        field={{ ...field, admin: { ...field.admin, readOnly: readOnly || field.admin?.readOnly } }}
      />
      <FieldDescription description={field.admin?.description} path={path} />
    </div>
  )
}

export default LockedSlugField
