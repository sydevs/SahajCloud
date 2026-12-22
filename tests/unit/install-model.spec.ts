import type { EmbedMetadata } from '../../src/lib/clients/embedMetadata'
import type { MapPageRecord, SeoCheckResult } from '../../src/lib/clients/verification'
import type { ClientMapPages } from '../../src/payload-types'

import { describe, expect, it } from 'vitest'

import {
  checkOutcome,
  installBanners,
  SITUATIONS,
} from '../../src/components/admin/InstallGuide/model/banners'
import {
  alreadyVerified,
  buildInstallModel as buildModel,
  INSTALL_CONCERNS,
  INSTALL_PROBLEMS,
  installForRecord as readRecord,
  sectionConfirmed,
} from '../../src/components/admin/InstallGuide/model/installModel'
import {
  buildMilestones as buildRows,
  installProgress,
  MILESTONE_STATUS,
} from '../../src/components/admin/InstallGuide/model/milestones'
import { tracksFor } from '../../src/components/admin/InstallGuide/steps/steps'
import { SIZING_HELP, TRACK_META } from '../../src/components/admin/InstallGuide/steps/trackMeta'
import { DEFAULT_EMBED, reportedMountsFor } from '../../src/lib/clients/site'
import { CANONICAL_FAILURE_LIMIT, EMPTY_PAGE_RECORD } from '../../src/lib/clients/verification'

/**
 * What the Install tab shows, for every state the record can be in. Two of those states cannot be
 * set up by hand in a browser, which is the whole reason the model is a pure function: a report
 * arriving for the chosen page while the tab is open, and one check failing on a region while it
 * passes on the root.
 */

/** A website, where a test names no type: all but the app's own block below. */
type Untyped<T extends { type: unknown }> = Omit<T, 'type'> & Partial<Pick<T, 'type'>>
const buildInstallModel = (args: Untyped<Parameters<typeof buildModel>[0]>) =>
  buildModel({ type: 'website', ...args })
const buildMilestones = (args: Untyped<Parameters<typeof buildRows>[0]>) =>
  buildRows({ type: 'website', ...args })
const installForRecord = (args: Untyped<Parameters<typeof readRecord>[0]>) =>
  readRecord({ type: 'website', ...args })

const TRACK = tracksFor({
  apiKey: 'k',
  prefix: 'free-classes',
  atlasUrl: '/free-classes',
  cmsUrl: 'https://cms.example.org',
  pageUrl: 'https://sahajayoga.ca/free-classes',
  widgetUrl: 'https://sahajatlas.com',
  embed: DEFAULT_EMBED,
}).wix

const ONTARIO = { name: 'Ontario', fallback: false, heldBy: null }
const WORLDWIDE = { name: null, fallback: false, heldBy: null }

const mount = (key: string, lastSeen: string): EmbedMetadata => ({
  [key]: {
    mode: 'inline',
    topLevel: true,
    urlWritable: true,
    paramPersisted: true,
    routing: 'path',
    lastSeen,
  },
})

const VERIFIED_EMBED = {
  domain: 'sahajayoga.ca',
  mount: '/free-classes',
  widgetVersion: 3,
  at: '2026-10-01T00:00:00.000Z',
} satisfies NonNullable<MapPageRecord['verified']>

const verified = (overrides: Partial<MapPageRecord> = {}): MapPageRecord => ({
  ...EMPTY_PAGE_RECORD,
  verified: VERIFIED_EMBED,
  ...overrides,
})

/** The service's atlas address, and the one store its record lives in (#1396). */
const SITE = { domain: 'sahajayoga.ca', page: '/free-classes' }
const atPage = (record: MapPageRecord | null | undefined): ClientMapPages | null =>
  record ? { 'https://sahajayoga.ca/free-classes': record } : null

/** `MapPageRecord` is generated, so these rows are the real `{ route, check, status, detail? }`. */
const seo = (results: SeoCheckResult[]): MapPageRecord['seo'] => ({
  at: '2026-10-01T00:00:00.000Z',
  results,
})

describe('reportedMountsFor', () => {
  it('matches on the path, because only the site knows its own origin', () => {
    const mounts = reportedMountsFor(
      mount('https://sahajayoga.ca/free-classes', '2026-10-01T00:00:00.000Z'),
      { page: '/free-classes' },
    )
    expect(mounts.map((entry) => entry.host)).toEqual(['sahajayoga.ca'])
  })

  it('ignores a trailing slash, which is the same page', () => {
    const mounts = reportedMountsFor(
      mount('https://sahajayoga.ca/free-classes/', '2026-10-01T00:00:00.000Z'),
      { page: '/free-classes' },
    )
    expect(mounts).toHaveLength(1)
  })

  it('does not match another page on the same site', () => {
    const mounts = reportedMountsFor(
      mount('https://sahajayoga.ca/about', '2026-10-01T00:00:00.000Z'),
      { page: '/free-classes' },
    )
    expect(mounts).toEqual([])
  })

  it('keeps a WordPress permalink query, which is the page there', () => {
    const mounts = reportedMountsFor(
      mount('https://sahajayoga.ca/?p=42', '2026-10-01T00:00:00.000Z'),
      { page: '/?p=42' },
    )
    expect(mounts).toHaveLength(1)
  })

  it('puts the most recently seen host first, so a staging copy does not win', () => {
    const mounts = reportedMountsFor(
      {
        ...mount('https://staging.sahajayoga.ca/free-classes', '2026-09-01T00:00:00.000Z'),
        ...mount('https://sahajayoga.ca/free-classes', '2026-10-01T00:00:00.000Z'),
      },
      { page: '/free-classes' },
    )
    expect(mounts.map((entry) => entry.host)).toEqual(['sahajayoga.ca', 'staging.sahajayoga.ca'])
  })

  it('answers nothing for a service that has reported nothing', () => {
    expect(reportedMountsFor(null, { page: '/free-classes' })).toEqual([])
    expect(reportedMountsFor({}, { page: '/free-classes' })).toEqual([])
  })
})

