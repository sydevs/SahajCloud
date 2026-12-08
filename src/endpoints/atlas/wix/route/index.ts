import type { Endpoint } from 'payload'
import type { CustomEndpointDocumentation } from 'payload-oapi'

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
 * - **Every language is indexable, at an address of its own** (#1343). A Wix
 *   Multilingual site serves each under its own path prefix, so an off-language
 *   sub-route is a page like any other: self-canonical on its own site, and
 *   never `noindex`. Only the routing probe's own path is. ⚠ The router sends
 *   no `lang` on the site's primary language, which is the service's own
 *   (`Clients.language`), not English.
 * - ⚠ **No `hreflang` row reaches Wix**, and this endpoint never sends
 *   `localeQuery`: the atlas gives each language a `?locale=` address, which a
 *   Wix site does not serve. Wix Multilingual publishes the cluster from the
 *   path prefixes it does serve (`../shape.ts`).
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
    const locale = localeForLanguage(parsed.data.lang || siteLanguage)

    const probe = isProbePath(parsed.data.path)
    const target = probe ? { kind: 'root' as const } : parseAtlasRoute(parsed.data.path)
    if (!target) return Response.json(wixNotFound(), { headers })

    // After the parse, so an unreadable `path` costs no quota unit.
    await countClientRead(req)

    try {
      // Never `localeQuery`: a Wix site localizes by path, so it serves no
      // `?locale=` URL of its own to claim as a canonical.
      const seo = await resolveAtlasSeo({ req, target, locale, localeQuery: false })
      if (!seo) return Response.json(wixNotFound(), { headers })

      // A probe's path is a token, which would always compare as `moved`.
      const requestedRoute = probe ? seo.route : normalizeAtlasPath(parsed.data.path)
      const relation = routeRelation(requestedRoute, seo.route)

      // The service's own primary page, not the request: a Wix router calls us
      // server-to-server and sends no `Origin` at all.
      const onOwnSite = siteHosts(client?.site?.domain).includes(
        URL.parse(seo.canonical ?? '')?.host ?? '',
      )

      const body: AtlasWixRouteResponse = wixRouteAnswer({
        seo,
        relation,
        noindex: probe,
        // A `view` publishes the document's canonical, so it is never self-canonical.
        selfCanonical: onOwnSite ? relation === 'exact' : seo.type === 'root',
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
