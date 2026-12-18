import type { FieldPaths, ServerComponentProps } from 'payload'

import { loadRegionLinks } from './regionLinks'
import { RegionOwnershipStatus } from './RegionOwnershipStatus'

/**
 * The `Description` of `Clients.region`: what the region does for this website or app, then which
 * website is the official site for its classes. The field declares an empty `afterInput` beside it,
 * which is what makes Payload render it again after a save (`ManagerContacts`).
 */
export default async function RegionOwnership({
  data,
  id,
  path,
  req,
}: Pick<FieldPaths, 'path'> & Pick<ServerComponentProps, 'data' | 'id' | 'req'>) {
  const links = await loadRegionLinks(req, id ?? (data as { id?: number | string } | undefined)?.id)
  return <RegionOwnershipStatus links={links} path={path} />
}