describe('alreadyVerified', () => {
  const candidate = (host: string, path: string) =>
    reportedMountsFor(mount(`https://${host}${path}`, '2026-10-01T00:00:00.000Z'), {
      page: path,
    })[0]

  it('is true for the verified page, on its www twin or with a trailing slash', () => {
    for (const [host, path] of [
      ['sahajayoga.ca', '/free-classes'],
      ['www.sahajayoga.ca', '/free-classes'],
      ['sahajayoga.ca', '/free-classes/'],
    ]) {
      expect(alreadyVerified(verified(), candidate(host, path))).toBe(true)
    }
  })

  it('is false for another page, another site, or nothing verified', () => {
    expect(alreadyVerified(verified(), candidate('sahajayoga.ca', '/about'))).toBe(false)
    expect(alreadyVerified(verified(), candidate('other.example', '/free-classes'))).toBe(false)
    expect(alreadyVerified(null, candidate('sahajayoga.ca', '/free-classes'))).toBe(false)
  })
})

describe('buildInstallModel — the situation', () => {
  const build = (args: {
    embedMetadata?: EmbedMetadata | null
    verification?: MapPageRecord | null
    busy?: boolean
  }) =>
    buildInstallModel({
      nominatedPages: null,
      site: SITE,
      track: TRACK,
      embedMetadata: args.embedMetadata ?? null,
      pages: atPage(args.verification ?? null),
      busy: args.busy,
    })

  it('waits while nothing has reported itself', () => {
    expect(build({}).situation).toBe('waiting')
  })

  it('says the atlas has been seen the moment a report arrives', () => {
    const model = build({
      embedMetadata: mount('https://sahajayoga.ca/free-classes', '2026-10-01T00:00:00.000Z'),
    })
    expect(model.situation).toBe('seen')
    expect(model.candidate?.key).toBe('https://sahajayoga.ca/free-classes')
  })

  it('is verified once the CMS has confirmed it and no check failed', () => {
    expect(
      build({
        embedMetadata: mount('https://sahajayoga.ca/free-classes', '2026-10-01T00:00:00.000Z'),
        verification: verified({ seo: seo([{ route: '/', check: 'title', status: 'pass' }]) }),
      }).situation,
    ).toBe('live')
  })

  it('warns when it is live and a search engine cannot read part of it', () => {
    // The state the whole tab exists to make visible.
    const model = build({
      embedMetadata: mount('https://sahajayoga.ca/free-classes', '2026-10-01T00:00:00.000Z'),
      verification: verified({ seo: seo([{ route: '/', check: 'title', status: 'fail' }]) }),
    })
    expect(model.situation).toBe('live-search-problems')
    expect(model.searchProblems).toBe(1)
  })

  it('reports a confirmed failure as failed, not as still waiting', () => {
    expect(
      build({
        embedMetadata: mount('https://sahajayoga.ca/free-classes', '2026-10-01T00:00:00.000Z'),
        verification: {
          ...EMPTY_PAGE_RECORD,
          attempts: [{ at: '2026-10-01T00:00:00.000Z', status: 'failed', reason: 'marker-absent' }],
        },
      }).situation,
    ).toBe('failed')
  })

  it('says it is checking while it is checking', () => {
    expect(build({ busy: true }).situation).toBe('verifying')
  })

  it('reads a history of nothing but inconclusive attempts as still seen', () => {
    // Our quota, a bot challenge, checks not configured: none of the three is
    // evidence about the install, and all three are ordinary mid-setup. The
    // red "we could not open the page ourselves" banner says otherwise.
    expect(
      build({
        embedMetadata: mount('https://sahajayoga.ca/free-classes', '2026-10-01T00:00:00.000Z'),
        verification: {
          ...EMPTY_PAGE_RECORD,
          attempts: [
            { at: '2026-10-02T00:00:00.000Z', status: 'inconclusive', reason: 'quota' },
            { at: '2026-10-01T00:00:00.000Z', status: 'inconclusive', reason: 'bot-challenge' },
          ],
        },
      }).situation,
    ).toBe('seen')
  })

  it('does not call a service past the failure limit live, however good its last snapshot', () => {
    // `nextVerificationState` keeps `verified` on purpose, so the panel can say
    // what broke. Reading it alone told a released site its atlas was live.
    expect(
      build({
        embedMetadata: mount('https://sahajayoga.ca/free-classes', '2026-10-01T00:00:00.000Z'),
        verification: verified({
          failureCount: CANONICAL_FAILURE_LIMIT,
          attempts: [{ at: '2026-10-05T00:00:00.000Z', status: 'failed', reason: 'http' }],
          seo: seo([{ route: '/', check: 'title', status: 'pass' }]),
        }),
      }).situation,
    ).toBe('failed')
  })
})

