import type { Endpoint } from 'payload'
import type { CustomEndpointDocumentation } from 'payload-oapi'

import { siteHosts } from '@/lib/clients/site'
import {
  parseQuery,
  readFailureResponse,
  requireClientAccess,
  requireIntegerClientId,
} from '@/lib/endpoints'
import {
  errorResponseDoc,
  ROOT_ENDPOINT_FORBIDDEN,
  queryParameters,
} from '@/lib/openapi/operations'
import type { Client } from '@/payload-types'
import { publicReadCacheHeaders } from '@/plugins/cache'
import { countClientRead } from '@/plugins/usage'

import { resolveAtlasSitemap } from '../../sitemap/resolve'
import { type AtlasWixSitemapEntry, wixSitemapQuery } from '../contract'
import { wixSitemapEntries } from '../shape'

const openapi = {
  tags: ['Atlas'],
  summary: 'Every atlas page this client owns, as Wix sitemap entries',
  description:
    'The same ownership resolution `GET /api/atlas/sitemap` answers, as the list a ' +
    'Velo `*_SiteMap` function returns. Use this **only** from a Wix site.\n\n' +
    '**An array, not an envelope**, because that is what Wix returns. ' +
    '`/api/atlas/sitemap`’s `generated` timestamp is deliberately absent — it is the ' +
    'one field that moves between two otherwise identical answers, and Wix caches ' +
    'whole responses.\n\n' +
    '**Every `url` is relative and carries `prefix`** — `/free-classes/ca/ontario` — ' +
    'which is the opposite of `redirect` on `/api/atlas/wix/route`: a redirect passes ' +
    'through the router, which composes its own prefix, and a sitemap entry does not. ' +
    '**Only pages on this client’s own site** (`site.domain`, or its www twin) are ' +
    'listed; a client with no domain gets `[]`, which is an answer rather than an ' +
    'error. Finished classes are excluded, and a document whose canonical cannot be ' +
    'published is omitted rather than sent empty — both as on `/api/atlas/sitemap`. ' +
    'Sets `Cache-Control: public, max-age=300, s-maxage=300` on ' +
    '`Vary: Authorization`.',
  operationId: 'atlasWixSitemap',
  parameters: queryParameters(wixSitemapQuery),
  responses: {
    '200': {
      description:
        'Every page this client owns on its own site, ascending by route. Empty when ' +
        'it owns none, or has no domain.',
      content: {
        'application/json': {
          schema: {
            type: 'array',
            items: { $ref: '#/components/schemas/AtlasWixSitemapEntry' },
          },
        },
      },
    },
    '400': errorResponseDoc('`prefix` is missing, or not one lowercase path segment.'),
    '403': errorResponseDoc(ROOT_ENDPOINT_FORBIDDEN),
    '500': errorResponseDoc('The sitemap could not be built.'),
  },
} satisfies CustomEndpointDocumentation

/**
 * GET /api/atlas/wix/sitemap?prefix=free-classes
 *
 * Every atlas page this client owns, as Velo `*_SiteMap` entries (#1055) — the
 * resolution `GET /api/atlas/sitemap` answers from, so a Wix sitemap and its
 * pages' canonicals cannot name different URLs.
 *
 * - **An array, not an envelope**, returned verbatim by the generated function.
 *   No `generated` timestamp: Wix caches whole responses, and it is the one
 *   field that moves between two identical answers.
 * - A client with no `site.domain` has no host, and gets `[]` — an answer, not
 *   an error.
 *
 * A root endpoint, so the gates are called by hand (`docs/rules/endpoints.md`).
 */
export const atlasWixSitemap: Endpoint = {
  path: '/atlas/wix/sitemap',
  method: 'get',
  custom: { openapi },
  handler: async (req) => {
    const denied = requireClientAccess(req)
    if (denied) return denied

    const parsed = parseQuery(req, wixSitemapQuery)
    if (!parsed.ok) return parsed.response

    const caller = requireIntegerClientId(
      req,
      'Failed to build the sitemap for this client.',
      'atlas/wix/sitemap',
    )
    if (!caller.ok) return caller.response
    const { clientId } = caller

    await countClientRead(req)

    try {
      const body: AtlasWixSitemapEntry[] = wixSitemapEntries({
        resolution: await resolveAtlasSitemap({ req, clientId }),
        prefix: parsed.data.prefix,
        hosts: siteHosts((req.user as Client | undefined)?.site?.domain),
      })
      return Response.json(body, { headers: publicReadCacheHeaders(req, ['events', 'regions']) })
    } catch (error) {
      return readFailureResponse(req, error, 'Failed to build the sitemap for this client.', {
        handler: 'atlas/wix/sitemap',
        msg: 'atlasWixSitemap: read failed',
        clientId,
      })
    }
  },
}
