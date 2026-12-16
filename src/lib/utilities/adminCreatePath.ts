import type { CollectionSlug } from 'payload'

import { formatAdminURL } from 'payload/shared'

/**
 * A collection's admin create page, with `params` in the query. Payload seeds
 * no field from a query, so the collection has to read them itself, as Regions
 * does in `RegionCreatePrefill`.
 *
 * ⚠ Not beside `adminDocPath`: `adminUrl.ts` reaches `serverEnv` through
 * `getServerUrl`, and every caller of this one is a client component
 * (`tests/unit/client-bundle-safety.spec.ts`).
 */
export function adminCreatePath(
  collection: CollectionSlug,
  params: Record<string, number | string> = {},
): string {
  const query = new URLSearchParams(
    Object.entries(params).map(([key, value]) => [key, String(value)]),
  ).toString()
  return formatAdminURL({
    adminRoute: '/admin',
    path: `/collections/${collection}/create${query ? `?${query}` : ''}`,
    relative: true,
  })
}