describe('buildInstallModel — what each step says', () => {
  const build = (verification: MapPageRecord | null, reported = true) =>
    buildInstallModel({
      nominatedPages: null,
      site: SITE,
      track: TRACK,
      embedMetadata: reported
        ? mount('https://sahajayoga.ca/free-classes', '2026-10-01T00:00:00.000Z')
        : null,
      pages: atPage(verification),
    })

  it('leaves the report step unresolved until something reports', () => {
    const model = build(null, false)
    expect(model.stepStatus[TRACK.checks.noReport]?.state).toBe('unknown')
  })

  it('gives an unresolved step no message, so none can join a failure list', () => {
    expect(build(null, false).stepStatus[TRACK.checks.noReport]?.messages).toEqual([])
  })

  it('confirms the report step as soon as something does', () => {
    expect(build(null).stepStatus[TRACK.checks.noReport]?.state).toBe('pass')
  })

  it('marks the router-code step for a wrong title, and names both values', () => {
    const model = build(
      verified({
        seo: seo([
          {
            route: '/',
            check: 'title',
            status: 'fail',
            detail: 'Expected “A”, the page says “B”.',
          },
        ]),
      }),
    )
    const step = model.stepStatus[TRACK.checks.head]
    expect(step?.state).toBe('fail')
    expect(step?.messages[0]).toContain('Expected “A”')
    expect(step?.messages[0]).toContain('your atlas page')
  })

  it('names the region page rather than “your atlas page” for a region failure', () => {
    const model = build(verified({ seo: seo([{ route: '/ca', check: 'body', status: 'fail' }]) }))
    expect(model.stepStatus[TRACK.checks.body]?.messages[0]).toContain('/ca')
  })

  it('lets a failure on one page outrank a pass on another, for the same step', () => {
    // Two pages share one step, and a step broken anywhere is broken. The
    // failure comes FIRST on purpose: last-one-wins passes this case by
    // accident when the fail happens to be last.
    const model = build(
      verified({
        seo: seo([
          { route: '/', check: 'title', status: 'fail' },
          { route: '/ca', check: 'title', status: 'pass' },
        ]),
      }),
    )
    expect(model.stepStatus[TRACK.checks.head]?.state).toBe('fail')
  })

  it('shows a skipped check as nothing at all, never as a problem', () => {
    const model = build(
      verified({
        seo: seo([
          { route: '/', check: 'sitemap', status: 'skipped' },
          { route: '/', check: 'body', status: 'skipped' },
        ]),
      }),
    )
    // The text step has nothing after it to imply it, so the skip alone leaves it blank.
    expect(model.stepStatus[TRACK.checks.body]).toBeUndefined()
    // The router-code step is implied by the detected map after it, never failed by the skip.
    expect(model.stepStatus[TRACK.checks.sitemap]).toEqual({ state: 'done', messages: [] })
    expect(model.searchProblems).toBe(0)
  })

  it('marks a language mismatch on the setting, not on a step', () => {
    // The router asks the CMS in the setting, so redoing a step would change nothing.
    const detail = 'Your site is in Dutch, but “Language of your site” says English.'
    const model = build(
      verified({ seo: seo([{ route: '/', check: 'language', status: 'fail', detail }]) }),
    )
    expect(model.languageProblem).toBe(detail)
    expect(Object.values(model.stepStatus).some((step) => step?.state === 'fail')).toBe(false)
    // Still a search problem, so the banners and the progress row count it.
    expect(model.problems).toContain('search')
  })

  it('leaves the setting unmarked when the language agrees', () => {
    const model = build(verified({ seo: seo([{ route: '/', check: 'language', status: 'pass' }]) }))
    expect(model.languageProblem).toBe('')
  })
})

describe('buildInstallModel — before the volunteer has chosen', () => {
  const embedMetadata = mount('https://sahajayoga.ca/free-classes', '2026-10-01T00:00:00.000Z')

  it('still finds the report with no track, and marks no step', () => {
    const model = buildInstallModel({
      nominatedPages: null,
      site: SITE,
      track: null,
      embedMetadata,
      pages: atPage(verified({ seo: seo([{ route: '/', check: 'title', status: 'fail' }]) })),
    })
    expect(model.candidate?.key).toBe('https://sahajayoga.ca/free-classes')
    expect(model.situation).toBe('live-search-problems')
    expect(model.stepStatus).toEqual({})
  })

  it('matches nothing while the address has a problem', () => {
    // A null address must not fall back to matching the site root.
    expect(reportedMountsFor(embedMetadata, { page: null })).toEqual([])
    expect(
      buildInstallModel({
        nominatedPages: null,
        site: { ...SITE, page: null },
        track: TRACK,
        embedMetadata,
        pages: atPage(null),
      }).candidate,
    ).toBeNull()
  })
})

