import type { CollectionSlug } from 'payload'

/**
 * A collection's create page with `parentId` as its `parent`, and `params`, in
 * the query. Payload seeds no field from a query, so the collection has to read
 * them itself, as Regions does in `RegionCreatePrefill`.
 */
export function childCreateUrl(
  collection: CollectionSlug,
  parentId: number | string,
  params: Record<string, string> = {},
): string {
  const query = new URLSearchParams({ parent: String(parentId), ...params })
  return `/admin/collections/${collection}/create?${query.toString()}`
}
