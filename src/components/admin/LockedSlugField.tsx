'use client'

import type { SlugFieldClientProps } from 'payload'

import { FieldDescription, SlugField } from '@payloadcms/ui'
import React from 'react'

import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'

/**
 * Payload's own slug field, plus the help text `slugField()` resolves into
 * `admin.description` and `SlugField` draws nowhere.
 *
 * ⚠ `SlugField` reads read-only from `field.admin` alone, and a custom Field's
 * `readOnly` prop is the server's own derivation from `access.update`, which no
 * client hook folds back in — so the two are merged here, or Unlock is offered
 * where the save would be refused.
 */
const LockedSlugField: React.FC<SlugFieldClientProps> = ({ field, path, readOnly, useAsSlug }) => (
  // This root stands in for the field in its row: the description cannot go
  // inside `SlugField`, and a sibling of its root would be a second flex item.
  <div className="field-type" style={mergeFieldStyles(field.admin)}>
    <SlugField
      field={{ ...field, admin: { ...field.admin, readOnly: readOnly || field.admin?.readOnly } }}
      path={path}
      useAsSlug={useAsSlug}
    />
    <FieldDescription description={field.admin?.description} path={path} />
  </div>
)

export default LockedSlugField