describe('buildMilestones', () => {
  const embedMetadata = mount('https://sahajayoga.ca/free-classes', '2026-10-01T00:00:00.000Z')
  const milestones = (args: {
    verification?: MapPageRecord | null
    reported?: boolean
    owned?: boolean
    /** A worldwide map: no region. */
    worldwide?: boolean
    trackId?: 'iframe' | 'wix' | 'squarespace' | null
  }) => {
    const verification = args.verification ?? null
    const model = buildInstallModel({
      nominatedPages: null,
      site: SITE,
      track: TRACK,
      embedMetadata: args.reported === false ? null : embedMetadata,
      pages: atPage(verification),
    })
    return buildMilestones({
      model,
      owned: args.owned ?? false,
      track: args.trackId ? { id: args.trackId, ...TRACK_META[args.trackId] } : null,
      region: args.worldwide ? WORLDWIDE : ONTARIO,
    })
  }
  const states = (list: ReturnType<typeof milestones>) =>
    Object.fromEntries(list.map((milestone) => [milestone.id, milestone.state]))

  it('starts with everything still to come', () => {
    expect(states(milestones({ reported: false }))).toEqual({
      seen: 'todo',
      confirmed: 'todo',
      room: 'todo',
      region: 'todo',
      routing: 'todo',
      search: 'todo',
    })
  })

  // The reviewer's ask: the size has to be visible where the volunteer reads how far the install
  // got, not only in a banner above it (#1264).
  it('marks the room row with the size it needs when the widget called it too small', () => {
    const list = milestones({
      verification: verified({
        verified: { ...VERIFIED_EMBED, tooSmall: { width: 220, height: 640 } },
      }),
    })
    expect(list.find((m) => m.id === 'room')).toMatchObject({
      state: 'failed',
      status: 'Needs fixing',
      note: 'Needs at least 280×360 pixels',
    })
  })

  it('finishes the room row for a confirmed install the atlas has room in', () => {
    expect(milestones({ verification: verified() }).find((m) => m.id === 'room')?.state).toBe(
      'done',
    )
  })

  it('lists the rows in the one concern order both the table and the banners read', () => {
    const rows = milestones({}).map((m) => m.id)
    // Only an app has the channel row.
    expect(rows).toEqual(INSTALL_CONCERNS.filter((id) => id !== 'channel'))
  })

  it('names where the atlas was found', () => {
    const [seen] = milestones({})
    expect(seen).toMatchObject({
      state: 'done',
      status: 'Done',
      note: 'sahajayoga.ca/free-classes',
    })
  })

  it('words every status from one vocabulary, so the column reads the same way', () => {
    const vocabulary = new Set(Object.values(MILESTONE_STATUS))
    for (const list of [
      milestones({ reported: false }),
      milestones({ worldwide: true }),
      milestones({ trackId: 'iframe' }),
    ]) {
      for (const milestone of list) {
        expect(vocabulary).toContain(milestone.status)
      }
    }
  })

  it('finishes every row for a clean install', () => {
    const list = milestones({
      owned: true,
      verification: verified({
        routingProbe: { at: '2026-10-01T00:00:00.000Z', verdict: 'path', failedAttempts: 0 },
        seo: seo([{ route: '/', check: 'title', status: 'pass' }]),
      }),
    })
    expect(list.every((milestone) => milestone.state === 'done')).toBe(true)
  })

  it('names the region, and the site its links lead to', () => {
    const byId = (list: ReturnType<typeof milestones>) =>
      Object.fromEntries(list.map((milestone) => [milestone.id, milestone.note]))
    expect(byId(milestones({})).region).toBe(
      'sahajayoga.ca will become the official site for classes in Ontario',
    )
    const done = byId(
      milestones({
        owned: true,
        verification: verified({
          routingProbe: { at: '2026-10-01T00:00:00.000Z', verdict: 'path', failedAttempts: 0 },
          seo: seo([{ route: '/', check: 'title', status: 'pass' }]),
        }),
      }),
    )
    expect(done).toMatchObject({
      region: 'sahajayoga.ca is the official site for classes in Ontario',
      routing: 'Each class has its own link on sahajayoga.ca',
      search: 'Search engines can read your class pages',
    })
  })

  it('counts search problems, and leaves the region row out for a worldwide map', () => {
    const list = milestones({
      worldwide: true,
      verification: verified({
        seo: seo([
          { route: '/', check: 'title', status: 'fail' },
          { route: '/', check: 'body', status: 'fail' },
        ]),
      }),
    })
    const byId = Object.fromEntries(list.map((milestone) => [milestone.id, milestone]))
    expect(byId.search).toMatchObject({ state: 'failed', status: 'Needs fixing' })
    expect(byId.search.note).toMatch(/^2 problems/)
    expect(byId.region).toBeUndefined()
  })

  it('names the regions a worldwide fallback owner is the home for', () => {
    const region = milestones({ worldwide: true, owned: true, verification: verified() }).find(
      (milestone) => milestone.id === 'region',
    )
    expect(region).toMatchObject({
      state: 'done',
      note: 'sahajayoga.ca is the official site for classes in regions without a website of their own',
    })
  })

  it('keeps the region row for the worldwide website the Atlas config names', () => {
    const list = buildMilestones({
      model: buildInstallModel({
        site: SITE,
        track: TRACK,
        embedMetadata,
        nominatedPages: null,
        pages: null,
      }),
      owned: false,
      track: null,
      region: { ...WORLDWIDE, fallback: true },
    })
    expect(list.find((m) => m.id === 'region')).toMatchObject({ state: 'todo' })
  })

  it('says which website holds the region when another one does', () => {
    const list = buildMilestones({
      model: buildInstallModel({
        site: SITE,
        track: TRACK,
        embedMetadata,
        nominatedPages: null,
        pages: null,
      }),
      owned: false,
      track: null,
      region: { ...ONTARIO, heldBy: 'yogaontario.ca' },
    })
    const region = list.find((m) => m.id === 'region')
    expect(region?.state).toBe('elsewhere')
    expect(region?.status).toBe('Another website')
    expect(region?.note).toContain('yogaontario.ca is the official site')
  })

  it('counts ?atlas= links as class addresses', () => {
    const query = milestones({
      verification: verified({
        routingProbe: { at: '2026-10-01T00:00:00.000Z', verdict: 'query', failedAttempts: 1 },
      }),
    })
    expect(query.find((m) => m.id === 'routing')).toMatchObject({
      state: 'done',
      note: 'Each class has its own link on sahajayoga.ca',
    })
  })

  it('gives Squarespace class addresses but no search listings', () => {
    const list = milestones({
      trackId: 'squarespace',
      verification: verified({
        routingProbe: { at: '2026-10-01T00:00:00.000Z', verdict: 'query', failedAttempts: 1 },
      }),
    })
    const byId = Object.fromEntries(list.map((m) => [m.id, m.state]))
    expect(byId.routing).toBe('done')
    expect(byId).not.toHaveProperty('search')
  })

  it('leaves out every row an iframe can never finish', () => {
    expect(milestones({ trackId: 'iframe' }).map((milestone) => milestone.id)).toEqual([
      'seen',
      'confirmed',
      'room',
    ])
  })
})

