import type { UIFieldServerComponent } from 'payload'

import React from 'react'

import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import { isPublished } from '@/fields/publicUrlFields'
import { loadServicePages, pagePlacement } from '@/lib/pageServices'

import {
  AVAILABILITY_DESCRIPTION,
  PAGE_SERVICES,
  pageAvailability,
  type PagePlacements,
} from './availability'
import { AvailabilityField } from './AvailabilityField'
import { readAsRequestUser } from '../helpers/readAsRequestUser'

/**
 * Where this page is available — one row per service, colour-coded. Each
 * service's configuration decides it, by naming the page or by a tag it lists
 * (`src/lib/pageServices`), so there is nothing to set here.
 *
 * ⚠ **`readAsRequestUser` is the read gate** (#1126): a field component renders
 * on any `form-state` request, and that request names its own row.
 *
 * It reads the **published** row, not the draft the editor is typing into,
 * because that is the one a service serves.
 */
const PageAvailability: UIFieldServerComponent = async ({ field, id, path, req }) => {
  const pageId = typeof id === 'string' ? Number(id) : id
  if (pageId == null || Number.isNaN(pageId)) return null

  const page = await readAsRequestUser(req, 'pages', pageId, {
    _status: true,
    tags: true,
    webUrl: true,
  })
  if (!page) return null

  const placements = Object.fromEntries(
    await Promise.all(
      PAGE_SERVICES.map(async (service) => [
        service,
        pagePlacement(page, await loadServicePages(req, service)),
      ]),
    ),
  ) as PagePlacements

  return (
    <AvailabilityField
      description={AVAILABILITY_DESCRIPTION}
      label={field.label}
      path={path}
      // The app row takes no link: `appUrl` is a `wemeditate://` route a browser cannot open.
      rows={pageAvailability(isPublished(page._status, req.locale), placements, {
        web: page.webUrl,
      })}
      style={mergeFieldStyles(field.admin)}
    />
  )
}

export default PageAvailability
