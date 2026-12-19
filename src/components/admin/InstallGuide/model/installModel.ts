import type { MapPageRow } from './mapPageRows'
import type { Milestone } from './milestones'
import type { Step, StepId, Track } from '../steps/trackMeta'

import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import type { MapPagesClient } from '@/lib/clients/mapPages'
import type { ReportedMount } from '@/lib/clients/site'
import {
  hasSearchListings,
  isPrimaryPage,
  isQuiet,
  reportedMountsFor,
  sameMount,
  setupPageRecord,
} from '@/lib/clients/site'
import type { MapPageRecord } from '@/lib/clients/verification'
import { isAtFailureLimit } from '@/lib/clients/verification'
import { formatShortDate } from '@/lib/datetime'
import type { Client, ClientMapPages, ClientNominatedPages } from '@/payload-types'

import { sizeWarningFor } from './banners'
import { mapPageRows, mapPagesVerdict } from './mapPageRows'
import { buildMilestones, type RegionStanding } from './milestones'
import { TRACK_META, stepForCheck } from '../steps/trackMeta'

/**
 * What the Install tab is showing, derived from the website's or app's own record.
 *
 * Pure, so `tests/unit/install-model.spec.ts` drives every state the tab can be
 * in — including a report arriving for the chosen page while the tab is open,
 * and a check failing on one page while passing on another.
 */

/**
 * What one step's light says, and why.
 *
 * `done` is inferred, never checked: a step nothing can observe, sitting before
 * one in the same section that passed. Every step is done in order, so a later
 * step confirmed is evidence the earlier ones were too.
 */
export interface StepStatus {
  state: 'pass' | 'fail' | 'unknown' | 'done'
  /** Shown beside the step. Empty for `unknown`. */
  messages: string[]
}

export interface InstallModel {
  /** What the tab is showing. {@link installBanners} is a table on it, and nothing else decides. */
  situation: InstallSituation
  /** The mount this install will claim as canonical, newest report first. */
  candidate: ReportedMount | null
  /** The day {@link candidate} last reported, for a line that names it. Empty until it has. */
  lastSeen: string
  /** Every reported mount at the chosen address, for the status panel. */
  reported: ReportedMount[]
  /**
   * What the checks stored for the service's atlas address — the one page record every surface
   * here reads, derived from `site` + `pages` so no caller can hand this two that disagree (#1396).
   */
  setupPage: MapPageRecord | null
  /** Keyed by step, so each step renders its own result. */
  stepStatus: Partial<Record<StepId, StepStatus>>
  /** How many search problems the volunteer has to act on, across the atlas page and the map pages. */
  searchProblems: number
  /**
   * The service's map pages, one row per language (`mapPageRows.ts`), for step 4's card. Empty
   * while the setup page is the only one, and on a track with no search listings.
   */
  mapPages: MapPageRow[]
  /** The card's light, and what needs fixing on those pages. Counted among the search problems. */
  mapPagesVerdict: { state: 'pass' | 'fail' | 'unknown'; problems: string[] }
  /**
   * One line about an embed verified in a box too small to browse in; empty once there is none.
   *
   * ⚠ **Not nullable, so {@link SITUATIONS} can read it as the text it is.** Every row
   * that does is reached only for a situation derived from the same box, so a null would be a
   * branch no row can take — and two rows guarding against one put a banner outside that table.
   */
  sizeWarning: string
  /**
   * Why the site's pages and its language setting disagree, shown on the setting. Empty when they
   * agree: no step answers it, since the setting is what the router asks the CMS in.
   */
  languageProblem: string
  /** What is standing, in the order the banners name it. Empty once nothing is. */
  problems: InstallProblem[]
}

/**
 * The whole tab's state, from the record and the chosen address.
 *
 * **The situation is deliberately not the verification ladder.** A volunteer
 * does not care whether the mount ladder counted a strike; they care which of
 * four things is true: nothing has shown up yet, it has shown up, it is
 * confirmed, or it is confirmed and a search engine cannot read it. `warnings`
 * is the last of those, and it is the state this whole tab exists to make
 * visible — a site that looks perfect to whoever installed it and is
 * unindexable.
 */