describe('checkOutcome', () => {
  const verified = (seo: SeoCheckResult[] = []) =>
    ({ status: 'verified', message: 'Verified.', seo }) as const

  it('says nothing was found when the widget has not reported from this address', () => {
    const banner = checkOutcome({ path: '/classes', reported: false, claim: null, verify: null })
    expect(banner).toMatchObject({ type: 'warning', title: 'Not found yet' })
    expect(banner.text).toContain('/classes')
  })

  it('celebrates a clean pass', () => {
    expect(
      checkOutcome({
        path: '/classes',
        reported: true,
        claim: { status: 'claimed', message: '' },
        verify: verified([{ route: '/', check: 'title', status: 'pass' }]),
      }),
    ).toMatchObject({ type: 'success' })
  })

  it('counts search problems on a live install', () => {
    const banner = checkOutcome({
      path: '/classes',
      reported: true,
      claim: { status: 'already', message: '' },
      verify: verified([
        { route: '/', check: 'title', status: 'fail' },
        { route: '/', check: 'body', status: 'skipped' },
      ]),
    })
    expect(banner).toMatchObject({ type: 'warning', title: 'Live, with 1 search problem' })
  })

  it('leads with the claim when there was nothing to verify', () => {
    const banner = checkOutcome({
      path: '/classes',
      reported: true,
      claim: { status: 'taken', message: 'Another site already owns it.' },
      verify: null,
    })
    expect(banner).toMatchObject({
      type: 'warning',
      title: 'Another website already has this region’s links',
    })
    expect(banner.text).toBe('Another site already owns it.')
  })

  it('raises no warning for a claim that has nothing to fix', () => {
    for (const status of ['worldwide', 'no-class-addresses'] as const) {
      expect(
        checkOutcome({
          path: '/classes',
          reported: true,
          claim: { status, message: 'Nothing to own.' },
          verify: verified([{ route: '/', check: 'title', status: 'pass' }]),
        }),
      ).toMatchObject({ type: 'success' })
    }
  })

  it('reports a failed verification as an error, in the endpoint own words', () => {
    expect(
      checkOutcome({
        path: '/classes',
        reported: true,
        claim: { status: 'already', message: '' },
        verify: { status: 'failed', message: 'That page could not be reached.', seo: [] },
      }),
    ).toMatchObject({ type: 'error', text: 'That page could not be reached.' })
  })

  it('admits it could not reach the CMS at all', () => {
    expect(checkOutcome({ path: '/classes', reported: true, claim: null, verify: null }).type).toBe(
      'error',
    )
  })

  // The press's own banner sits beside the tab's size warning, so a green "Everything checks
  // out" there contradicts it on one screen (#1264).
  it('leads with the size when the check found the element too small', () => {
    const banner = checkOutcome({
      path: '/classes',
      reported: true,
      claim: { status: 'already', message: '' },
      verify: { ...verified(), tooSmall: { width: 220, height: 640 } },
    })
    expect(banner).toMatchObject({ type: 'warning', title: 'Live, but too small to use' })
    expect(banner.text).toContain('220×640 pixels')
  })

  it('says the size and the search problems when both are standing', () => {
    const banner = checkOutcome({
      path: '/classes',
      reported: true,
      claim: { status: 'already', message: '' },
      verify: {
        ...verified([{ route: '/', check: 'title', status: 'fail' }]),
        tooSmall: { width: 220, height: 640 },
      },
    })
    expect(banner.text).toContain('220×640 pixels')
    expect(banner.text).toContain('1 search problem')
  })

  // One formatter for the box, so this banner and the tab's own notice cannot describe the same
  // element in different words — the floors are what a hand-written second sentence left out.
  it('words the size as the tab does, floors included', () => {
    const banner = checkOutcome({
      path: '/classes',
      reported: true,
      claim: { status: 'already', message: '' },
      verify: { ...verified(), tooSmall: { width: 220, height: 640 } },
    })
    expect(banner.text).toContain('280×360 pixels')
  })
})

describe('buildInstallModel — steps a later confirmation implies', () => {
  const embedMetadata = mount('https://sahajayoga.ca/free-classes', '2026-10-01T00:00:00.000Z')
  const status = (verification: MapPageRecord | null, reported = true) =>
    buildInstallModel({
      nominatedPages: null,
      site: SITE,
      track: TRACK,
      embedMetadata: reported ? embedMetadata : null,
      pages: atPage(verification),
    }).stepStatus

  it('marks the router steps done once the map on the router page is detected', () => {
    // The map can only show on the router page once the router and its code work.
    expect(status(null)['add-router']?.state).toBe('done')
    expect(status(null)['paste-routers']?.state).toBe('done')
    expect(status(null, false)['add-router']).toBeUndefined()
  })

  it('implies nothing past the last confirmed step', () => {
    const steps = status(verified({ seo: seo([{ route: '/', check: 'title', status: 'pass' }]) }))
    expect(steps['paste-routers']?.state).toBe('pass')
    expect(steps['add-text']).toBeUndefined()
  })

  it('never paints over a failure', () => {
    const steps = status(verified({ seo: seo([{ route: '/', check: 'title', status: 'fail' }]) }))
    expect(steps['paste-routers']?.state).toBe('fail')
    expect(steps['add-router']?.state).toBe('done')
  })
})

