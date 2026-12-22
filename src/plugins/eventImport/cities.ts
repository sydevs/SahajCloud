/**
 * The city region an import creates for a town that has none under the target yet, so a
 * region's first upload need not wait on a volunteer creating each town by hand.
 *
 * ⚠ **Created only where the target is known to contain the town.** The town's own Mapbox
 * state (under a region target) or country (under a country target) must be the target's,
 * read off the geocoded answer. Anything less certain — a hand-entered target, an answer
 * with no state, a legacy id that does not compare — is skipped with "create it first": a
 * city filed under the wrong state is worse than one the volunteer adds.
 */

import type { ImportRun, Skip } from './run'
import type { PayloadRequest } from 'payload'

import { APIError } from 'payload'

import { slugify } from '@/fields/slugify'
import { RESERVED_SEGMENTS } from '@/lib/atlas/reservedSegments'
import type { GeocodedLocation } from '@/lib/mapbox/geocoder'
import { isManualMapboxId } from '@/lib/mapbox/manualLocation'
import { describeValidationErrors, validationFieldErrors } from '@/lib/utilities/validationFailure'

import { regionsWhere } from './regions'

/** A region a created city is filed under. */
type Parent = { id: number; name: string }

/** A city region the run created. */
export interface CreatedCity {
  regionId: number
  name: string
  parentName: string
}

/**
 * Create the city region a row's town needs, in the row's own transaction, or
 * say why the row is skipped instead. A `missingCity` lets the page offer to
 * create the town by hand.
 */
export async function createCity(
  req: PayloadRequest,
  run: ImportRun,
  location: GeocodedLocation,
  town: string,
): Promise<CreatedCity | Skip> {
  const { placeId, placeName } = location
  const parent = cityParent(run, location)
  if (!placeId || !placeName || !parent) {
    return {
      reasons: [`no city region for "${town}" under ${run.target.name} — create it first`],
      missingCity: { name: town },
    }
  }
  // `mapboxId` is unique across the tree, so a town already held outside the
  // target cannot be created again under it.
  const [held] = await regionsWhere(req, { mapboxId: { equals: placeId } })
  if (held) {
    return {
      reasons: [
        `the city region "${held.name ?? placeName}" already exists outside ${run.target.name} — import these rows into a region that contains it`,
      ],
    }
  }
  try {
    // ⚠ **Created as the uploader**, so the region subtree they may write decides, as it
    // does for the classes. The name is Mapbox's own, as the admin's location picker fills
    // it in, and the import page lists every region it created.
    const region = await req.payload.create({
      collection: 'regions',
      data: {
        level: 'city',
        parent: parent.id,
        mapboxId: placeId,
        name: placeName,
        slug: await freeSlug(req, placeName, parent.name),
      },
      depth: 0,
      select: { name: true },
      user: run.uploader,
      overrideAccess: false,
      locale: run.locale as never,
      req,
    })
    return { regionId: region.id, name: placeName, parentName: parent.name }
  } catch (error) {
    return {
      reasons: [
        `the city region "${placeName}" could not be created (${refusalOf(error, parent.name)}) — create it first`,
      ],
      missingCity: { name: placeName },
    }
  }
}

/**
 * Where a created city is filed, and null wherever the target cannot be shown
 * to contain the town — which is the whole condition on creating a region.
 */
function cityParent({ states, target }: ImportRun, location: GeocodedLocation): null | Parent {
  if (isManualMapboxId(target.mapboxId)) return null
  if (target.level === 'region') return location.stateId === target.mapboxId ? target : null
  if (target.level !== 'country' || location.countryId !== target.mapboxId) return null
  // Under its own state where the Atlas holds one, else under the country.
  return (location.stateId && states.get(location.stateId)) || target
}

/**
 * The city's own slug, or one qualified by its parent where another region has
 * it — `georgia-united-states` is how the Atlas migration told namesakes apart —
 * or where it is a route word, which a region may not take.
 */
export async function freeSlug(
  req: PayloadRequest,
  name: string,
  parentName: string,
): Promise<string> {
  const base = slugify(name) || 'city'
  const candidates = [base, `${base}-${slugify(parentName) || 'city'}`]
  const taken = new Set(
    (await regionsWhere(req, { slug: { in: candidates } })).map(({ slug }) => slug),
  )
  // shortcut: a town whose slug and qualified slug are both taken has its
  // create refused as "create it first". Ladder it if that ever happens.
  return (
    candidates.find((candidate) => !taken.has(candidate) && !RESERVED_SEGMENTS.has(candidate)) ??
    candidates[1]
  )
}

function refusalOf(error: unknown, parentName: string): string {
  const fields = validationFieldErrors(error)
  if (fields) return describeValidationErrors(fields).join('; ')
  if (error instanceof APIError && error.status === 403) {
    return `you may not add regions under ${parentName}`
  }
  return error instanceof Error ? error.message : String(error)
}
