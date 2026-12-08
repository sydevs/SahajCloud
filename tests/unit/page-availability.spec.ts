/**
 * What the Pages sidebar table says about where a page is available
 * (`src/components/admin/PageAvailability`). Which configuration places a page
 * is `page-services.spec.ts`; this is only the reading that follows.
 */
import { describe, expect, it } from 'vitest'

import {
  pageAvailability,
  type PagePlacements,
} from '@/components/admin/PageAvailability/availability'

/** Nothing placed, so each case names only the services it places. */
const placed = (placements: Partial<PagePlacements>): PagePlacements => ({
  app: null,
  web: null,
  ...placements,
})

const named = (...fields: string[]) => ({ by: 'name', fields }) as const
const tagged = (tag: string) => ({ by: 'tag', tag }) as const

describe('the availability table', () => {
  it('marks a published page published, saying what includes it and linking where it is served', () => {
    const rows = pageAvailability(
      true,
      placed({ web: tagged('wisdom'), app: named('Explore Page', 'Lessons Page', 'Music Page') }),
      'https://web.test/en/x',
    )
    expect(rows).toEqual([
      {
        service: 'web',
        label: 'Website',
        status: 'Published',
        pillStyle: 'success',
        note: 'Tagged “wisdom”',
        href: 'https://web.test/en/x',
      },
      {
        service: 'app',
        label: 'App',
        status: 'Published',
        pillStyle: 'success',
        note: 'Listed in “Explore Page” and 2 more',
      },
    ])
  })

  it('leaves a service that does not include the page grey when the other does', () => {
    const rows = pageAvailability(true, placed({ web: named('Home Page') }))
    expect(rows[1]).toEqual({
      service: 'app',
      label: 'App',
      status: 'Not included',
      pillStyle: 'light-gray',
    })
  })

  it('colours both rows amber when no configuration includes the page', () => {
    const rows = pageAvailability(true, placed({}))
    expect(rows.map((row) => [row.status, row.pillStyle])).toEqual([
      ['Not included', 'warning'],
      ['Not included', 'warning'],
    ])
  })

  it('reports publish as the blocker on an included row, and inclusion on the other', () => {
    const rows = pageAvailability(false, placed({ app: tagged('technique') }))
    expect(rows[0]).toEqual({
      service: 'web',
      label: 'Website',
      status: 'Not included',
      pillStyle: 'light-gray',
    })
    expect(rows[1]).toEqual({
      service: 'app',
      label: 'App',
      status: 'Not published',
      pillStyle: 'warning',
      note: 'Tagged “technique”',
    })
  })

  it('names the field that includes a draft, and links nothing', () => {
    const rows = pageAvailability(
      false,
      placed({ web: tagged('wisdom'), app: named('Live Meditations Reminder Page') }),
      'https://web.test/en/x',
    )
    expect(rows).toEqual([
      {
        service: 'web',
        label: 'Website',
        status: 'Not published',
        pillStyle: 'warning',
        note: 'Tagged “wisdom”',
      },
      {
        service: 'app',
        label: 'App',
        status: 'Not published',
        pillStyle: 'warning',
        note: 'Listed in “Live Meditations Reminder Page”',
      },
    ])
  })

  it('reports inclusion first when a draft is included nowhere', () => {
    const rows = pageAvailability(false, placed({}))
    expect(rows.every((row) => row.status === 'Not included')).toBe(true)
  })
})