describe('buildInstallModel — class addresses on a custom site', () => {
  const CUSTOM = tracksFor({
    apiKey: 'k',
    prefix: 'free-classes',
    atlasUrl: '/free-classes',
    cmsUrl: 'https://cms.example.org',
    pageUrl: 'https://sahajayoga.ca/free-classes',
    widgetUrl: 'https://sahajatlas.com',
    embed: DEFAULT_EMBED,
  }).custom
  const KEY = 'https://sahajayoga.ca/free-classes'
  const report = (routing: 'path' | 'query'): EmbedMetadata => ({
    [KEY]: { ...mount(KEY, '2026-10-01T00:00:00.000Z')[KEY], routing },
  })
  const probe = (verdict: 'path' | 'query', at = '2026-10-02T00:00:00.000Z') =>
    verified({ routingProbe: { at, verdict, failedAttempts: verdict === 'path' ? 0 : 1 } })
  const catchAll = (embedMetadata: EmbedMetadata, verification: MapPageRecord) =>
    buildInstallModel({
      nominatedPages: null,
      site: SITE,
      track: CUSTOM,
      embedMetadata,
      pages: atPage(verification),
    }).stepStatus['catch-all']

  it('confirms the step once the snippet asks for paths and the server answers them', () => {
    expect(catchAll(report('path'), probe('path'))?.state).toBe('pass')
  })

  it('fails it when the snippet asks for paths and a later probe found none', () => {
    const status = catchAll(report('path'), probe('query'))
    expect(status?.state).toBe('fail')
    expect(status?.messages[0]).toContain('/free-classes/ca/ontario')
  })

  it('waits on a probe older than the report, which predates the server change', () => {
    expect(catchAll(report('path'), probe('query', '2026-09-30T00:00:00.000Z'))).toBeUndefined()
  })

  it('waits while the snippet still asks for ?atlas= links, whatever the server does', () => {
    expect(catchAll(report('query'), probe('path'))).toBeUndefined()
  })

  it('infers nothing in the follow-on section, whose steps have no order', () => {
    const status = buildInstallModel({
      nominatedPages: null,
      site: SITE,
      track: CUSTOM,
      embedMetadata: report('query'),
      pages: atPage(verified({ seo: seo([{ route: '/', check: 'title', status: 'pass' }]) })),
    }).stepStatus
    expect(status['render-seo']?.state).toBe('pass')
    expect(status['catch-all']).toBeUndefined()
  })
})

describe('a track with no search listings', () => {
  const iframe = tracksFor({
    apiKey: 'k',
    prefix: 'free-classes',
    atlasUrl: '/free-classes',
    cmsUrl: 'https://cms.example.org',
    pageUrl: 'https://sahajayoga.ca/free-classes',
    widgetUrl: 'https://sahajatlas.com',
    embed: DEFAULT_EMBED,
  }).iframe
  const embedMetadata = mount('https://sahajayoga.ca/free-classes', '2026-10-01T00:00:00.000Z')
  const failing = verified({ seo: seo([{ route: '/', check: 'title', status: 'fail' }]) })

  it('ignores the search checks the CMS ran anyway, rather than calling it broken', () => {
    const model = buildInstallModel({
      nominatedPages: null,
      site: SITE,
      track: iframe,
      embedMetadata,
      pages: atPage(failing),
    })
    expect(model.situation).toBe('live-unlisted')
    expect(model.searchProblems).toBe(0)
    expect(model.stepStatus.snippet?.state).toBe('pass')
  })

  // A row of its own in the banner table, rather than a sentence swapped into the live one: an
  // iframe's success promises nothing about search engines, because its checks say nothing.
  it('promises nothing about search engines in its live banner', () => {
    const model = buildInstallModel({
      nominatedPages: null,
      site: SITE,
      track: iframe,
      embedMetadata,
      pages: atPage(failing),
    })
    expect(model.situation).toBe('live-unlisted')
    const [banner, ...rest] = installBanners(model)
    expect(rest).toEqual([])
    expect(banner.type).toBe('success')
    expect(JSON.stringify(banner)).not.toMatch(/search/i)
  })

  it('reads a stored iframe record as unlisted, whatever search results it holds', () => {
    const { model } = installForRecord({
      nominatedPages: null,
      site: { ...SITE, track: 'iframe' },
      embedMetadata,
      owned: false,
      region: ONTARIO,
      language: 'en',
      pages: atPage(failing),
    })
    expect(model.situation).toBe('live-unlisted')
    expect(model.searchProblems).toBe(0)
  })

  it('reports a clean check, not search problems', () => {
    const banner = checkOutcome({
      path: '/free-classes',
      reported: true,
      claim: { status: 'already', message: '' },
      verify: { status: 'verified', message: '', seo: failing.seo?.results ?? [] },
      searchListings: false,
    })
    expect(banner).toMatchObject({ type: 'success', text: 'The atlas is live on your site.' })
  })
})

describe('sectionConfirmed — when a section stops offering Check my site', () => {
  const embedMetadata = mount('https://sahajayoga.ca/free-classes', '2026-10-01T00:00:00.000Z')
  const model = (verification: MapPageRecord | null, reported = true) =>
    buildInstallModel({
      nominatedPages: null,
      site: SITE,
      track: TRACK,
      embedMetadata: reported ? embedMetadata : null,
      pages: atPage(verification),
    })
  const step4 = TRACK.more?.steps ?? []

  it('keeps step 3 checkable until the map is detected', () => {
    expect(sectionConfirmed(TRACK.steps, model(null, false).stepStatus)).toBe(false)
    expect(sectionConfirmed(TRACK.steps, model(null).stepStatus)).toBe(true)
  })

  it('keeps step 3 checkable while a step in it needs redoing', () => {
    const failing = model(verified({ seo: seo([{ route: '/', check: 'title', status: 'fail' }]) }))
    expect(sectionConfirmed(TRACK.steps, failing.stepStatus)).toBe(false)
  })

  it('offers step 4 its own check until its text is confirmed', () => {
    const before = model(verified({ seo: seo([{ route: '/', check: 'title', status: 'pass' }]) }))
    expect(sectionConfirmed(TRACK.steps, before.stepStatus)).toBe(true)
    expect(sectionConfirmed(step4, before.stepStatus)).toBe(false)
    const after = model(
      verified({
        seo: seo([
          { route: '/', check: 'title', status: 'pass' },
          { route: '/', check: 'body', status: 'pass' },
        ]),
      }),
    )
    expect(sectionConfirmed(step4, after.stepStatus)).toBe(true)
  })
})

