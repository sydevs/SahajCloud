import type { PillProps } from '@payloadcms/ui/elements/Pill'

import type { PagePlacement, PageService } from '@/lib/pageServices'

/** One row of the availability table: a service, and where the page stands in it. */
export interface AvailabilityRow {
  service: PageService
  /** The service's name, which is the row's own title. */
  label: string
  status: string
  pillStyle: NonNullable<PillProps['pillStyle']>
  /** What includes the page there: the configuration field naming it, or its tag. */
  note?: string
  /** Where a published row is served, for its pill to open. */
  href?: string
}

/** Where a page stands in each service: what places it, or nothing. */
export type PagePlacements = Readonly<Record<PageService, PagePlacement | null>>

/** Each service's public address for the page, where a browser can open one. */
export type PageUrls = Readonly<Partial<Record<PageService, string | null>>>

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

/** What includes the page, so taking it off a service is one edit to find. */
function because(placement: PagePlacement): string {
  if (placement.by === 'tag') return `Tagged “${placement.tag}”`
  const [first, ...rest] = placement.fields
  return rest.length ? `Listed in “${first}” and ${rest.length} more` : `Listed in “${first}”`
}

/**
 * Where a page is available, one row per service.
 *
 * A service that does not include the page is not waiting on publish, and an
 * included page nobody published is served nowhere — so each row resolves to
 * one status in that order.
 */
export function pageAvailability(
  published: boolean,
  placements: PagePlacements,
  urls: PageUrls = {},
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
    const note = because(placement)
    if (!published) return { service, label, status: 'Not published', pillStyle: 'warning', note }
    const href = urls[service]
    return {
      service,
      label,
      status: 'Published',
      pillStyle: 'success',
      note,
      ...(href ? { href } : {}),
    }
  })
}
