import type { Endpoint } from 'payload'

import { z } from 'zod'

import { normalizeMountPath, siteHosts } from '@/lib/clients/site'
import { splitMountKey } from '@/lib/clients/verification'
import { errorResponse, parseBody, requireActiveManager } from '@/lib/endpoints'
import type { Client } from '@/payload-types'
import { getPgPool, normalizeHost, quotedDbSchema } from '@/plugins/usage'

/** `POST /api/clients/:id/forget-page` response. */
export interface ForgetPageResponse {
  /** The keys dropped from `canonical.pages` and from `embedMetadata`. */
  pages: string[]
  reports: string[]
}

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
  const mount = normalizeMountPath(target.mount)
  if (site?.page && normalizeMountPath(site.page) === mount) return []
  return Object.keys(record ?? {}).filter((key) => {
    const parts = splitMountKey(key)
    return (
      !!parts &&
      hosts.includes(normalizeHost(parts.domain) ?? '') &&
      normalizeMountPath(parts.mount) === mount
    )
  })
}

/**
 * POST /api/clients/:id/forget-page
 *
 * Drop a map page the volunteer took off their site, from the Install tab's "Your map pages":
 * what the nightly check stored for it and what the widget reported from it. A page the map
 * loads on again reports itself again, so nothing is lost but a stale row.
 *
 * Manager-only, gated like `verify-embed`: the row's own access decides, through a read with the
 * caller's `req` — on `clients` the document-manager path grants read and update together.
 *
 * ⚠ **Raw SQL, because both columns are the system's** (`persistVerification`, the report
 * endpoint): they sit on the admin-locked Diagnostics tab, so no PATCH a manager sends reaches
 * them. `jsonb - text[]` deletes keys only, so a report or a nightly write landing meanwhile keeps
 * every other page.
 */
export const forgetMapPage: Endpoint = {
  path: '/:id/forget-page',
  method: 'post',
  handler: async (req) => {
    const denied = requireActiveManager(req)
    if (denied) return denied

    const clientId = Number(req.routeParams?.id)
    if (!Number.isInteger(clientId)) return errorResponse('Invalid service id.', 400)

    const parsed = await parseBody(req, body)
    if (!parsed.ok) return parsed.response

    let client: Client
    try {
      client = await req.payload.findByID({
        collection: 'clients',
        id: clientId,
        depth: 0,
        overrideAccess: false,
        req,
      })
    } catch {
      return errorResponse('Service not found.', 404)
    }

    const pages = keysForPage(client.canonical?.pages, parsed.data.page, client.site)
    const reports = keysForPage(
      client.embedMetadata as Record<string, unknown> | null,
      parsed.data.page,
      client.site,
    )
    if (pages.length + reports.length > 0) {
      const pool = getPgPool(req)
      if (!pool) throw new Error('forget-page: Postgres pool unavailable')
      await pool.query(
        `UPDATE ${quotedDbSchema(req)}.clients
         SET canonical_pages = canonical_pages - $1::text[],
             embed_metadata = embed_metadata - $2::text[]
         WHERE id = $3`,
        [pages, reports, clientId],
      )
    }
    return Response.json({ pages, reports } satisfies ForgetPageResponse)
  },
}