/**
 * An embed the widget verified in a box too small to browse in (#1264).
 *
 * The one problem on this tab that no step can be redone to fix and no check can confirm: the
 * element's size is the host page's, so the warning is the page's too, not a step's message.
 */
describe('buildInstallModel — an embed too small to browse in', () => {
  const BOX = { width: 220, height: 640 }

  const build = (verification: MapPageRecord) =>
    buildInstallModel({
      nominatedPages: null,
      site: SITE,
      track: TRACK,
      embedMetadata: mount('https://sahajayoga.ca/free-classes', '2026-10-01T00:00:00.000Z'),
      pages: atPage(verification),
    })

  const narrow = (overrides: Partial<MapPageRecord> = {}) =>
    verified({ verified: { ...VERIFIED_EMBED, tooSmall: BOX }, ...overrides })

  it('raises warnings with no search problem to redo', () => {
    const model = build(narrow())
    expect(model.situation).toBe('live-no-room')
    expect(model.searchProblems).toBe(0)
  })

  /**
   * The floors are literals here on purpose. `src/views/InlineEmbedView/fit.ts` in SahajAtlasWeb
   * owns them, and reading them off our own constant would pass for any value — including one
   * that has drifted from the widget, which is the whole hazard.
   */
  it('names the measured box and both floors the atlas needs', () => {
    const { sizeWarning } = build(narrow())
    expect(sizeWarning).toContain('220×640 pixels')
    expect(sizeWarning).toContain('280×360 pixels')
  })

  // The box is the host page's own layout: no report and no check moves it, so the tab's poll
  // has nothing left to find and must stop, as it does for a clean install.
  it('lets the tab stop polling, since nothing it reads can change the box', () => {
    expect(SITUATIONS[build(narrow()).situation].settled).toBe(true)
    expect(SITUATIONS[build(verified()).situation].settled).toBe(true)
  })

  it('keeps polling while a search check is failing', () => {
    const model = build(verified({ seo: seo([{ route: '/', check: 'title', status: 'fail' }]) }))
    expect(SITUATIONS[model.situation].settled).toBe(false)
  })

  it('warns about nothing for an embed the atlas has room in', () => {
    const model = build(verified())
    expect(model.sizeWarning).toBe('')
    expect(model.situation).toBe('live')
  })

  // A service past its failure budget keeps its last-good snapshot, so the box in it is the size
  // of an embed nobody can reach. The missing map is the news, not its width.
  it('says nothing once the service has lost its verification', () => {
    expect(build(narrow({ failureCount: CANONICAL_FAILURE_LIMIT })).sizeWarning).toBe('')
  })

  /**
   * The banners, read off the situation alone.
   *
   * Each case pins **how many** banners as well as their words: the count is what the view used
   * to decide for itself, beside a table that had already decided the words.
   */
  describe('installBanners — what the tab says, and how many banners say it', () => {
    const failing = seo([
      { route: '/', check: 'title', status: 'fail', detail: 'The title is the theme’s.' },
    ])

    it('names what is standing, so the banners read one answer and not the record', () => {
      expect(build(narrow()).situation).toBe('live-no-room')
      expect(build(narrow()).problems).toEqual(['room'])
      expect(build(narrow({ seo: failing })).situation).toBe('live-no-room-and-search')
      expect(build(narrow({ seo: failing })).problems).toEqual(['room', 'search'])
      expect(build(verified({ seo: failing })).situation).toBe('live-search-problems')
      expect(build(verified()).problems).toEqual([])
    })

    it('names the size in one banner when the size is all that is wrong', () => {
      const [banner, ...rest] = installBanners(build(narrow()))
      expect(rest).toEqual([])
      expect(banner.type).toBe('warning')
      expect(banner.title).toContain('too small')
      expect(banner.text).not.toContain('search engines')
    })

    /**
     * The whole size notice, so the tab renders one banner rather than a summary above it.
     *
     * The measured box is what a second banner used to carry; a reader given "in a space too
     * small to browse in" and then the numbers reads the news twice. The way out is no longer a
     * banner's control at all — `SIZING_HELP` is a section at the foot of the tab.
     */
    it('carries the measured box, and leads to the section that says what to do', () => {
      const [banner] = installBanners(build(narrow()))
      expect(banner.text).toContain('220×640 pixels')
      expect(banner.anchor).toEqual({ id: 'install-sizing-help', label: SIZING_HELP.title })
    })

    // Beside a search problem the headline names both, so the numbers need a notice of their own
    // — and that second banner is this table's answer, not a condition in the view.
    it('splits into a headline and the box’s own notice when a search check failed too', () => {
      const [headline, notice, ...rest] = installBanners(build(narrow({ seo: failing })))
      expect(rest).toEqual([])
      expect(headline.text).toContain('too small')
      expect(headline.text).toContain('search engines')
      expect(headline.text).not.toContain('220×640 pixels')
      expect(headline.anchor).toBeUndefined()
      expect(notice.text).toContain('220×640 pixels')
      expect(notice.anchor?.id).toBe('install-sizing-help')
    })

    it('keeps the search wording, in one banner, for a search problem on its own', () => {
      const [banner, ...rest] = installBanners(build(verified({ seo: failing })))
      expect(rest).toEqual([])
      expect(banner.text).toContain('search engines')
      expect(banner.title).not.toContain('too small')
    })
  })
})

