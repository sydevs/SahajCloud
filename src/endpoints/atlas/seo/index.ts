import type { AtlasSeoResponse } from '../../responseTypes'
import type { Endpoint } from 'payload'
import type { CustomEndpointDocumentation } from 'payload-oapi'

import { z } from 'zod'

import { requestingPageFrom, requestingPageQuery } from '@/lib/atlas/requestingPage'
import {
  errorResponse,
  parseQuery,
  readFailureResponse,
  requireClientAccess,
} from '@/lib/endpoints'
import type { LocaleCode } from '@/lib/locales'
import { DEFAULT_LOCALE, LOCALE_CODES } from '@/lib/locales'
import {
  errorResponseDoc,
  queryParameters,
  refResponse,
  ROOT_ENDPOINT_FORBIDDEN,
} from '@/lib/openapi/operations'
import { publicReadCacheHeaders } from '@/plugins/cache'
import { countClientRead } from '@/plugins/usage'

import { MAX_ATLAS_ROUTE_LENGTH, parseAtlasRoute } from './atlasRoute'
import { jsonLdEscape } from './jsonLd'
import { resolveAtlasSeo } from './resolve'

const querySchema = z.object({
  route: z.string().min(1).max(MAX_ATLAS_ROUTE_LENGTH),
  locale: z.enum(LOCALE_CODES).optional(),
  ...requestingPageQuery,
})

const openapi = {
  tags: ['Atlas'],
  summary: 'Retrieve SEO for an atlas route',
  description:
    'Use this to server-render a host page for an atlas route, such as `/gb/london` ' +
    'or `/gb/london/1204`, so search engines see real content. Returns the head ' +
    'metadata and page content. Redirect to `canonical` when it differs from your ' +
    'URL, and emit `jsonLd` as is. Regions have no description, so `description` is ' +
    '`null` for them. A route that names no region or event, such as `/search`, ' +
    "returns the atlas root. Send `page`, your page's own address, so `/` is answered " +
    "with the view your page shows bare — the script's `home`, which you send as `home` " +
    'where you know it (empty when it names none), else the region your website claims — and ' +
    '`/world` is the world ' +
    'list. `canonical` and `alternates` name the pages of the languages the route is listed ' +
    "in: yours where you have one, else We Meditate's.",
  operationId: 'atlasSeo',
  parameters: [
    {
      name: 'route',
      in: 'query',
      required: true,
      description: 'The atlas route, e.g. `/gb/london`, with no query or fragment.',
      schema: { type: 'string', minLength: 1, maxLength: MAX_ATLAS_ROUTE_LENGTH },
    },
    {
      name: 'locale',
      in: 'query',
      required: false,
      description:
        'Locale to render, and the language whose page `canonical` names where the route is ' +
        'listed in it. Defaults to `en`.',
      schema: { type: 'string', enum: LOCALE_CODES },
    },
    ...queryParameters(z.object(requestingPageQuery)),
  ],
  responses: {
    '200': refResponse(
      'AtlasSeoResponse',
      'Metadata and content for the resolved root, region or event.',
    ),
    '400': errorResponseDoc('Invalid `route` or `locale`.'),
    '403': errorResponseDoc(ROOT_ENDPOINT_FORBIDDEN),
    '404': errorResponseDoc('No such region or event, or not a valid route.'),
    '500': errorResponseDoc('The metadata could not be built.'),
  },
} satisfies CustomEndpointDocumentation

/**
 * GET /api/atlas/seo?route=/gb/london&locale=fr
 *
 * Everything a host page needs to render one atlas route: its `<head>` metadata **and** the
 * content it renders as children of `<sahaj-atlas>`, in one call (#645).
 *
 * **Keyed by route, not by id**, and parsed by the same rule the widget applies to the same string
 * (`./atlasRoute`), so a server-rendered page and the widget upgrading over it can never disagree
 * about which document a URL names; an id-keyed one would resolve path → id in PHP and TS both.
 *
 * **It lives here, not in a shared package**: only this service can walk region ownership to the
 * client that owns a region's canonical URLs (#640), and only it holds the Lexical description.
 */
export const atlasSeo: Endpoint = {
  path: '/atlas/seo',
  method: 'get',
  custom: { openapi },
  handler: async (req) => {
    // Registered at the config root (the route may name a region *or* an event), so the usage
    // plugin's `beforeOperation` gates never fire for the handler: `requireClientAccess` and
    // `countClientRead` stand in for them (`docs/rules/endpoints.md`, #891). The reads it
    // forwards do run them, so published-only access and project visibility still apply.
    const denied = requireClientAccess(req)
    if (denied) return denied

    const parsed = parseQuery(req, querySchema)
    if (!parsed.ok) return parsed.response
    // The schema already refused anything else; this narrows `string` to the
    // locale union the reads take, without a cast.
    const locale: LocaleCode = parsed.data.locale ?? DEFAULT_LOCALE

    // **Keyed by the terminal segment**, so stale ancestry — a region moved, a country re-slugged
    // to its ISO code (#556) — still resolves, and the answer's `route` and `canonical` name the
    // URL the host should redirect to. A route past {@link MAX_ATLAS_ROUTE_LENGTH}, or an empty
    // one, is a 400 instead: the query schema refuses it before the parser is reached.
    const target = parseAtlasRoute(parsed.data.route)
    if (!target) return errorResponse('That is not a valid atlas route.', 404)

    // A root endpoint runs no collection `beforeOperation` hook, so it counts
    // itself. Idempotent, so the `regions` read a region or event route makes
    // adds nothing — and the **root** route reads no metered collection at all,
    // which is why it counted nothing before #891.
    await countClientRead(req)

    try {
      const requesting = requestingPageFrom(req, parsed.data)
      // The atlas root is answered, not refused (#739): `/` and every bare view route come back as
      // `type: 'root'`, titled from `sy-atlas-translations` and never blank — `./rootStrings` owns
      // that fallback order. A `description` is `null` wherever the locale carries none (#778), a
      // region's always. A region's `content.events` caps at 50, with `eventCount` the true total.
      const seo = await resolveAtlasSeo({ req, target, locale, requesting })
      // "Names nothing" and "is not a route" are deliberately different answers: this 404 is a
      // region or event that does not exist, the one above a string we refuse to read.
      if (!seo) return errorResponse('That route does not name a region or an event.', 404)

      // ⚠ **The one place the graph is serialized** (#1055), so no other reader
      // parses its way back out. Annotated, not inferred: `Response.json` takes
      // `unknown`, and dropping `jsonLd` would silently break 13 installed plugins.
      // A consumer emits the string verbatim: already escaped for a `<script>`, never re-escaped.
      const { jsonLdGraph, ...rest } = seo
      const body: AtlasSeoResponse = { ...rest, jsonLd: jsonLdEscape(jsonLdGraph) }

      // `canonical` is the route on the owner's page in `locale`, else We Meditate's
      // (sydevs/SahajAtlasWeb#667); where the route is not listed in that language it names the
      // English page (#1391), so it need not equal `webUrl`. No HTML crosses this wire: the
      // WordPress plugin echoes `content.paragraphs` into a template `wp_kses` never sees.
      return Response.json(body, { headers: publicReadCacheHeaders(req, ['events', 'regions']) })
    } catch (error) {
      return readFailureResponse(req, error, 'Failed to build the SEO metadata for that route.', {
        handler: 'atlas/seo',
        msg: 'atlasSeo: read failed',
        clientId: req.user?.id,
        route: parsed.data.route,
      })
    }
  },
}
