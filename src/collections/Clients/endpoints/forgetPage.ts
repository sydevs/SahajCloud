import type { Endpoint } from 'payload'

import { z } from 'zod'

import { isPrimaryPage, sameMount, siteHosts } from '@/lib/clients/site'
import { splitMountKey } from '@/lib/clients/verification'
import { parseBody, requireManagedClient } from '@/lib/endpoints'
import type { Client } from '@/payload-types'
import { getPgPool, normalizeHost, quotedDbSchema } from '@/plugins/usage'

const body = z.object({ page: z.string().max(2048) })

/**
 * Every key in a keyed record naming the same page as `page` on this site: either host twin, any
 * trailing slash. The setup page is never one — it is the Atlas address, changed in step 2.
 */
export function keysForPage(
  record: Record<string, unknown> | null | undefined,
  page: string,
  site: Client['site'],
): string[] {
  const target = splitMountKey(page)
  const hosts = siteHosts(site?.domain)
  if (!target || !hosts.includes(normalizeHost(target.domain) ?? '')) return []
  if (isPrimaryPage(site, target.domain, target.mount)) return []
  return Object.keys(record ?? {}).filter((key) => {
    const parts = splitMountKey(key)
    return (
      !!parts &&
      hosts.includes(normalizeHost(parts.domain) ?? '') &&
      sameMount(parts.mount, target.mount)
    )
  })
}

/**
 * POST /api/clients/:id/forget-page
 *
 * Drop a map page the volunteer took off their site, from the Install tab's "Your map pages":
 * what the nightly check stored for it, what the widget reported from it, and any nomination of
 * it by another page of the site. A page the map loads on again reports itself again, and a site
 * still naming it nominates it again — so nothing is lost but a stale row, and a page whose map
 * has really gone fails and stops counting on the existing three-strike ladder.
 *
 * Manager-only, gated like `verify-embed`, through `requireManagedClient`: the row's own access
 * decides — on `clients` the document-manager path grants read and update together.
 *
 * ⚠ **Raw SQL, because all three columns are the system’s** (`persistMapPage`, the report
 * endpoint): they sit on the admin-locked Diagnostics tab, so no PATCH a manager sends reaches
 * them. `jsonb - text[]` deletes keys only, so a report or a nightly write landing meanwhile keeps
 * every other page.
 */
export const forgetMapPage: Endpoint = {
  path: '/:id/forget-page',
  method: 'post',
  handler: async (req) => {
    const found = await requireManagedClient(req)
    if (!found.ok) return found.response
    const client = found.client

    const parsed = await parseBody(req, body)
    if (!parsed.ok) return parsed.response

    const pages = keysForPage(client.canonical?.pages, parsed.data.page, client.site)
    const reports = keysForPage(
      client.embedMetadata as Record<string, unknown> | null,
      parsed.data.page,
      client.site,
    )
    const nominations = keysForPage(client.nominatedPages, parsed.data.page, client.site)
    if (pages.length + reports.length + nominations.length > 0) {
      const pool = getPgPool(req)
      if (!pool) throw new Error('forget-page: Postgres pool unavailable')
      await pool.query(
        `UPDATE ${quotedDbSchema(req)}.clients
         SET canonical_pages = canonical_pages - $1::text[],
             embed_metadata = embed_metadata - $2::text[],
             nominated_pages = nominated_pages - $3::text[]
         WHERE id = $4`,
        [pages, reports, nominations, client.id],
      )
    }
    return Response.json({ pages, reports, nominations })
  },
}