export function buildInstallModel(args: {
  type: Client['type']
  embedMetadata: EmbedMetadata | null | undefined
  /** `nominatedPages` — a page listed from the site naming it, before any visit to it. */
  nominatedPages: ClientNominatedPages | undefined
  /** Where the map runs (`mapSite`): as saved, or overlaid with what is being typed. */
  site: MapPagesClient['site']
  /** `canonical.pages` — every page's record, the atlas address's included. */
  pages?: ClientMapPages | null
  /** `Clients.language`, which names the atlas address's language until a check has. */
  language?: string | null
  /** `null` until the volunteer has chosen one; the situation needs none, the steps do. */
  track: Track | null
  /** True while the tab is running verification or the checks. */
  busy?: boolean
}): InstallModel {
  const { embedMetadata, site, track, busy = false } = args
  // The chosen track, else the stored one: a surface with no tab open has only the record.
  const searchListings = hasSearchListings(track?.id ?? site?.track)
  // One store, one lookup: the atlas address's record is whichever `site.page` names (#1396).
  const verification = setupPageRecord({ site, canonical: { pages: args.pages } })
  const atlasUrl = site?.page ?? null

  const reported = reportedMountsFor(embedMetadata, { domain: site?.domain, page: atlasUrl })
  const candidate = reported[0] ?? null
  // A track with no search listings ignores any results stored from an earlier track.
  const results = searchListings ? (verification?.seo?.results ?? []) : []
  const mapPages = searchListings
    ? mapPageRows({
        site,
        language: args.language,
        embedMetadata,
        nominatedPages: args.nominatedPages,
        canonical: { pages: args.pages },
      })
    : []
  const pages = mapPagesVerdict(mapPages)
  const searchProblems =
    results.filter((result) => result.status === 'fail').length + pages.problems.length

  const stepStatus: Partial<Record<StepId, StepStatus>> = {}
  const note = (step: StepId, state: StepStatus['state'], message?: string) => {
    const existing = stepStatus[step]
    // A failure outranks a pass on the same step: two pages share one step, and
    // a step confirmed on the root and broken on a region is broken.
    const next: StepStatus['state'] =
      existing?.state === 'fail' || state === 'fail' ? 'fail' : state
    stepStatus[step] = {
      state: next,
      messages: [...(existing?.messages ?? []), ...(message ? [message] : [])],
    }
  }

  // No message: a step's messages render only as its failure list, so a
  // waiting note would show up there in red beside a real failure.
  if (track) note(track.checks.noReport, candidate === null ? 'unknown' : 'pass')

  let languageProblem = ''
  for (const result of results) {
    if (!track || result.status === 'skipped') continue
    if (result.check === 'language') {
      if (result.status === 'fail') languageProblem = result.detail ?? ''
      continue
    }
    const step = stepForCheck(track, result.check)
    const where = result.route === '/' ? 'your atlas page' : `the page for ${result.route}`
    note(
      step,
      result.status === 'pass' ? 'pass' : 'fail',
      result.status === 'fail'
        ? `On ${where}: ${result.detail ?? 'this does not match what Sahaj Atlas expects.'}`
        : undefined,
    )
  }

  const routingStep = track?.checks.routing
  if (routingStep && candidate) {
    const routing = routingOutcome({ embedMetadata, verification, candidate })
    if (routing === 'pass') note(routingStep, 'pass')
    if (routing === 'fail') {
      note(
        routingStep,
        'fail',
        `Addresses under this page, such as ${candidate.mount.replace(/\/$/, '')}/ca/ontario, do not show the atlas yet.`,
      )
    }
  }

  // The install steps only: they are done in order. The follow-on steps are not,
  // so one passing there says nothing about another.
  if (track) inferEarlierSteps(stepStatus, track.steps)

  // A service past its failure budget keeps its last-good snapshot on purpose
  // (`nextVerificationState`), so reading `verified` alone told a released site
  // its atlas was live.
  const live = Boolean(verification?.verified) && !isAtFailureLimit(verification?.failureCount)
  // ⚠ **The attempt list, not that counter.** `attempts` records an inconclusive result too
  // — our quota, a bot challenge, checks not configured — so a service whose history holds
  // nothing else is still only `seen`. The counter cannot answer this half either: a press of
  // Check never spends the budget.
  const refused = verification?.attempts.some((attempt) => attempt.status === 'failed') ?? false
  // Only off a verification that still counts: a released service keeps its last-good snapshot,
  // and warning about the size of a box nobody confirmed is noise over a lost map.
  const tooSmall = live ? verification?.verified?.tooSmall : undefined
  const standing: Record<InstallProblem, boolean> = {
    room: Boolean(tooSmall),
    search: searchProblems > 0,
  }
  const problems = INSTALL_PROBLEMS.filter((problem) => standing[problem])

  const situation: InstallSituation =
    args.type === 'app'
      ? appSituation(candidate, busy)
      : busy
        ? 'verifying'
        : candidate === null
          ? 'waiting'
          : !live
            ? refused
              ? 'failed'
              : 'seen'
            : liveSituation(problems, searchListings)

  return {
    situation,
    candidate,
    lastSeen: candidate ? formatShortDate(candidate.record.lastSeen) : '',
    reported,
    setupPage: verification,
    stepStatus,
    searchProblems,
    mapPages,
    mapPagesVerdict: pages,
    sizeWarning: tooSmall ? sizeWarningFor(tooSmall) : '',
    languageProblem,
    problems,
  }
}

