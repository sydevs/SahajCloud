import type { CollectionSlug } from 'payload'

import { formatAdminURL } from 'payload/shared'

import { getServerUrl } from '@/lib/utilities/serverUrl'

/**
 * Absolute URL of an admin-panel path.
 *
 * `formatAdminURL` is Payload's own joiner, so a `NEXT_BASE_PATH` deploy keeps
 * working and the segment rules stay Payload's to change. `adminRoute` mirrors
 * the default this config never overrides — `routes.admin` is unset in
 * `payload.config.ts`, and Payload's own default is `/admin`, pinned by
 * `tests/int/admin-route-config.int.spec.ts` (#851).
 *
 * Only a URL that leaves the app — an email, a redirect target — needs this.
 * An in-panel `href` stays relative: Next prepends `basePath` itself, which is
 * why Payload defaults `includeBasePath` to false once `adminRoute` is given.
 */
export function adminUrl(path: `/${string}`): string {
  return formatAdminURL({
    adminRoute: '/admin',
    path,
    serverURL: getServerUrl(),
  })
}

/** The same page as a path, for a signed link or an in-panel href that carries no host. */
export function adminPath(path: `/${string}`): string {
  return new URL(adminUrl(path)).pathname
}

/** Absolute URL of a document's admin edit page, or of one of its own views (`install`). */
export function adminDocUrl(
  collection: CollectionSlug,
  id: number | string,
  view?: string,
): string {
  return adminUrl(`/collections/${collection}/${id}${view ? `/${view}` : ''}`)
}

/** The same document page as a path, for a signed link that must not carry a host. */
export function adminDocPath(
  collection: CollectionSlug,
  id: number | string,
  view?: string,
): string {
  return adminPath(`/collections/${collection}/${id}${view ? `/${view}` : ''}`)
}
