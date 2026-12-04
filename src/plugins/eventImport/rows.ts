/**
 * Turns each CSV row into a draft class, as the uploader.
 *
 * Every row is checked and geocoded first (`locate.ts`), so the geocoder
 * being down fails the import before anything is written. Then, row by row in
 * file order: the city region under the target, created where the town has
 * none (`cities.ts`), the manager, the schedule, Payload's own field
 * validation, the duplicate check, and the class. A row that fails any step is
 * recorded on the run as skipped.
 *
 * ⚠ **One transaction per row.** The city and manager account a row opens
 * commit with its class or not at all, so a row any later step refuses leaves
 * no empty city or unused account behind. Rows commit in order, so each sees
 * the ones before it: a later row is filed under a city an earlier one
 * created, and the duplicate check catches a twin within the file as well as
 * one already listed.
 *
 * ⚠ **Only a miss or a refusal is about a row.** Anything else rolls the row
 * back and fails the whole import, keeping what was already created so it can
 * still be published or cleaned up.
 */

import type { CreatedCity } from './cities'
import type { UploadedRow } from './csv/upload'
import type { Geocode } from './locate'
import type { ManagerRequest } from './managers'
import type { ImportRow, ImportRun, Skip } from './run'
import type { PayloadRequest } from 'payload'

import { Temporal } from '@js-temporal/polyfill'
import pMap from 'p-map'
import {
  APIError,
  commitTransaction,
  initTransaction,
  killTransaction,
  ValidationError,
} from 'payload'

import { findDuplicateClass } from '@/collections/Events/hooks/refuseDuplicateClass'
import type { GeocodedLocation } from '@/lib/mapbox/geocoder'
import { isManualMapboxId } from '@/lib/mapbox/manualLocation'
import type { Event } from '@/payload-types'

import { createCity } from './cities'
import { GEOCODE_CONCURRENCY } from './constants'
import { checkRowFields } from './csv/fieldChecks'
import { eventCreateData } from './eventData'
import { locateRow, memoiseGeocode } from './locate'
import { ensureManagers, managerKeyOf, managerRoster } from './managers'
import { importWriteContext, skipRow } from './run'
import { timezoneAt } from './timezone'
import { fieldErrors, reasonsOf } from './validate'

type Located = {
  row: ImportRow
  location: GeocodedLocation
  timezone: string
  /** The point is the row's own, not Mapbox's. */
  fromFile: boolean
}

/** A row's class, the region it was filed under, and the city it created there, if any. */
type Created = { eventId: number; regionId: number; city?: CreatedCity }

/** Create a draft class from every row that passes, recording each row's outcome on the run. */
export async function importRows(
  req: PayloadRequest,
  run: ImportRun,
  uploaded: readonly UploadedRow[],
): Promise<void> {
  const geocode = memoiseGeocode(req)
  const rows: ImportRow[] = uploaded.map(({ line, values }) => ({ row: line, values }))
  const located = await pMap(rows, (row) => locate(row, geocode, run.trustCoordinates), {
    concurrency: GEOCODE_CONCURRENCY,
  })
  // The whole file's roster, so a manager is named by the first row that names
  // them, whichever row opens the account.
  const managers = new Map(
    managerRoster(rows.map(({ row, values }) => ({ line: row, values }))).map((request) => [
      request.email,
      request,
    ]),
  )

  for (const [index, entry] of located.entries()) {
    const row = rows[index]!
    if ('reasons' in entry) {
      skipRow(run, row, entry)
      continue
    }
    const outcome = await inTransaction(req, (rowReq) => importRow(rowReq, run, entry, managers))
    if ('reasons' in outcome) {
      skipRow(run, row, outcome)
      continue
    }
    run.created.push({ ...row, eventId: outcome.eventId })
    const { city, regionId } = outcome
    if (city) {
      run.cities.set(entry.location.placeId!, regionId)
      run.createdRegions.push({ ...city, rows: [row.row] })
    } else {
      run.createdRegions.find((created) => created.regionId === regionId)?.rows.push(row.row)
    }
  }
}