/**
 * Whether every class has an address of its own on the page being installed.
 *
 * ⚠ **A negative probe fails the step only once it is newer than the report.**
 * A snippet swapped since the last check reads `path` beside a probe taken
 * before the server was set up, which is not yet a failure.
 */
function routingOutcome(args: {
  embedMetadata: EmbedMetadata | null | undefined
  verification: MapPageRecord | null | undefined
  candidate: ReportedMount
}): 'pass' | 'fail' | 'unknown' {
  const { embedMetadata, verification, candidate } = args
  const asked = embedMetadata?.[candidate.key]?.routing
  const probe = verification?.routingProbe
  const verifiedMount = verification?.verified?.mount
  if (asked !== 'path' || !probe || verifiedMount === undefined) return 'unknown'
  // The probe is of the canonical mount, so it says nothing about any other page.
  if (!sameMount(verifiedMount, candidate.mount)) return 'unknown'
  if (probe.verdict === 'path') return 'pass'
  const probedSince = candidate.lastSeen === undefined || probe.at > candidate.lastSeen
  return probe.failedAttempts > 0 && probedSince ? 'fail' : 'unknown'
}

/**
 * Whether the stored verification is of this very report's page — on the
 * domain or its www twin, and however the path's trailing slash is spelled —
 * so reopening the tab does not run a browser verification again.
 */
export function alreadyVerified(
  verification: MapPageRecord | null | undefined,
  candidate: ReportedMount,
): boolean {
  const verified = verification?.verified
  return (
    verified != null &&
    isPrimaryPage(
      { domain: verified.domain, page: verified.mount },
      candidate.host,
      candidate.mount,
    )
  )
}

/**
 * Mark a step with no result of its own as done when a later step in its section passed.
 *
 * ⚠ **A failure is never inferred over.** A step that failed keeps its red light
 * whatever passed after it, and a step after the last pass stays unmarked — it
 * may not have been reached yet.
 */
function inferEarlierSteps(stepStatus: Partial<Record<StepId, StepStatus>>, steps: Step[]): void {
  let laterPassed = false
  for (const step of [...steps].reverse()) {
    const state = stepStatus[step.id]?.state
    if (state === 'pass') laterPassed = true
    else if (laterPassed && (state === undefined || state === 'unknown')) {
      stepStatus[step.id] = { state: 'done', messages: [] }
    }
  }
}

/**
 * Every concern an install has, in the one order the tab uses.
 *
 * {@link buildMilestones} lists the progress table in it, and {@link INSTALL_PROBLEMS} names the
 * banners in it, so a volunteer meets the same thing first wherever they look. A room nobody can
 * browse in is news about visitors; a failing check is news about Google.
 */
export const INSTALL_CONCERNS = [
  'seen',
  'confirmed',
  'room',
  'region',
  'routing',
  'search',
  'channel',
] as const

export type InstallConcern = (typeof INSTALL_CONCERNS)[number]

