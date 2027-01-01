'use client'

import type { TextFieldClientProps } from 'payload'

import { FieldDescription, SlugField } from '@payloadcms/ui'
import React, { useMemo } from 'react'

import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'

/**
 * Payload's own slug field, plus the help text `slugField()` resolves into
 * `admin.description` and `SlugField` draws nowhere.
 *
 * ⚠ `SlugField` reads read-only from `field.admin`, never from the `readOnly`
 * prop Payload derives from the field's `access.update` — so the derived value
 * is carried in, or a manager who may not update the slug is offered Unlock.
 */
const LockedSlugField: React.FC<TextFieldClientProps> = ({ field, path, readOnly }) => {
  const { custom, description } = field.admin ?? {}
  const useAsSlug = (custom as { useAsSlug?: string } | undefined)?.useAsSlug ?? 'title'

  const lockedField = useMemo(
    () => ({ ...field, admin: { ...field.admin, readOnly } }),
    [field, readOnly],
  )

  // A root of ours, because the description cannot go inside `SlugField` and a
  // sibling of its root would be a second flex item in the row the field sits in.
  return (
    <div className="field-type" style={mergeFieldStyles(field.admin)}>
      <SlugField field={lockedField} path={path} useAsSlug={useAsSlug} />
      <FieldDescription description={description} path={path} />
    </div>
  )
}

export default LockedSlugField
