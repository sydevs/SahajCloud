'use client'

import type { UIFieldClientComponent } from 'payload'

import { useDocumentInfo } from '@payloadcms/ui'
import React from 'react'

import { NewChildRegionLink } from '@/components/admin/helpers/NewChildRegionLink'
import type { Region } from '@/payload-types'

/**
 * The "New <Level>" action over a recursive child-join tab on Regions, for the
 * `childLevel` in the field's `admin.custom`.
 *
 * It replaces the join's own "Add New", which would seed the `on` field
 * (`breadcrumbs.doc`, which the nested-docs hook overwrites) and not `parent`.
 */
const AddChildRegionButton: UIFieldClientComponent = ({ field }) => {
  const { id } = useDocumentInfo()
  const custom = field?.admin?.custom as { childLevel?: Region['level'] } | undefined

  // No parent id until the doc is saved; the tab only shows post-create, but guard anyway.
  if (!id || !custom?.childLevel) return null

  return (
    // Out of flow, so the table sits flush at the top of the tab. ⚠ Keep the
    // z-index: `.relationship-table` is `position: relative` and later in the
    // DOM, so its full-width header otherwise paints over the button and
    // swallows the click.
    <div style={{ position: 'absolute', zIndex: 1 }}>
      <NewChildRegionLink level={custom.childLevel} parentId={id} />
    </div>
  )
}

export default AddChildRegionButton
