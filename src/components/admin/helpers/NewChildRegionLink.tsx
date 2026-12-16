'use client'

import { Button } from '@payloadcms/ui'

import { buildRegionCreateUrl, regionLevelLabel } from '@/lib/atlasSidebar/sidebarModel'
import type { Region } from '@/payload-types'

/**
 * "New <Level>": the regions create page with its parent and level filled in,
 * through the same `RegionCreatePrefill` params as the Atlas sidebar's "+".
 */
export const NewChildRegionLink = ({
  level,
  parentId,
}: {
  level: Region['level']
  parentId: number | string
}) => (
  <Button
    buttonStyle="secondary"
    el="link"
    icon="plus"
    iconPosition="left"
    margin={false}
    size="small"
    to={buildRegionCreateUrl(parentId, level)}
  >
    {`New ${regionLevelLabel(level)}`}
  </Button>
)