/**
 * The two lists the reviewer asked to link: the progress table's order and the banners' order are
 * one list, so the banner always leads with the highest row of the table (#1264).
 */
describe('INSTALL_PROBLEMS — the banner order is the progress order', () => {
  it('names only concerns, in the order the progress table lists them', () => {
    const ranks = INSTALL_PROBLEMS.map((problem) => INSTALL_CONCERNS.indexOf(problem))
    expect(ranks).not.toContain(-1)
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b))
  })
})

describe('SITUATIONS[…].healthy — what a surface outside the tab raises', () => {
  const build = (verification: MapPageRecord | null) =>
    buildInstallModel({
      nominatedPages: null,
      site: SITE,
      track: TRACK,
      embedMetadata: mount('https://sahajayoga.ca/free-classes', '2026-10-01T00:00:00.000Z'),
      pages: atPage(verification),
    })

  const healthy = (verification: MapPageRecord | null) =>
    SITUATIONS[build(verification).situation].healthy

  it('says nothing about an install that is live with nothing standing', () => {
    expect(healthy(verified())).toBe(true)
  })

  it('raises an install that has not begun, and one with a problem standing', () => {
    expect(healthy(null)).toBe(false)
    expect(
      healthy(verified({ verified: { ...VERIFIED_EMBED, tooSmall: { width: 220, height: 640 } } })),
    ).toBe(false)
    expect(healthy(verified({ seo: seo([{ route: '/', check: 'title', status: 'fail' }]) }))).toBe(
      false,
    )
  })
})

describe('installForRecord — what the stored record alone says', () => {
  const site = { domain: 'sahajayoga.ca', page: '/free-classes', track: 'custom' as const }
  const reported = mount('https://sahajayoga.ca/free-classes', '2026-10-01T00:00:00.000Z')
  /** The atlas address's record, in the one store every page's sits in. */
  const stored = (record: MapPageRecord, rest: ClientMapPages = {}): ClientMapPages => ({
    'https://sahajayoga.ca/free-classes': record,
    ...rest,
  })

  it('counts nothing done for a service with no page yet', () => {
    const { milestones: list } = installForRecord({
      nominatedPages: null,
      site: null,
      embedMetadata: null,
      owned: false,
      region: ONTARIO,
      language: 'en',
      pages: null,
    })
    expect(list.find((m) => m.id === 'seen')?.state).toBe('todo')
    const { done, total } = installProgress(list)
    expect(done).toBeLessThan(total)
  })

  it('is complete when every row it can reach is done', () => {
    const { milestones: list } = installForRecord({
      nominatedPages: null,
      site,
      embedMetadata: reported,
      owned: true,
      region: ONTARIO,
      language: 'en',
      pages: stored(
        verified({
          routingProbe: { at: '2026-10-02T00:00:00.000Z', verdict: 'path', failedAttempts: 0 },
          seo: seo([{ route: '/', check: 'title', status: 'pass' }]),
        }),
      ),
    })
    const { done, total } = installProgress(list)
    expect(done).toBe(total)
  })

  // One model behind both halves, so a banner on the edit form and the count beside it cannot
  // disagree about the same row.
  it('answers the banners and the progress table off one model', () => {
    const { model, milestones } = installForRecord({
      nominatedPages: null,
      site,
      embedMetadata: reported,
      owned: true,
      region: ONTARIO,
      language: 'en',
      pages: stored(
        verified({ verified: { ...VERIFIED_EMBED, tooSmall: { width: 220, height: 640 } } }),
      ),
    })
    expect(model.situation).toBe('live-no-room')
    expect(milestones.find((m) => m.id === 'room')?.state).toBe('failed')
    expect(installBanners(model)[0].title).toContain('too small')
  })

  it('counts a map page that needs fixing among the search problems', () => {
    const { model, milestones } = installForRecord({
      nominatedPages: null,
      site,
      embedMetadata: reported,
      owned: true,
      region: ONTARIO,
      language: 'en',
      pages: stored(
        verified({
          routingProbe: {
            at: '2026-10-02T00:00:00.000Z',
            verdict: 'path' as const,
            failedAttempts: 0,
          },
          seo: seo([{ route: '/', check: 'title', status: 'pass' }]),
        }),
        {
          'https://sahajayoga.ca/fr/cours': verified({
            verified: {
              domain: 'sahajayoga.ca',
              mount: '/fr/cours',
              at: '2026-10-01T00:00:00.000Z',
              locale: 'fr',
            },
            failureCount: CANONICAL_FAILURE_LIMIT,
          }),
        },
      ),
    })
    expect(model.mapPagesVerdict.problems).toHaveLength(1)
    expect(milestones.find((m) => m.id === 'search')?.state).toBe('failed')
  })

  it('reads a reported page on another domain as not this site', () => {
    const { milestones: list } = installForRecord({
      nominatedPages: null,
      site,
      embedMetadata: mount('https://elsewhere.example/free-classes', '2026-10-01T00:00:00.000Z'),
      owned: false,
      region: ONTARIO,
      language: 'en',
      pages: null,
    })
    expect(list.find((m) => m.id === 'seen')?.state).toBe('todo')
  })
})
