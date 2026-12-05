import type { Endpoint } from 'payload'
import type { CustomEndpointDocumentation } from 'payload-oapi'

import { MAX_ATLAS_ROUTE_LENGTH } from '@/endpoints/atlas/seo/atlasRoute'
import { siteHosts } from '@/lib/clients/site'
import { parseQuery, readFailureResponse, requireClientAccess } from '@/lib/endpoints'
import { baseLanguage, DEFAULT_LOCALE, localeForLanguage } from '@/lib/locales'
import {
  errorResponseDoc,
  ROOT_ENDPOINT_FORBIDDEN,
  queryParameters,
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
  summary: 'One atlas route, shaped for a Wix Velo router',
  description:
    'The same resolution `GET /api/atlas/seo` answers, in the shape a Wix Velo ' +
    'router hands to `ok()` / `redirect()` / `notFound()`. Use this **only** from a ' +
    'Wix site: every other host wants `/api/atlas/seo`. The CMS generates the ' +
    '`backend/routers.js` that calls this, on the service’s Install tab — do not ' +
    'hand-write it.\n\n' +
    '**Every page answer is HTTP 200**, with the page’s own answer in `status`: the ' +
    'router has to render something for every path Wix hands it, and an HTTP 404 ' +
    'here is indistinguishable from the endpoint being gone. A view route ' +
    '(`/gb/london/calendar`, `/search`) renders and publishes its canonical; a moved ' +
    'route (`/events/1204`, a re-slugged country) is a `301`.\n\n' +
    'Cache the answer for `cacheSeconds` — a server-rendered site reads this once per ' +
    'page view, and the router’s own cache is what bounds the volume. Sets ' +
    '`Cache-Control: public, max-age=300, s-maxage=300`.',
  operationId: 'atlasWixRoute',
  parameters: queryParameters(wixRouteQuery),
  responses: {
    '200': {
      description: 'The page to render, the route to redirect to, or `status: 404`. Always 200.',
      content: {
        'application/json': {
          schema: { $ref: '#/components/schemas/AtlasWixRouteResponse' },
        },
      },
    },
    '400': errorResponseDoc(
      `\`path\` is missing, empty, or over ${MAX_ATLAS_ROUTE_LENGTH} characters.`,
    ),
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
      const relation = routeRelation(requestedRoute, seo.route)

      // The service's own primary page, not the request: a Wix router calls us
      // server-to-server and sends no `Origin` at all.
      const onOwnSite = siteHosts(client?.site?.domain).includes(
        URL.parse(seo.canonical ?? '')?.host ?? '',
      )

      const body: AtlasWixRouteResponse = wixRouteAnswer({
        seo,
        relation,
        noindex: probe || (offLanguage && seo.type !== 'root'),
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
