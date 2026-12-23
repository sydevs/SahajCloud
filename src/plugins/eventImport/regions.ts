/**
 * The region reads and creates an import makes: the target, the country and
 * states above a row, and the cities beneath it a row may be filed under.
 *
 * A row whose town has no city region under the target gets one, created by
 * the run (`cities.ts`).
 *
 * Every read elevates past access: the uploader's right to the target was
 * settled by `targetRegion.ts` at the create, and the job runs with no user.
 */

import type { PayloadRequest, Where } from 'payload'

import { slugify } from '@/fields/slugify'
import { RESERVED_SEGMENTS } from '@/lib/atlas/reservedSegments'
import type { Region } from '@/payload-types'

export interface ImportTarget {
  id: number
  level: Region['level']
  name: string
  /** The Mapbox feature the region stands for, or a `manual-` id. */
  mapboxId: string
}

export async function loadTarget(req: PayloadRequest, id: number): Promise<ImportTarget | null> {
  const region = (await req.payload.findByID({
    collection: 'regions',
    id,
    depth: 0,
    overrideAccess: true,
    disableErrors: true,
    select: { level: true, name: true, slug: true, mapboxId: true },
    req,
  })) as Region | null
  if (!region) return null
  return {
    id: region.id,
    level: region.level,
    name: region.name?.trim() || region.slug,
    mapboxId: region.mapboxId,
  }
}

/** The regions matching `where`, read past access as every read here is. */
export function regionsWhere(req: PayloadRequest, where: Where): Promise<Region[]> {
  return req.payload
    .find({
      collection: 'regions',
      where,
      depth: 0,
      pagination: false,
      overrideAccess: true,
      select: { mapboxId: true, name: true, slug: true },
      req,
    })
    .then(({ docs }) => docs as Region[])
}

/** City regions at or beneath the target, keyed by the Mapbox place id each stands for. */
export async function cityIndex(
  req: PayloadRequest,
  targetId: number,
): Promise<Map<string, number>> {
  const cities = await regionsWhere(req, {
    and: [
      { level: { equals: 'city' } },
      { or: [{ id: { equals: targetId } }, { 'breadcrumbs.doc': { equals: targetId } }] },
    ],
  })
  return new Map(cities.map((region) => [region.mapboxId, region.id]))
}

/** A state region, with what an import decides by: where to file, and whose it is. */
export interface StateRegion {
  id: number
  name: string
  isoCode: null | string
  mapboxId: string
  /** Whether anyone looks after the state, so an import can leave it to them. */
  managed: boolean
}

/** The state regions matching `where`. A wider read than {@link regionsWhere}. */
function statesWhere(req: PayloadRequest, where: Where): Promise<StateRegion[]> {
  return req.payload
    .find({
      collection: 'regions',
      where,
      depth: 0,
      pagination: false,
      overrideAccess: true,
      select: { name: true, slug: true, isoCode: true, mapboxId: true, managers: true },
      req,
    })
    .then(({ docs }) =>
      (docs as Region[]).map((region) => ({
        id: region.id,
        name: region.name?.trim() || region.slug,
        isoCode: region.isoCode ?? null,
        mapboxId: region.mapboxId,
        managed: (region.managers?.length ?? 0) > 0,
      })),
    )
}

/**
 * The state regions under a country target, by the Mapbox id each holds, so a
 * created city is filed under its state where the Atlas has one. Empty for any
 * other target: a region target is the state, and a city target creates nothing.
 */
export async function stateIndex(
  req: PayloadRequest,
  target: ImportTarget,
): Promise<Map<string, StateRegion>> {
  if (target.level !== 'country') return new Map()
  const states = await statesWhere(req, {
    and: [{ level: { equals: 'region' } }, { 'breadcrumbs.doc': { equals: target.id } }],
  })
  return new Map(states.map((state) => [state.mapboxId, state]))
}

/** The states a country holds directly, which is every state an import may file under. */
export function stateRegions(req: PayloadRequest, countryId: number): Promise<StateRegion[]> {
  return statesWhere(req, {
    and: [{ level: { equals: 'region' } }, { parent: { equals: countryId } }],
  })
}

/**
 * The country region with this ISO code. ⚠ Throws rather than answering null:
 * the tree every imported row is filed under is missing.
 */
export async function countryRegion(
  req: PayloadRequest,
  isoCode: string,
): Promise<{ id: number; name: string }> {
  const [country] = await regionsWhere(req, {
    and: [{ level: { equals: 'country' } }, { isoCode: { equals: isoCode } }],
  })
  if (!country) {
    throw new Error(`No country region with ISO code ${isoCode}, so no class can be filed`)
  }
  return { id: country.id, name: country.name?.trim() || country.slug }
}

/** The city region holding a Mapbox place, remembered in `cities` so a run reads it once. */
export async function cityFor(
  req: PayloadRequest,
  cities: Map<string, number>,
  placeId: string,
): Promise<null | number> {
  const known = cities.get(placeId)
  if (known !== undefined) return known
  const [held] = await regionsWhere(req, { mapboxId: { equals: placeId } })
  if (held) cities.set(placeId, held.id)
  return held?.id ?? null
}

/**
 * The region an import creates under `parent`, slugged by {@link freeSlug}.
 *
 * ⚠ **`actor` decides whose rights the create answers to.** An upload creates as
 * the uploader, so the region subtree they may write decides, as it does for
 * their classes; a job has no user and elevates past access.
 */
export async function createRegion(
  req: PayloadRequest,
  args: {
    level: Region['level']
    parent: { id: number; name: string }
    mapboxId: string
    name: string
    isoCode?: null | string
    actor?: { user: NonNullable<PayloadRequest['user']>; locale?: string }
  },
): Promise<number> {
  const { actor } = args
  const region = await req.payload.create({
    collection: 'regions',
    data: {
      level: args.level,
      parent: args.parent.id,
      mapboxId: args.mapboxId,
      name: args.name,
      slug: await freeSlug(req, args.name, args.parent.name),
      ...(args.isoCode ? { isoCode: args.isoCode } : {}),
    },
    depth: 0,
    select: { name: true },
    ...(actor
      ? { user: actor.user, overrideAccess: false, locale: actor.locale as never }
      : { overrideAccess: true, locale: 'en' as never }),
    req,
  })
  return region.id
}

/**
 * A new region's own slug, or one qualified by its parent where another region
 * has it — `georgia-united-states` is how the Atlas migration told namesakes
 * apart — or where it is a route word, which a region may not take.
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
