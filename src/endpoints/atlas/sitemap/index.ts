import type { AtlasSitemapResponse } from '../../responseTypes'
import type { Endpoint } from 'payload'
import type { CustomEndpointDocumentation } from 'payload-oapi'

import { z } from 'zod'

import { requestingPageFrom, requestingPageQuery } from '@/lib/atlas/requestingPage'
import {
  parseQuery,
  readFailureResponse,
  requireClientAccess,
  requireIntegerClientId,
} from '@/lib/endpoints'
import {
  errorResponseDoc,
  queryParameters,
  refResponse,
  ROOT_ENDPOINT_FORBIDDEN,
} from '@/lib/openapi/operations'
import { publicReadCacheHeaders } from '@/plugins/cache'
import { countClientRead } from '@/plugins/usage'

import { resolveAtlasSitemap } from './resolve'

const querySchema = z.object(requestingPageQuery)

const openapi = {
  tags: ['Atlas'],
  summary: 'Retrieve the atlas sitemap',
  description:
    "Use this to add the atlas to a host site's sitemap. Returns every atlas page whose " +
    'canonical is on your site, one row per language, the same as `canonical` from `GET ' +
    '/api/atlas/seo` read in that language. This takes no `locale`, so a `/seo` read asking in ' +
    'a language we have not yet recorded your page in answers on that page where this still ' +
    'names ours. Not paginated. Finished events, and places with no current event, ' +
    'are excluded. Send the same `page` and `home` you send there, so your home view is ' +
    'listed as your page.',
  operationId: 'atlasSitemap',
  parameters: queryParameters(querySchema),
  responses: {
    '200': refResponse('AtlasSitemapResponse', 'Canonical URLs this client owns; empty when none.'),
    '400': errorResponseDoc('`page` or `home` is too long.'),
    '403': errorResponseDoc(ROOT_ENDPOINT_FORBIDDEN),
    '500': errorResponseDoc('The sitemap could not be built.'),
  },
} satisfies CustomEndpointDocumentation

/**
 * GET /api/atlas/sitemap
 *
 * Every atlas URL the calling client owns, so a consumer can build a sitemap (#650):
 * `/seo` answers one route at a time and nothing else enumerates them. A consumer must
 * not compose the routes itself — a second implementation of the URL rule, free to
 * disagree with `canonicalUrl.ts`, publishes 404s to a crawler on purpose. Both read
 * `listedPagesFor`, and `tests/int/atlas-sitemap.int.spec.ts` asserts the two agree. ⚠ **Only
 * `/seo` takes a `locale`**, so the one language it can move onto the asking page
 * (`withRequestingPage`) is the one row the two differ on, until a check records that page.
 *
 * Returns `AtlasSitemapResponse` (see ./responseTypes), per-client unlike `/seo`, so
 * `Vary: Authorization` keys a separate cached variant per API key.
 */
export const atlasSitemap: Endpoint = {
  path: '/atlas/sitemap',
  method: 'get',
  custom: { openapi },
  handler: async (req) => {
    // Registered at the config root, because the answer spans regions *and* events, so no
    // collection owns it — and the usage plugin's `beforeOperation` gates never fire here.
    // `requireClientAccess` stands in for the access half and `countClientRead` for the
    // meter (#891); the forwarded collection reads still run both (`docs/rules/endpoints.md`).
    const denied = requireClientAccess(req)
    if (denied) return denied

    // The gate has established a published `clients` user; this is
    // the id that read leaves on the request. Its docblock carries why an
    // unusable one must fail loudly rather than answer "you own nothing".
    const caller = requireIntegerClientId(
      req,
      'Failed to build the sitemap for this client.',
      'atlas/sitemap',
    )
    if (!caller.ok) return caller.response
    const { clientId } = caller

    const parsed = parseQuery(req, querySchema)
    if (!parsed.ok) return parsed.response

    // A root endpoint runs no collection `beforeOperation` hook, so it counts itself
    // (#891). The reads below happen to count it too, so this is the floor rather than the
    // only count, and what keeps the route at 1 if that ever stops being true. Idempotent,
    // so the pair never costs two.
    await countClientRead(req)

    try {
      // Only pages whose canonical is on this client's site, one row per listed language,
      // whatever `?locale=` says; the *nearest* declaring ancestor owns a subtree, and one
      // client may also be the canonical fallback (#652). Owning nothing answers
      // `{ urls: [] }`, not a 404. `lastmod` is `updatedAt`, which a consumer cannot derive.
      const body: AtlasSitemapResponse = {
        generated: new Date().toISOString(),
        urls: (
          await resolveAtlasSitemap({
            req,
            clientId,
            requesting: requestingPageFrom(req, parsed.data),
          })
        ).urls,
      }
      return Response.json(body, { headers: publicReadCacheHeaders(req, ['events', 'regions']) })
    } catch (error) {
      return readFailureResponse(req, error, 'Failed to build the sitemap for this client.', {
        handler: 'atlas/sitemap',
        msg: 'atlasSitemap: read failed',
        clientId,
      })
    }
  },
}
