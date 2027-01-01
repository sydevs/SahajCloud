export type ResultStatus = 'draft' | 'duplicate' | 'error' | 'published' | 'removed'

export interface ResultRow {
  row: number
  status: ResultStatus
  eventId?: number
  title: string
  city: string
  /** The schedule in a few words (`scheduleSummary.ts`). */
  schedule: string
  /** Who looks after the class (`id` when there is a record to open), or null for nobody. */
  manager: null | { id?: number; name: string }
  /** Published with no manager, so the Atlas lists it as unverified. */
  unverified?: boolean
  /** Placed at the street or town, not the building: published one at a time, after a look. */
  approximate?: boolean
  /** When the class was created (a draft) or first published, as ISO. */
  at: null | string
  /** Why a row failed, for `error`. */
  error?: string
  /** What a `duplicate` row repeats: an earlier row, or a class (absent once deleted). */
  duplicateOf?: { row?: number; event?: { id: number; title: string } }
  /** The town a row was skipped for having no city region. */
  missingCity?: { name: string }
}

/** A city region the import created, as it stands now. */
export interface RegionResultRow {
  id: number
  name: string
  /** The region it was filed under. */
  parentName: string
  /** Classes its rows created that still exist. */
  classes: number
  /** Deleted since the import. */
  removed: boolean
  /** The file's rows whose classes were filed under it. */
  rows: number[]
}

/**
 * The group a row with no city at all sits in.
 *
 * ⚠ Every city line's id starts `city-`, because a class line's is
 * `<status>-<file row>` and the two share one namespace: a deleted created city
 * and a deleted class would otherwise collide on `removed-<n>`.
 */
const NO_CITY = 'city-none'

/**
 * A city of the import's tree: the line its rows are filed under.
 *
 * `cityId` is also this line's own id, which is what the table draws as a row's
 * `data-id` — so a city the run created and has since lost carries the prefix
 * the stylesheet greys out.
 */
export type ImportCityLine = {
  /** Set where the import created this city. */
  city?: RegionResultRow
  cityId: string
  kind: 'city'
  name: string
}

/** One row of the file, under the city line it is filed in. */
type ImportClassLine = {
  cityId: string
  kind: 'class'
  row: ResultRow
}

type ImportTreeLine = ImportCityLine | ImportClassLine

/**
 * Every row of the file under the city it was filed in, in file order.
 *
 * A created city is found from the rows it took, never from its own name: an
 * editor may have renamed it since the run, and the file still says what it
 * said.
 */
export function importTreeLines(
  rows: readonly ResultRow[],
  regions: readonly RegionResultRow[],
): ImportTreeLine[] {
  const createdByRow = new Map<number, RegionResultRow>()
  for (const region of regions) for (const row of region.rows) createdByRow.set(row, region)
  // ⚠ A created city holds only the rows that made a class, and the city is
  // created before the checks that refuse one — so a refused row in a town the
  // run had already made a city for would open a second group. The file's own
  // spelling, taken from the rows that matched, reaches it.
  const createdByTown = new Map<string, RegionResultRow>()
  for (const row of rows) {
    const city = createdByRow.get(row.row)
    if (city && row.city) createdByTown.set(row.city, city)
  }

  const lines: ImportTreeLine[] = []
  const grouped = new Set<string>()
  for (const row of rows) {
    const city = createdByRow.get(row.row) ?? (row.city ? createdByTown.get(row.city) : undefined)
    const cityId = city
      ? `city-${city.removed ? 'removed' : 'region'}-${city.id}`
      : row.city
        ? `city-named-${row.city}`
        : NO_CITY
    if (!grouped.has(cityId)) {
      grouped.add(cityId)
      lines.push({ city, cityId, kind: 'city', name: city?.name ?? row.city })
    }
    lines.push({ cityId, kind: 'class', row })
  }
  return lines
}
