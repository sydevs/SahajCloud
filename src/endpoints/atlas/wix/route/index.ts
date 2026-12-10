import type { Endpoint } from 'payload'
import type { CustomEndpointDocumentation } from 'payload-oapi'

import { canonicalOwnerForClient, getHomeRegion } from '@/lib/atlas/regionOwners'
import { siteHosts } from '@/lib/clients/site'
import { parseQuery, readFailureResponse, requireClientAccess } from '@/lib/endpoints'
import { baseLanguage, DEFAULT_LOCALE, localeForLanguage } from '@/lib/locales'
import {
  errorResponseDoc,
  queryParameters,
  refResponse,
  ROOT_ENDPOINT_FORBIDDEN,
} from '@/lib/openapi/operations'
import type { Client } from '@/payload-types'
import { publicReadCacheHeaders } from '@/plugins/cache'
import { countClientRead } from '@/plugins/usage'

import { parseAtlasRoute } from '../../seo/atlasRoute'
import { resolveAtlasSeo } from '../../seo/resolve'
import { type AtlasWixRouteResponse, wixRouteQuery } from '../contract'
import {
  isProbePath,
  normalizeAtlasPath,
  routeRelation,
  wixNotFound,
  wixRouteAnswer,
} from '../shape'

const openapi = {
  tags: ['Atlas'],
  summary: 'Resolve an atlas route for Wix',
  description:
    "Use this from a Wix site's router to render an atlas page; other hosts use `GET " +
    '/api/atlas/seo`. Call it through the `backend/routers.js` generated on the ' +
    "service's Install tab. Always HTTP 200, with the outcome in `status`. Cache the " +
    'answer for `cacheSeconds`.',
  operationId: 'atlasWixRoute',
  parameters: queryParameters(wixRouteQuery),
  responses: {
    '200': refResponse(
      'AtlasWixRouteResponse',
      'The page to render, a route to redirect to, or `status: 404`.',
    ),
    '400': errorResponseDoc('Invalid `path`.'),
    '403': errorResponseDoc(ROOT_ENDPOINT_FORBIDDEN),
    '500': errorResponseDoc('The page metadata could not be built.'),
  },
} satisfies CustomEndpointDocumentation

/**
 * GET /api/atlas/wix/route?path=/ca/ontario&lang=en
 *
 * One atlas route, shaped for a Wix Velo router (#1055): a serializer over the
 * resolution `GET /api/atlas/seo` answers from. Why it is a second shape, and
 * the `status`/`redirect` contract, are in `../shape.ts`.
 *
 * Contract notes the generated `routers.js` depends on:
 *
 * - **`links` is empty when the page is its own canonical** — the exact route,
 *   canonicalised on this site's own hosts — and for the root of a site that
 *   does not own it. ⚠ That second case is the WordPress plugin's trap 15: the
 *   root is the one page that may not canonicalise to another domain. A view of
 *   the root on its own site links its canonical, as `/api/atlas/seo` does.
 * - ⚠ **Self-canonical assumes the router is installed at `site.page`**, since
 *   only the router knows the URL Wix serves and this compares hosts. The
 *   Install tab validates the prefix against that page; the two change together.
 * - **A language other than the site's own gets `noindex` on sub-routes.**
 *   Nothing in the atlas is translated, so it would be one page at two
 *   addresses. The root is exempt: Wix Multilingual declares its languages.
 *   ⚠ The router sends no `lang` on the site's primary language, which is the
 *   service's own (`Clients.language`), not English.
 *
 * A root endpoint, like `/api/atlas/seo`, so `requireClientAccess` and
 * `countClientRead` stand in for the usage plugin's gates
 * (`docs/rules/endpoints.md`).
 *
 * ⚠ **It is metered like any other client read, and a server-rendered site
 * reads once per page view.** Only the router's `cache.ttl` bounds the volume;
 * a router published without its cache block crosses `HIGH_USAGE_THRESHOLD` on
 * ordinary traffic.
 */
export const atlasWixRoute: Endpoint = {
  path: '/atlas/wix/route',
  method: 'get',
  custom: { openapi },
  handler: async (req) => {
    const denied = requireClientAccess(req)
    if (denied) return denied

    const parsed = parseQuery(req, wixRouteQuery)
    if (!parsed.ok) return parsed.response
    const headers = publicReadCacheHeaders(req, ['events', 'regions'])

    const client = req.user as Client | undefined
    // `Clients.language` is a bare ISO 639-1 subtag, not a locale (#957).
    const siteLanguage = client?.language ?? baseLanguage(DEFAULT_LOCALE)
    const requested = parsed.data.lang || siteLanguage
    const locale = localeForLanguage(requested)
    const offLanguage = requested.split('-')[0].toLowerCase() !== siteLanguage

    const probe = isProbePath(parsed.data.path)
    const target = probe ? { kind: 'root' as const } : parseAtlasRoute(parsed.data.path)
    if (!target) return Response.json(wixNotFound(), { headers })

    // After the parse, so an unreadable `path` costs no quota unit.
    await countClientRead(req)

    try {
      const seo = await resolveAtlasSeo({ req, target, locale })
      if (!seo) return Response.json(wixNotFound(), { headers })

      // A probe's path is a token, which would always compare as `moved`.
      const requestedRoute = probe ? seo.route : normalizeAtlasPath(parsed.data.path)
      let relation = routeRelation(requestedRoute, seo.route)
      let redirect: string | undefined

      // A client's home region is its mount page (#1384): `/` answers it, so
      // that is the page itself, and the region's own route is a `moved` one
      // whose destination is the prefix alone. Only a region answer can be
      // either, so every other route skips the ownership reads.
      if (!probe && seo.type === 'region') {
        if (target.kind === 'root') {
          relation = requestedRoute === '/' ? 'exact' : 'view'
        } else if (relation === 'exact') {
          const owner = await canonicalOwnerForClient(req, client?.id)
          if ((await getHomeRegion(req, owner))?.id === seo.id) {
            relation = 'moved'
            redirect = ''
          }
        }
      }

      // The service's own primary page, not the request: a Wix router calls us
      // server-to-server and sends no `Origin` at all.
      const onOwnSite = siteHosts(client?.site?.domain).includes(
        URL.parse(seo.canonical ?? '')?.host ?? '',
      )

      const body: AtlasWixRouteResponse = wixRouteAnswer({
        seo,
        relation,
        // The landing route is the root page, though it answers a region.
        noindex: probe || (offLanguage && seo.type !== 'root' && target.kind !== 'root'),
        // A `view` publishes the document's canonical, so it is never self-canonical.
        selfCanonical: onOwnSite ? relation === 'exact' : seo.type === 'root',
        redirect,
      })
      return Response.json(body, { headers })
    } catch (error) {
      return readFailureResponse(req, error, 'Failed to build the page metadata for that route.', {
        handler: 'atlas/wix/route',
        msg: 'atlasWixRoute: read failed',
        clientId: req.user?.id,
        path: parsed.data.path,
      })
    }
  },
}
