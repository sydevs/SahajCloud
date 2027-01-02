import type { TreeTableRow } from '../TreeTable'

export type ResultStatus = 'draft' | 'duplicate' | 'error' | 'published' | 'removed'

export interface ResultRow {
  row: number
  status: ResultStatus
  eventId?: number
  title: string
  /** The town as the file spells it. */
  city: string
  /** The city region the row belongs to, where the run found one. */
  regionId?: number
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

/** A city region rows belong to, as it stands now. */
export interface RegionResultRow {
  id: number
  /** Absent for a deleted city the import did not create. */
  name?: string
  /** Deleted since the import. */
  removed: boolean
  /** Set where the import created this city. */
  created?: {
    /** The region it was filed under. */
    parentName: string
    /** Classes its rows created that still exist. */
    classes: number
  }
}

/** The line a city's rows sit under. */
type ImportCityLine = TreeTableRow & {
  /** Absent where no row of the group found a city region. */
  region?: RegionResultRow
}

/** One row of the file, under its city's line. */
type ImportClassLine = TreeTableRow & { row: ResultRow }

/**
 * Every row of the file under its city, both in file order.
 *
 * ⚠ Every city line's id starts `city-`. A class line's is `<status>-<row>`,
 * which the stylesheet colours by, so a deleted city would otherwise share
 * `removed-<n>` with a deleted class.
 */
export function importTreeLines(
  rows: readonly ResultRow[],
  regions: readonly RegionResultRow[],
): (ImportCityLine | ImportClassLine)[] {
  const regionById = new Map(regions.map((region) => [region.id, region]))
  // A row refused before its address was looked up knows only the town as typed,
  // so it joins the rows that spell it the same way.
  const regionIdByTown = new Map(
    rows.flatMap(({ city, regionId }) =>
      city && regionId !== undefined ? [[city, regionId] as const] : [],
    ),
  )

  const lines: (ImportCityLine | ImportClassLine)[] = []
  const grouped = new Set<string>()
  for (const row of rows) {
    const regionId = row.regionId ?? regionIdByTown.get(row.city)
    const region = regionId === undefined ? undefined : regionById.get(regionId)
    const cityId = region
      ? `city-${region.removed ? 'removed' : 'region'}-${region.id}`
      : row.city
        ? `city-named-${row.city}`
        : 'city-none'
    if (!grouped.has(cityId)) {
      grouped.add(cityId)
      const title = region?.name || row.city || 'No city'
      lines.push({ id: cityId, parentId: null, region, title })
    }
    lines.push({
      id: `${row.status}-${row.row}`,
      parentId: cityId,
      row,
      title: row.title || 'Untitled',
    })
  }
  return lines
}
