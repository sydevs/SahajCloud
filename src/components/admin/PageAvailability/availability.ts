import type { Tone } from '@/components/admin/helpers/tones'
import type { PagePlacement, PageService } from '@/lib/pageServices'

/** One row of the availability table: a service, where it stands, and why. */
export interface AvailabilityRow {
  service: PageService
  /** The service's name, which is the row's own title. */
  label: string
  /** Where the service stands, in one word the colour matches. */
  status: string
  tone: Tone
  /** What places the page there, where something does. */
  note?: string
}

/** The table, and the one line that says how to widen it. */
export interface PageAvailabilityReport {
  rows: AvailabilityRow[]
  hint?: string
}

/** Where a page stands in each service: what places it, or nothing. */
export type PagePlacements = Readonly<Record<PageService, PagePlacement | null>>

/**
 * Each service's own name, and the admin path an editor places a page from.
 *
 * ⚠ **`satisfies` is what keeps this complete**, so the key order below is the
 * table's row order and no second list of services can disagree with it.
 */
const SERVICES = {
  web: { label: 'Website', configuration: 'We Meditate Web › Configuration' },
  app: { label: 'App', configuration: 'We Meditate App › Configuration' },
} as const satisfies Record<PageService, { label: string; configuration: string }>

/** Every service that places pages, in the order the table lists them. */
export const PAGE_SERVICES = Object.keys(SERVICES) as PageService[]

const because = (placement: PagePlacement): string =>
  placement.by === 'tag' ? `Tagged “${placement.tag}”` : 'Named in its configuration'

/**
 * Where a page is available, one row per service.
 *
 * A service that does not place the page is not waiting on publish, and a
 * placed page nobody published is served nowhere — so each row resolves to one
 * status in that order. A placed row also names what placed it, so taking the
 * page off that service is a single edit to find.
 */
export function pageAvailability(
  published: boolean,
  placements: PagePlacements,
): PageAvailabilityReport {
  const unplaced = PAGE_SERVICES.filter((service) => !placements[service])
  // Amber only where nothing places the page: a page one service carries and
  // the other does not is an ordinary page, not a state to colour as a problem.
  const tone: Tone = unplaced.length === PAGE_SERVICES.length ? 'warning' : 'neutral'

  const rows = PAGE_SERVICES.map((service): AvailabilityRow => {
    const { label } = SERVICES[service]
    const placement = placements[service]
    if (!placement) return { service, label, status: 'Not placed', tone }
    const note = because(placement)
    if (!published) return { service, label, status: 'Not published', tone: 'warning', note }
    return { service, label, status: 'Available', tone: 'success', note }
  })

  const hint = unplaced.length
    ? `Name it in ${unplaced
        .map((service) => SERVICES[service].configuration)
        .join(' or ')}, or give it one of the Page tags listed there.`
    : undefined

  return { rows, hint }
}
