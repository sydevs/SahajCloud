import type { PayloadRequest } from 'payload'

import { z } from 'zod'

import { getHomeOverride, setHomeOverride } from '@/lib/atlas/regionOwners'
import { getRegionTree } from '@/lib/atlas/regionTree'
import { isHomeRoute } from '@/lib/clients/canonical'
import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import { reportedHome } from '@/lib/clients/languagePages'
import type { SiteFields } from '@/lib/clients/site'
import { isPrimaryPage, normalizeMountPath, siteHosts } from '@/lib/clients/site'
import { splitMountKey } from '@/lib/clients/verification'
import { relationId } from '@/lib/utilities/relationId'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'
import type { ClientLanguagePages } from '@/payload-types'
import { normalizeHost } from '@/plugins/usage/originEnforcement'

const CALLER_MEMO_KEY = 'atlas:callerClient'

/** The longest page address read; the same bound a reported mount key has. */
const MAX_PAGE_LENGTH = 2048
/** The longest home view read; `isHomeRoute`'s own bound. */
const MAX_HOME_LENGTH = 512

/**
 * The requesting page's `page` and `home`, shared by `/api/atlas/seo` and `/api/atlas/sitemap`.
 * Neither is refused for naming nothing we know: the host cannot know what we hold.
 */
export const pageQueryFields = {
  page: z.string().max(MAX_PAGE_LENGTH).optional(),
  home: z.string().max(MAX_HOME_LENGTH).optional(),
}

export const PAGE_QUERY_PARAMETERS = [
  {
    name: 'page',
    in: 'query' as const,
    required: false,
    description:
      "The requesting page's own address with no atlas route: origin plus the `base` " +
      'in path routing, origin plus path (and a WordPress `?p=`) in query routing. ' +
      'An address the service has no record of is read as none.',
    schema: { type: 'string' as const, maxLength: MAX_PAGE_LENGTH },
  },
  {
    name: 'home',
    in: 'query' as const,
    required: false,
    description:
      'The route that page shows bare, as its script names it (`home`), e.g. `/gb/london`. ' +
      'Send it when you know it: it is answered as the page itself, ahead of what we last ' +
      'verified. Omit it when the page names none. A value that is not a route is ignored.',
    schema: { type: 'string' as const, maxLength: MAX_HOME_LENGTH },
  },
]

interface CallerRow {
  region?: unknown
  site?: SiteFields | null
  embedMetadata?: EmbedMetadata | null
  canonical?: {
    pages?: ClientLanguagePages | null
    verification?: {
      verified?: { domain?: string | null; mount?: string | null; home?: string | null } | null
    } | null
  } | null
}

/** The requesting service's row, read once per request. */
function getCaller(req: PayloadRequest): Promise<CallerRow | null> {
  return memoizeOnRequest(req, CALLER_MEMO_KEY, async () => {
    // A manager (the local auto-login included) asks as nobody's page.
    if (req.user?.collection !== 'clients') return null
    const { docs } = await req.payload.find({
      collection: 'clients',
      where: { id: { equals: req.user.id } },
      limit: 1,
      depth: 0,
      pagination: false,
      overrideAccess: true,
      select: { region: true, site: true, embedMetadata: true, canonical: true },
      req,
    })
    return (docs[0] as CallerRow | undefined) ?? null
  })
}

/** The host and mount a page's bare address names, or `null` when it names none. */
function pageOf(page: string): { host: string; mount: string } | null {
  const parts = URL.canParse(page) ? splitMountKey(page) : null
  const host = normalizeHost(parts?.domain)
  return parts && host ? { host, mount: normalizeMountPath(parts.mount) } : null
}

/**
 * Records the home view a host says its page shows (`home`, beside `page`) for the rest of this
 * request. A value that is not a route is ignored, as an unknown `page` is: the host cannot fix
 * either mid-render, and the stored home view still answers.
 */
export function applyHomeParam(
  req: PayloadRequest,
  params: { page?: string; home?: string },
): void {
  if (req.user?.collection !== 'clients' || typeof req.user.id !== 'number') return
  if (!isHomeRoute(params.home)) return
  setHomeOverride(req, {
    clientId: req.user.id,
    page: params.page ? pageOf(params.page) : null,
    home: params.home,
  })
}

/**
 * The route the requesting page shows bare — its home view (sydevs/SahajAtlasWeb#667) — or
 * `undefined` when it shows the world list.
 *
 * `page` is the page's own bare address, as the widget's host sends it. A `home` the host sent
 * with it wins ({@link applyHomeParam}), then what the page's marker attested, then what its
 * script last reported; a page that names no home view, or an
 * address that matches none of the service's pages, shows the region the service claims, as the
 * widget does. Not gated on ownership: this is what the page shows, not who may publish it.
 */
export async function callerHomeRoute(
  req: PayloadRequest,
  page?: string,
): Promise<string | undefined> {
  const sent = getHomeOverride(req, req.user?.collection === 'clients' ? req.user.id : undefined)
  if (sent) return sent.home

  const caller = await getCaller(req)
  if (!caller) return undefined

  const { pathById } = await getRegionTree(req)
  const regionId = relationId(caller.region)
  const fallback = regionId == null ? undefined : pathById.get(regionId)
  const declared = (home: string | null | undefined) => (isHomeRoute(home) ? home : fallback)

  const verified = caller.canonical?.verification?.verified
  const at = page ? pageOf(page) : null
  if (!at || isPrimaryPage(caller.site, at.host, at.mount)) {
    if (verified && isPrimaryPage(caller.site, verified.domain, verified.mount ?? '/')) {
      return declared(verified.home)
    }
    return caller.site?.page
      ? declared(reportedHome(caller.embedMetadata, caller.site, caller.site.page))
      : fallback
  }

  if (!siteHosts(caller.site?.domain).includes(at.host)) return fallback
  for (const [key, stored] of Object.entries(caller.canonical?.pages ?? {})) {
    const parts = splitMountKey(key)
    if (
      stored.verifiedAt &&
      parts &&
      normalizeHost(parts.domain) === at.host &&
      normalizeMountPath(parts.mount) === at.mount
    ) {
      return declared(stored.home)
    }
  }
  return declared(reportedHome(caller.embedMetadata, { domain: caller.site?.domain }, at.mount))
}
