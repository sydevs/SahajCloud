import type { UIFieldServerComponent } from 'payload'

import { FieldDescription, FieldLabel, Pill } from '@payloadcms/ui'
import React from 'react'

import { ExternalLinkIcon } from '@/components/admin/ExternalLinkIcon'
import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import { StackedTable } from '@/components/admin/helpers/stackedTable'
import { isPublished } from '@/fields/publicUrlFields'
import { loadServicePages, pagePlacement } from '@/lib/pageServices'

import { PAGE_SERVICES, pageAvailability, type PagePlacements } from './availability'
import styles from './PageAvailability.module.css'
import { readAsRequestUser } from '../helpers/readAsRequestUser'

/**
 * Where this page is available — one row per service, colour-coded, as one
 * condensed table of service and status. Each service's configuration decides
 * it, by naming the page or by a tag it lists (`src/lib/pageServices`), so
 * there is nothing to set here.
 *
 * ⚠ **`readAsRequestUser` is the read gate** (#1126): a field component renders
 * on any `form-state` request, and that request names its own row.
 *
 * It reads the **published** row, not the draft the editor is typing into,
 * because that is the one a service serves.
 *
 * ⚠ **`FieldLabel` is passed no `path`**, so it renders a `<span>` rather than a
 * label resolving to a control this read-only panel does not have
 * (`docs/rules/admin-ui.md`).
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

  const rows = pageAvailability(isPublished(page._status, req.locale), placements, page.webUrl)

  return (
    <div className="field-type" style={mergeFieldStyles(field.admin)}>
      <FieldLabel label={field.label} />
      <div className={`field-type__wrap ${styles.availability}`}>
        <StackedTable
          appearance="condensed"
          verticalAlign="middle"
          columns={[
            {
              accessor: 'service',
              cells: rows.map((row) => (
                <span className={styles.service} key={row.service}>
                  <span>{row.label}</span>
                  {row.note ? <span className={styles.note}>{row.note}</span> : null}
                </span>
              )),
              heading: null,
            },
            {
              accessor: 'status',
              cells: rows.map((row) => (
                <Pill
                  key={row.service}
                  pillStyle={row.pillStyle}
                  size="small"
                  {...(row.href
                    ? {
                        to: row.href,
                        icon: <ExternalLinkIcon size={10} />,
                        // `elementProps` is typed for a ref, but Pill spreads it onto its link.
                        elementProps: { target: '_blank', rel: 'noreferrer' } as never,
                      }
                    : {})}
                >
                  {row.status}
                </Pill>
              )),
              heading: null,
            },
          ]}
          rows={rows.map((row) => ({ id: row.service }))}
        />
        {/* A `ui` field's config carries no description, so the words live here. */}
        <FieldDescription
          description="Where people can see this page. The website and the app each choose their pages in their own settings, by name or by tag."
          path={path}
        />
      </div>
    </div>
  )
}

export default PageAvailability
