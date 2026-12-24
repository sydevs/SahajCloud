import type { CanonicalOwner } from './regionOwners'
import type { PayloadRequest } from 'payload'

import { z } from 'zod'

import { isHomeRoute, MAX_HOME_ROUTE_LENGTH } from '@/lib/clients/canonical'
import { MAX_MOUNT_KEY_LENGTH } from '@/lib/clients/embedMetadata'
import { isPrimaryPage, pageOf } from '@/lib/clients/site'

/**
 * What a host says about the page asking (sydevs/SahajAtlasWeb#667): `page`, its own bare
 * address, and `home`, the route its script shows bare. `/api/atlas/seo` and `/api/atlas/sitemap`
 * read both and hand the result, as an argument, to every resolver composing a URL on the
 * caller's pages.
 *
 * The page's own script is the authority on its home view, and the stored one lags it until the
 * next check, so a host that knows it says so (sydevs/SahajAtlasWordpress#117). It moves only the
 * caller's own pages, so no other service's URLs change. Both answers are edge-cached per URL and
 * per key.
 */
export interface RequestingPage {
  clientId: number
  /** The page asking, host normalized; `null` for the setup page. */
  page: { host: string; mount: string } | null
  /** The route the page shows bare: `null` when it names none, `undefined` when the host did not say. */
  home: string | null | undefined
  /** The language the page asked in, when it named one. `/seo`'s own `locale`: `/sitemap` has none. */
  locale?: string
}

/**
 * The two query parameters. Neither is refused for naming nothing we know: the host cannot fix
 * either mid-render, and the stored answer still stands.
 */
export const requestingPageQuery = {
  page: z
    .string()
    .max(MAX_MOUNT_KEY_LENGTH)
    .optional()
    .describe(
      "The requesting page's own address with no atlas route: origin plus the `base` in path " +
        'routing, origin plus path (and a WordPress `?p=`) in query routing. An address the ' +
        'website has no record of is read as none.',
    ),
  home: z
    .string()
    .max(MAX_HOME_ROUTE_LENGTH)
    .optional()
    .describe(
      'The route that page shows bare, as its script names it (`home`), e.g. `/gb/london`, ' +
        'answered as the page itself ahead of what we last verified. Send it empty when the ' +
        'page names none, so the region your website claims answers at once. Omit it to use ' +
        'what we last verified. A value that is not a route is ignored.',
    ),
}

/** The requesting page, or `undefined` for a caller that is not a service (a manager, the local auto-login). */
export function requestingPageFrom(
  req: PayloadRequest,
  query: { page?: string; home?: string; locale?: string },
): RequestingPage | undefined {
  if (req.user?.collection !== 'clients' || typeof req.user.id !== 'number') return undefined
  return {
    clientId: req.user.id,
    page: query.page ? pageOf(query.page) : null,
    // A value that is not a route is read as unsaid, so the stored home view answers.
    home: query.home === '' ? null : isHomeRoute(query.home) ? query.home : undefined,
    // The raw value, never the handler's `?? DEFAULT_LOCALE`: a host omits `locale` where it has
    // no language to name, or where we refused the one it had (sydevs/SahajAtlasWordpress's
    // `sahaj_atlas_seo_fetch` retries down to none), and neither says the page runs in English.
    ...(query.locale && { locale: query.locale }),
  }
}

/**
 * `owner` as the page asking describes itself, when it is one of `owner`'s pages: with the home
 * view the host named, and counting for the language it asked in where `owner` has no page in it.
 *
 * ⚠ A page's language is the one a check last saw the map run in, so it lags a host that changed
 * its `locale` list (sydevs/SahajAtlasWeb#739) until the next check. Until then the page still
 * answers for the language it asks in, rather than handing those URLs to We Meditate — and for
 * that language alone, since a page speaks one at a time.
 */
export function withRequestingPage<T extends CanonicalOwner | undefined>(
  owner: T,
  requesting: RequestingPage | undefined,
): T {
  if (!owner || requesting?.clientId !== owner.clientId) return owner
  const { page, home, locale: asked } = requesting
  // Only a page that names itself: with none, the setup page would answer every language asked.
  const adopts = !!page && !!asked && asked !== owner.language && !owner.pages.has(asked)
  if (home === undefined && !adopts) return owner
  // No `page` is the setup page, which the owner's own language is published on.
  const found = [...owner.pages].find(([, address]) =>
    page
      ? isPrimaryPage({ domain: address.domain, page: address.mount }, page.host, page.mount)
      : address.setup,
  )
  if (!found) return owner
  const [locale, address] = found
  const own = home === undefined ? address : { ...address, home }
  const pages = new Map(owner.pages)
  // Moved, not added: one page under two languages gives `alternates` two hreflang rows at one
  // URL, which a search engine reads as a conflict, and the stored language is the stale one.
  if (adopts) pages.delete(locale)
  pages.set(adopts ? asked : locale, own)
  return {
    ...owner,
    pages,
    // Else `ownerPageTarget`'s setup-page rung re-answers the language just moved away.
    language: adopts && locale === owner.language ? asked : owner.language,
  }
}