/**
 * What is standing between a confirmed install and one that works for everybody: the concerns a
 * live install can still be failing, so the ones a banner names. Two problems, so four live
 * answers — {@link InstallSituation} is that product, named.
 *
 * ⚠ **In {@link INSTALL_CONCERNS} order, which is what makes the lead banner the highest row of
 * the progress table.** `install-model.spec.ts` fails the day the two disagree.
 */
export const INSTALL_PROBLEMS = ['room', 'search'] as const satisfies readonly InstallConcern[]

export type InstallProblem = (typeof INSTALL_PROBLEMS)[number]

/**
 * The one name for what the tab is showing. Every fact about one is a row in {@link SITUATIONS}.
 */
export type InstallSituation =
  | 'waiting'
  | 'quiet'
  | 'seen'
  | 'verifying'
  | 'failed'
  | 'live'
  | 'live-unlisted'
  | 'live-unconnected'
  | 'live-no-room'
  | 'live-search-problems'
  | 'live-no-room-and-search'

/**
 * Which of the four live answers a confirmed install has come to.
 *
 * `live-unlisted` is the same news as `live` for a track whose search checks say nothing, so it
 * cannot carry a search problem — `buildInstallModel` reads no results for such a track.
 */
function liveSituation(
  problems: readonly InstallProblem[],
  searchListings: boolean,
): InstallSituation {
  const room = problems.includes('room')
  const search = problems.includes('search')
  if (room && search) return 'live-no-room-and-search'
  if (room) return 'live-no-room'
  if (search) return 'live-search-problems'
  return searchListings ? 'live' : 'live-unlisted'
}

/**
 * What an app's map has come to. Opening the map is the whole proof, since there is no page here
 * that a check could load.
 *
 * ⚠ **Quiet is a question, never a failure**: an app nobody opened for a while and an app whose
 * map broke look the same from here.
 */
function appSituation(candidate: ReportedMount | null, busy: boolean): InstallSituation {
  if (busy) return 'verifying'
  if (candidate === null) return 'waiting'
  if (isQuiet(candidate.record.lastSeen, new Date())) return 'quiet'
  return candidate.record.channel ? 'live-unlisted' : 'live-unconnected'
}

/** What the record alone says, for a surface that is not the tab. */
interface RecordArgs {
  type: Client['type']
  /** Where the map runs (`mapSite`). */
  site: Client['site'] | null | undefined
  /** `Clients.language`, which names the atlas address's language until a check has. */
  language: string | null | undefined
  /** `canonical.pages`, what the checks found on every map page, the atlas address included. */
  pages: ClientMapPages | null | undefined
  embedMetadata: EmbedMetadata | null | undefined
  /** `nominatedPages`, the pages the site named but nobody has opened yet. */
  nominatedPages: ClientNominatedPages | undefined
  owned: boolean
  region: RegionStanding
}

/**
 * What a service's stored record says about its install, with no tab open — one derivation for
 * the surfaces outside the Install tab: the edit form's banners and the Atlas tab's summary.
 *
 * Both halves together, so a banner there and a progress count there cannot be read off
 * different models of the same row.
 *
 * ⚠ **No steps to mark, so no track** — the situation reads the reports, the stored box and,
 * only on a track with search listings, the failures. Everything the tab adds on top (an address
 * still being typed, a check in flight) is this visit's, and not here.
 */
export function installForRecord(args: RecordArgs): {
  model: InstallModel
  milestones: Milestone[]
} {
  const { type, site, embedMetadata, pages, owned, region } = args
  const model = buildInstallModel({
    type,
    embedMetadata,
    nominatedPages: args.nominatedPages,
    site,
    pages,
    language: args.language,
    track: null,
  })
  return {
    model,
    milestones: buildMilestones({
      type,
      model,
      owned,
      track: site?.track ? { id: site.track, ...TRACK_META[site.track] } : null,
      region,
      host: site?.domain,
    }),
  }
}

/**
 * Whether every step in a section is confirmed, or implied by one that is.
 *
 * A section's Check button has nothing left to find once this holds, so the
 * section drops it; the sidebar's Check again stays for a volunteer who changed
 * something anyway.
 */
export function sectionConfirmed(
  steps: Step[],
  stepStatus: Partial<Record<StepId, StepStatus>>,
): boolean {
  return steps.every((step) => {
    const state = stepStatus[step.id]?.state
    return state === 'pass' || state === 'done'
  })
}