/** Run one row's writes in a transaction of its own, committed only when it creates a class. */
async function inTransaction(
  req: PayloadRequest,
  work: (rowReq: PayloadRequest) => Promise<Created | Skip>,
): Promise<Created | Skip> {
  // A copy, so the transaction, the locale the row's writes set and the
  // per-request memos stay the row's.
  const rowReq = { ...req, context: {}, transactionID: undefined } as PayloadRequest
  await initTransaction(rowReq)
  try {
    const outcome = await work(rowReq)
    if ('reasons' in outcome) await killTransaction(rowReq)
    else await commitTransaction(rowReq)
    return outcome
  } catch (error) {
    await killTransaction(rowReq)
    throw error
  }
}

async function importRow(
  req: PayloadRequest,
  run: ImportRun,
  { row, location, timezone, fromFile }: Located,
  managers: ReadonlyMap<string, ManagerRequest>,
): Promise<Created | Skip> {
  const town = location.placeName ?? row.values.city ?? ''

  // A city target takes only rows in that city; any other town is a mistake.
  if (
    run.target.level === 'city' &&
    !isManualMapboxId(run.target.mapboxId) &&
    location.placeId &&
    location.placeId !== run.target.mapboxId
  ) {
    return { reasons: [`"${town}" is not in ${run.target.name}`] }
  }

  let city: CreatedCity | undefined
  let regionId =
    (location.placeId ? run.cities.get(location.placeId) : undefined) ??
    (run.target.level === 'city' ? run.target.id : undefined)
  if (regionId === undefined) {
    const created = await createCity(req, run, location, town)
    if ('reasons' in created) return created
    city = created
    regionId = created.regionId
  }

  const email = managerKeyOf(row.values)
  const request = email ? managers.get(email) : undefined
  const { ids, failures } = await ensureManagers(req, request ? [request] : [])
  const failure = email ? failures.get(email) : undefined
  if (failure) return { reasons: [failure] }

  const built = eventCreateData({
    values: row.values,
    location,
    coordinatesFromFile: fromFile,
    timezone: timezone as never,
    today: Temporal.Now.plainDateISO(timezone),
    regionId,
    managerId: email ? (ids.get(email) ?? null) : null,
    importBatch: run.importId,
    defaultLanguages: run.defaultLanguages,
  })
  if (!built.ok) return { reasons: built.errors }
  const refused = await fieldErrors(req, built.data, importWriteContext())
  if (refused.length) return { reasons: refused }

  const twin = await findDuplicateClass(req, built.data as Partial<Event>)
  if (twin) {
    const earlier = run.created.find(({ eventId }) => eventId === twin.id)
    return earlier
      ? { reasons: [`repeats row ${earlier.row} of this file`], duplicateOf: { row: earlier.row } }
      : {
          reasons: [`repeats the class "${twin.title}" already listed`],
          duplicateOf: { eventId: twin.id, title: twin.title },
        }
  }

  try {
    const doc = await req.payload.create({
      collection: 'events',
      data: built.data as never,
      draft: true,
      depth: 0,
      user: run.uploader,
      overrideAccess: false,
      locale: run.locale as never,
      context: importWriteContext(),
      // ⚠ A fresh context: the city create's access check memoised the
      // uploader's regions before the city existed, and would refuse it here.
      req: { ...req, context: {} },
    })
    return { eventId: doc.id, regionId, city }
  } catch (error) {
    return refusalOf(error)
  }
}

/** Why Payload refused a row, in the volunteer's words where Payload's are not. */
function refusalOf(error: unknown): Skip {
  if (error instanceof ValidationError) return { reasons: reasonsOf(error.data.errors) }
  if (error instanceof APIError && error.status === 403) {
    return {
      reasons: [
        "you are not allowed to add classes in this row's city — ask an admin, or remove the row",
      ],
    }
  }
  return { reasons: [error instanceof Error ? error.message : String(error)] }
}

async function locate(
  row: ImportRow,
  geocode: Geocode,
  trustCoordinates: boolean,
): Promise<Located | Skip> {
  const errors = checkRowFields(row.values)
  if (errors.length) return { reasons: errors }

  const placed = await locateRow(row.values, geocode, { trustCoordinates })
  if (!placed.ok) return { reasons: [placed.error] }

  const zone = timezoneAt(placed.location.latitude, placed.location.longitude)
  if (!zone.ok) return { reasons: [zone.error] }
  return {
    row,
    location: placed.location,
    timezone: zone.timezone,
    fromFile: placed.fromFile === true,
  }
}
