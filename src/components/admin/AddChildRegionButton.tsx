'use client'

import type { UIFieldClientComponent } from 'payload'

import { Button, useDocumentInfo, useFormFields } from '@payloadcms/ui'
import React from 'react'

import { canParent } from '@/collections/Regions/regionLevels'
import { buildRegionCreateUrl, regionLevelLabel } from '@/lib/atlasSidebar/sidebarModel'
import type { Region } from '@/payload-types'

/**
 * The "New <Level>" actions for a child tab on Regions: one for each of the tab's
 * levels that may sit directly beneath this region, so a Country offers Region
 * and City where a Region offers City alone.
 *
 * The Venues join is `on: 'breadcrumbs.doc'` (all descendants), so Payload's native
 * "Add New" would seed `breadcrumbs.doc` (a no-op the nested-docs hook overwrites)
 * instead of `parent` — `allowCreate: false` hides it. This links to the regions
 * create page with `?parent=&childLevel=`, which `RegionCreatePrefill` reads to
 * seed `parent` + `level` — the same mechanism the Atlas sidebar's "+" buttons use.
 *
 * `childLevels` comes from the field's `admin.custom` (set per tab in Regions.ts).
 */
const AddChildRegionButton: UIFieldClientComponent = ({ field }) => {
  const { id } = useDocumentInfo()
  const level = useFormFields(([fields]) => fields.level?.value)
  const custom = field?.admin?.custom as { childLevels?: Region['level'][] } | undefined
  const childLevels = custom?.childLevels?.filter((childLevel) => canParent(level, childLevel))

  // No parent id until the doc is saved; the tab only shows post-create, but guard anyway.
  if (!id || !childLevels?.length) return null

  return (
    // Payload's Button has no `style` prop, so position via a wrapper (per the
    // admin-ui rule). Absolute + no margin lifts the actions out of flow so the
    // descendant table can sit flush at the top of the tab. ⚠ Keep the
    // z-index: `.relationship-table` is `position: relative` and later in the
    // DOM, so its full-width header otherwise paints over the buttons and
    // swallows the click.
    <div style={{ display: 'flex', gap: 'calc(var(--base) / 2)', position: 'absolute', zIndex: 1 }}>
      {childLevels.map((childLevel) => (
        <Button
          buttonStyle="secondary"
          el="link"
          icon="plus"
          iconPosition="left"
          key={childLevel}
          margin={false}
          size="small"
          to={buildRegionCreateUrl(id, childLevel)}
        >
          {`New ${regionLevelLabel(childLevel)}`}
        </Button>
      ))}
    </div>
  )
}

export default AddChildRegionButton
