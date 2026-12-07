import type { PillProps } from '@payloadcms/ui/elements/Pill'

import type { PagePlacement, PageService } from '@/lib/pageServices'

/** One row of the availability table: a service, and where the page stands in it. */
export interface AvailabilityRow {
  service: PageService
  /** The service's name, which is the row's own title. */
  label: string
  status: string
  pillStyle: NonNullable<PillProps['pillStyle']>
  /** The tag that includes the page, where a tag does. */
  note?: string
}

/** Where a page stands in each service: what places it, or nothing. */
export type PagePlacements = Readonly<Record<PageService, PagePlacement | null>>

/**
 * Each service's own name.
 *
 * ⚠ **`satisfies` is what keeps this complete**, so the key order below is the
 * table's row order and no second list of services can disagree with it.
 */
const SERVICE_LABELS = {
  web: 'Website',
  app: 'App',
} as const satisfies Record<PageService, string>

/** The field's description: a `ui` field's config takes none, so it lives here. */
export const AVAILABILITY_DESCRIPTION =
  'Where people can see this page. The website and the app each choose their pages in their own settings, by name or by tag.'

/** Every service that places pages, in the order the table lists them. */
export const PAGE_SERVICES = Object.keys(SERVICE_LABELS) as PageService[]

/**
 * Where a page is available, one row per service.
 *
 * A service that does not include the page is not waiting on publish, and an
 * included page nobody published is served nowhere — so each row resolves to
 * one status in that order. A page named in a configuration needs no note (the
 * field's description says so); a tag does, since it is the one edit to find.
 */
export function pageAvailability(
  published: boolean,
  placements: PagePlacements,
): AvailabilityRow[] {
  // Amber only where nothing includes the page: a page one service carries and
  // the other does not is an ordinary page, not a state to colour as a problem.
  const nowhere = PAGE_SERVICES.every((service) => !placements[service])

  return PAGE_SERVICES.map((service): AvailabilityRow => {
    const label = SERVICE_LABELS[service]
    const placement = placements[service]
    if (!placement) {
      return {
        service,
        label,
        status: 'Not included',
        pillStyle: nowhere ? 'warning' : 'light-gray',
      }
    }
    const note = placement.by === 'tag' ? `Tagged “${placement.tag}”` : undefined
    const row = published
      ? { service, label, status: 'Published', pillStyle: 'success' as const }
      : { service, label, status: 'Not published', pillStyle: 'warning' as const }
    return note ? { ...row, note } : row
  })
}
