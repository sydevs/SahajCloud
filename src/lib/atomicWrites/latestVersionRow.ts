import type { CollectionSlug, Payload, PayloadRequest, TypeWithVersion } from 'payload'

/** A raw version row: localized values are locale-keyed, as `db` stores them. */
export type VersionRow = TypeWithVersion<Record<string, unknown>>

/**
 * The row Payload's unpublish overwrites in place, selected the way
 * `versions/updateLatestVersion.js` selects it — so a snapshot taken here is that same row.
 *
 * Raw, so localized values come back locale-keyed, which is how a write back through
 * `db.updateVersion` wants them.
 */
export async function latestVersionRow(
  payload: Payload,
  collection: CollectionSlug,
  id: number,
  req?: PayloadRequest,
): Promise<VersionRow | undefined> {
  const { docs } = await payload.db.findVersions<Record<string, unknown>>({
    collection,
    where: { parent: { equals: id } },
    sort: '-updatedAt',
    limit: 1,
    pagination: false,
    req,
  })
  return docs[0]
}
