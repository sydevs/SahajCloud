import type { JoinFieldServerComponent } from 'payload'

import { descendantRegionIds, getRegionTree } from '@/lib/atlas/regionTree'

import { CityEvents } from './CityEvents'
import { RegionEventsTable } from './RegionEventsTable'
import { readAsRequestUser } from '../helpers/readAsRequestUser'

/**
 * The Regions "Events" tab's table: every class in this region's **subtree**. `events.region`
 * admits a city or a venue only, so the native `on: 'region'` table is empty on a country or a
 * region — the absence #1145 answered by hiding the tab. ⚠ That stored join still answers
 * `on: 'region'` for every API reader; the widening is this table's alone.
 */
const RegionEvents: JoinFieldServerComponent = async ({ clientField, id, path, req }) => {
  const regionId = Number(id)
  if (!Number.isInteger(regionId)) return null

  // ⚠ The gate, not a convenience read: a `form-state` request names its own
  // id and carries its own `data` past nothing but `canAccessAdmin` (#1126,
  // `docs/rules/admin-ui.md`). `level` decides the Add New button below, so it
  // comes from the stored row rather than the form.
  const stored = await readAsRequestUser(req, 'regions', regionId, { level: true })
  if (!stored) return null

  // Payload leaves `type` optional on a server component's `clientField`, and
  // both tables read it as required.
  const field = { ...clientField, type: 'join' as const }

  if (stored.level === 'city') return <CityEvents cityId={regionId} field={field} path={path} />

  // Events carry no `breadcrumbs`, so the subtree cannot be reached the way the
  // child-level tabs reach theirs. It is resolved here as `region: { in: … }`,
  // the predicate the home's "Total events" tile already counts by.
  const { chainById } = await getRegionTree(req)

  return (
    <RegionEventsTable
      // A class attaches to a city or a venue only, so nowhere else can the
      // create form start on this region.
      allowCreate={stored.level === 'venue'}
      field={field}
      path={path}
      regionId={regionId}
      regionIds={descendantRegionIds(chainById, regionId)}
    />
  )
}

export default RegionEvents
