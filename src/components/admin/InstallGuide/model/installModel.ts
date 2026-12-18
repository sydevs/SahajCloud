import type { MapPageRow } from './mapPageRows'
import type { Step, StepId, Track } from '../steps/steps'

import type { ClaimResult, VerifyEmbedResponse } from '@/collections/Clients/endpoints/verifyEmbed'
import type { InfoBannerType } from '@/components/admin/InfoBanner/InfoBanner'
import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import type { MapPagesClient } from '@/lib/clients/mapPages'
import type { ReportedMount } from '@/lib/clients/site'
import {
  formatEmbedBox,
  hasSearchListings,
  isPrimaryPage,
  isQuiet,
  MIN_EMBED_BOX,
  reportedMountsFor,
  sameMount,
  setupPageRecord,
} from '@/lib/clients/site'
import type { MapPageRecord, SeoCheckResult, VerifiedEmbed } from '@/lib/clients/verification'
import { isAtFailureLimit } from '@/lib/clients/verification'
import { formatShortDate } from '@/lib/datetime'
import type { Client, ClientMapPages, ClientNominatedPages } from '@/payload-types'

import { mapPageRows, mapPagesVerdict } from './mapPageRows'
import { SIZING_HELP, stepForCheck, TRACK_META } from '../steps/steps'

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
  /** An app's progress table, which no website's depends on; `null` for a website. */
  appMilestones: Milestone[] | null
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
  /** Failures the volunteer has to act on, in step order. */
  failures: SeoCheckResult[]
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
 * What a volunteer is told about an element too small for the inline atlas. No step owns it.
 *
 * Both floors are quoted because the marker carries the box and not which of the two it missed;
 * the height counts only where the page cannot let the element grow. It names no fix —
 * `SIZING_HELP`, at the foot of the tab, is where a volunteer acts.
 */
function sizeWarningFor(box: NonNullable<VerifiedEmbed['tooSmall']>): string {
  return (
    `The map is ${formatEmbedBox(box)} pixels on your page. It needs at least ` +
    `${MIN_EMBED_BOX} pixels.`
  )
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
  const failures = results.filter((result) => result.status === 'fail')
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
    search: failures.length + pages.problems.length > 0,
  }
  const problems = INSTALL_PROBLEMS.filter((problem) => standing[problem])

  const app = args.type === 'app' ? appInstall(candidate, busy) : null
  const situation: InstallSituation =
    app?.situation ??
    (busy
      ? 'verifying'
      : candidate === null
        ? 'waiting'
        : !live
          ? refused
            ? 'failed'
            : 'seen'
          : liveSituation(problems, searchListings))

  return {
    situation,
    appMilestones: app?.milestones ?? null,
    candidate,
    lastSeen: candidate ? formatShortDate(candidate.record.lastSeen) : '',
    reported,
    setupPage: verification,
    stepStatus,
    failures,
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
 * A banner about an install: its colour, its title, and one or two sentences.
 *
 * ⚠ **`anchor` and `linkLive` are what the banner points at, never how a surface draws it.**
 * The Install tab and the edit form both show these banners, and the section an anchor names is
 * on the tab — so a href is the surface's own composition and `InstallBanners` owns it. A table
 * that spelled one would be right in one place and broken in the other.
 */
export interface BannerContent {
  type: InfoBannerType
  title: string
  /** Absent where the title says it all. */
  text?: string
  /** The section of the Install tab this banner's words lead to, and the words of the link. */
  anchor?: { id: string; label: string }
  /** Set where the headline names the verified page, which only a surface holding it can link. */
  linkLive?: true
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
type InstallSituation =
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
 * An app's whole install: what its map has come to and the progress table that says so. Opening
 * the map is the whole proof, since there is no page here that a check could load.
 *
 * ⚠ **Quiet is a question, never a failure**: an app nobody opened for a while and an app whose map
 * broke look the same from here.
 */
function appInstall(
  candidate: ReportedMount | null,
  busy: boolean,
): { situation: InstallSituation; milestones: Milestone[] } {
  const quiet = candidate !== null && isQuiet(candidate.record.lastSeen, new Date())
  const situation: InstallSituation = busy
    ? 'verifying'
    : candidate === null
      ? 'waiting'
      : quiet
        ? 'quiet'
        : candidate.record.channel
          ? 'live-unlisted'
          : 'live-unconnected'
  const opened = candidate ? (situation === 'quiet' ? 'quiet' : 'done') : 'todo'
  const lastSeen = candidate ? formatShortDate(candidate.record.lastSeen) : ''
  return {
    situation,
    milestones: [
      milestone(
        'seen',
        'Atlas opened with your key',
        opened,
        lastSeen ? `Last opened ${lastSeen}` : undefined,
      ),
      milestone(
        'channel',
        'Share and downloads connected',
        candidate?.record.channel ? 'done' : 'todo',
      ),
    ],
  }
}

/** The headline for a box too small to browse in, on the tab and on the Check button's banner. */
const NO_ROOM_TITLE = 'Live, but too small to use'

/** Every banner about the box leads to the one section that says what to do, by its own name. */
const SIZING_LINK = { id: SIZING_HELP.anchor, label: SIZING_HELP.title }

/**
 * What the tab says and how it counts, one row per situation — the whole vocabulary, with nothing
 * patched after it. `live` is a confirmed install, `settled` lets the poll stop, and `healthy`
 * raises nothing outside the tab.
 *
 * ⚠ **A row owns every banner its situation shows, the second one included.** The measured box
 * belongs under a headline that does not carry it and inside one that does, so how many banners
 * show is this table's answer and never a condition in the view.
 */
const SITUATIONS: Record<
  InstallSituation,
  {
    live: boolean
    settled: boolean
    healthy: boolean
    banners: (model: InstallModel) => BannerContent[]
  }
> = {
  // No positional words in any row: the edit form shows these banners too, where "below" names
  // nothing. What to go and do is the surface's own control.
  waiting: {
    live: false,
    settled: false,
    healthy: false,
    banners: () => [
      {
        type: 'default',
        title: 'Not installed yet',
        text: 'Follow the install steps. We will know as soon as someone opens the map.',
      },
    ],
  },
  quiet: {
    live: false,
    settled: false,
    healthy: false,
    banners: ({ lastSeen }) => [
      {
        type: 'warning',
        title: `No one has opened the map in your app since ${lastSeen}`,
        text: 'Open it in your app to see if it still works. This message then goes away.',
      },
    ],
  },
  seen: {
    live: false,
    settled: false,
    healthy: false,
    banners: () => [
      { type: 'default', title: 'Atlas found on your site', text: 'Confirming it now.' },
    ],
  },
  verifying: {
    live: false,
    settled: false,
    healthy: false,
    banners: () => [
      { type: 'default', title: 'Checking your site…', text: 'This takes a few seconds.' },
    ],
  },
  failed: {
    live: false,
    settled: false,
    healthy: false,
    banners: () => [
      {
        type: 'error',
        title: 'Could not confirm the install',
        text: 'Someone opened the map on your page, but we could not open it ourselves. Is the page public?',
      },
    ],
  },
  live: {
    live: true,
    settled: true,
    healthy: true,
    banners: () => [
      {
        type: 'success',
        title: 'Your atlas is live',
        text: 'Visitors can use it, and search engines can read your class pages.',
        linkLive: true,
      },
    ],
  },
  'live-unlisted': {
    live: true,
    settled: true,
    healthy: true,
    banners: () => [
      {
        type: 'success',
        title: 'Your atlas is live',
        linkLive: true,
      },
    ],
  },
  'live-unconnected': {
    live: true,
    settled: false,
    healthy: true,
    banners: () => [
      {
        type: 'default',
        title: 'The map works in your app',
        text: 'Share and downloads are not connected yet, so those buttons may do nothing.',
      },
    ],
  },
  'live-search-problems': {
    live: true,
    settled: false,
    healthy: false,
    banners: () => [
      {
        type: 'warning',
        title: 'Live, with search problems',
        text: 'Visitors are not affected, but search engines cannot read part of it. Fix what is marked in red.',
      },
    ],
  },
  // Alone, the size is one piece of news, so the headline is the notice: a summary above it would
  // say the same thing twice on one screen.
  'live-no-room': {
    live: true,
    settled: true,
    healthy: false,
    banners: ({ sizeWarning }) => [
      { type: 'warning', title: NO_ROOM_TITLE, text: sizeWarning, anchor: SIZING_LINK },
    ],
  },
  'live-no-room-and-search': {
    live: true,
    settled: false,
    healthy: false,
    banners: ({ sizeWarning }) => [
      {
        type: 'warning',
        title: 'Live, with problems to fix',
        text: 'The map is too small to use, and search engines cannot read part of it.',
      },
      {
        type: 'warning',
        title: 'The map needs more room',
        text: sizeWarning,
        anchor: SIZING_LINK,
      },
    ],
  },
}

/** Every banner at the top of the tab, in the order it shows them. */
export function installBanners(model: InstallModel): BannerContent[] {
  return SITUATIONS[model.situation].banners(model)
}

/**
 * How one row of the progress table stands.
 *
 * `elsewhere` is another website's: shown, so the volunteer learns why their page is not the
 * region's home, and left out of the count, because it is nothing for them to finish. `quiet` is a
 * question rather than a fault: nothing says an app nobody opened is broken.
 */
export type MilestoneState = 'done' | 'failed' | 'todo' | 'elsewhere' | 'quiet'

export interface Milestone {
  /** The rows are in {@link INSTALL_CONCERNS} order. */
  id: InstallConcern
  label: string
  state: MilestoneState
  /** One of {@link MILESTONE_STATUS}, or "Checking…" while a check runs. */
  status: string
  /** A second line under the label, where there is something specific to say. */
  note?: string
}

/** The Status column's whole vocabulary, so every row reads the same way. */
export const MILESTONE_STATUS: Record<MilestoneState, string> = {
  done: 'Done',
  todo: 'Not yet',
  failed: 'Needs fixing',
  elsewhere: 'Claimed by another website',
  quiet: 'Still working?',
}

/** One row of the progress table, its status the state's own word. */
function milestone(
  id: Milestone['id'],
  label: string,
  state: MilestoneState,
  note?: string,
): Milestone {
  return { id, label, state, status: MILESTONE_STATUS[state], ...(note ? { note } : {}) }
}

/** The region this website could hold the atlas links of, and who holds them now. */
export interface RegionStanding {
  /** The region's name, or `null` for a worldwide map. */
  name: string | null
  /** Whether the Atlas config names this website for every region without one of its own. */
  fallback: boolean
  /** The public name of another website holding them, or `null`. */
  heldBy: string | null
}

/**
 * The progress table: what is done, in the order it happens.
 *
 * Every label is a thing and its state, every status one of a few words, so the rows read down the
 * column; what is specific to one row goes in its note.
 *
 * ⚠ **A row that can never be finished is left out** (`TrackMeta.classAddresses`,
 * `hasSearchListings`). What such a track gives up is its own caveat, shown where the track
 * is chosen.
 *
 * **Class addresses are done in either shape**: a `?atlas=` link is an address a visitor can
 * share, and serving `/classes/ca/ontario` as well is what search listings need.
 */
export function buildMilestones(args: {
  type: Client['type']
  model: InstallModel
  /** Whether this website is the home for its region's links (`canonical.owned`). */
  owned: boolean
  /** `null` until one is chosen. */
  track: Pick<Track, 'id' | 'classAddresses'> | null
  region: RegionStanding
  /** The host the volunteer typed, for the notes, until a canonical embed names one. */
  host?: string | null
}): Milestone[] {
  const { model, owned, region, track } = args
  if (model.appMilestones) return model.appMilestones
  // Off the model, so the banners and the progress table cannot read two different records of
  // the same page.
  const verification = model.setupPage
  const searchListings = hasSearchListings(track?.id)
  const classAddresses = track?.classAddresses !== false
  const [first, ...rest] = model.reported
  const site = verification?.verified?.domain ?? args.host ?? first?.host ?? 'your site'
  const problems = model.failures.length + model.mapPagesVerdict.problems.length
  // Off the situation, never `verification.verified` again: that one reads a
  // released website as confirmed.
  const live = SITUATIONS[model.situation].live

  const confirmed: Milestone = live
    ? milestone('confirmed', 'Install confirmed', 'done')
    : model.situation === 'failed'
      ? milestone('confirmed', 'Install confirmed', 'failed', 'We could not open your page')
      : {
          ...milestone('confirmed', 'Install confirmed', 'todo'),
          ...(model.situation === 'verifying' ? { status: 'Checking…' } : {}),
        }

  // Only a confirmed install has an answer about its size. Read off `problems`, so the row and the
  // banner agree; the banner is what quotes the measured box.
  const room: Milestone = model.problems.includes('room')
    ? milestone('room', 'Map size', 'failed', `Needs at least ${MIN_EMBED_BOX} pixels`)
    : live
      ? milestone('room', 'Map size', 'done')
      : milestone('room', 'Map size', 'todo')

  const probe = verification?.routingProbe?.verdict
  return [
    first
      ? milestone(
          'seen',
          'Atlas detected',
          'done',
          `${first.host}${first.mount}${rest.length > 0 ? ` and ${rest.length} more` : ''}`,
        )
      : milestone('seen', 'Atlas detected', 'todo'),
    confirmed,
    room,
    ...regionMilestone({ classAddresses, owned, region, site }),
    ...(!classAddresses
      ? []
      : [
          probe
            ? milestone(
                'routing',
                'Class addresses',
                'done',
                `Each class has its own link on ${site}`,
              )
            : milestone('routing', 'Class addresses', 'todo'),
        ]),
    ...(!searchListings
      ? []
      : [
          !verification?.seo
            ? milestone('search', 'Search listings', 'todo')
            : problems > 0
              ? milestone(
                  'search',
                  'Search listings',
                  'failed',
                  `${problems} problem${problems === 1 ? '' : 's'}, marked in red`,
                )
              : milestone(
                  'search',
                  'Search listings',
                  'done',
                  'Search engines can read your class pages',
                ),
        ]),
  ]
}

/** The Region claimed row, or none for a website that can never hold a region's links. */
function regionMilestone(args: {
  classAddresses: boolean
  owned: boolean
  region: RegionStanding
  site: string
}): Milestone[] {
  const { classAddresses, owned, region, site } = args
  const place = region.name ?? 'regions without a website of their own'
  const row = (state: MilestoneState, note: string) => [
    milestone('region', 'Region claimed', state, note),
  ]
  if (owned) return row('done', `Atlas links for ${place} lead to ${site}`)
  if (!classAddresses || (region.name === null && !region.fallback)) return []
  if (!region.heldBy) return row('todo', `Atlas links for ${place} will lead to ${site}`)
  const note = `Atlas links for ${place} lead there. Ask an admin if that’s wrong.`
  return [
    {
      ...milestone('region', 'Region claimed', 'elsewhere', note),
      status: `Claimed by ${region.heldBy}`,
    },
  ]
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

/** How many of the milestones are done. A row another website holds is in neither count. */
export function installProgress(milestones: Milestone[]): { done: number; total: number } {
  const counted = milestones.filter((milestone) => milestone.state !== 'elsewhere')
  return {
    done: counted.filter((milestone) => milestone.state === 'done').length,
    total: counted.length,
  }
}

/**
 * The claim answers worth a banner of their own. `worldwide` and
 * `no-class-addresses` are not here: neither is something to fix.
 */
const CLAIM_TITLES: Partial<Record<ClaimResult['status'], string>> = {
  taken: 'Another website already has this region’s links',
  'unknown-mount': 'We have not seen this page yet',
}

/**
 * What one press of a Check button found, as a banner.
 *
 * The verification answer leads when there is one, because it is about the page
 * the volunteer just worked on. A claim that went wrong leads otherwise: without
 * a claim there is often nothing to verify, and its message says why.
 */
export function checkOutcome(args: {
  /** `null` when the widget has not reported itself from this address. */
  path: string | null
  reported: boolean
  claim: ClaimResult | null
  verify: Pick<VerifyEmbedResponse, 'status' | 'message' | 'seo' | 'tooSmall'> | null
  /** `false` for a track whose search checks say nothing (`hasSearchListings`). */
  searchListings?: boolean
}): BannerContent {
  const { path, reported, claim, verify, searchListings = true } = args
  if (!reported) {
    return {
      type: 'warning',
      title: 'Not found yet',
      text: `Publish the page at ${path ?? 'this address'}, open it once in your browser, then check again.`,
    }
  }

  const claimTitle = claim ? CLAIM_TITLES[claim.status] : undefined

  if (verify?.status === 'verified') {
    const problems = searchListings
      ? verify.seo.filter((result) => result.status === 'fail').length
      : 0
    if (claimTitle && claim) return { type: 'warning', title: claimTitle, text: claim.message }
    // The size leads any search problem: a box nobody can browse in is the news for visitors,
    // and a green "Everything checks out" beside the tab's own size warning reads as a bug.
    if (verify.tooSmall) {
      const also =
        problems > 0
          ? ` There ${problems === 1 ? 'is' : 'are'} also ${problems} search problem${problems === 1 ? '' : 's'}.`
          : ''
      return {
        type: 'warning',
        title: NO_ROOM_TITLE,
        text: `${sizeWarningFor(verify.tooSmall)}${also}`,
        anchor: SIZING_LINK,
      }
    }
    return problems > 0
      ? {
          type: 'warning',
          title: `Live, with ${problems} search problem${problems === 1 ? '' : 's'}`,
          text: 'Visitors are not affected. Fix what is marked in red, then check again.',
        }
      : {
          type: 'success',
          title: 'Everything checks out',
          text: searchListings
            ? 'The atlas is live, and search engines can read it.'
            : 'The atlas is live on your site.',
        }
  }
  if (verify?.status === 'failed') {
    return { type: 'error', title: 'Could not confirm the install', text: verify.message }
  }
  if (claimTitle && claim) return { type: 'warning', title: claimTitle, text: claim.message }
  if (verify?.status === 'inconclusive') {
    return { type: 'default', title: 'Could not check right now', text: verify.message }
  }
  return {
    type: 'error',
    title: 'Could not run the check',
    text: 'Nothing was changed. Try again in a moment.',
  }
}

/**
 * Whether nothing the tab reads can change without a person, so its poll may stop.
 *
 * A confirmed install, or one whose only problem is the element's size — which no report and no
 * check can move, since it is the host page's own layout. Polling on would be hundreds of
 * document reads an hour saying the same thing, which is what the poll's settle test exists to
 * avoid. "Check again" is the way back from either.
 */
export function installSettled(model: InstallModel): boolean {
  return SITUATIONS[model.situation].settled
}

/**
 * Whether anything about this install is worth raising where the volunteer did not come to look.
 *
 * Everything but a live install with nothing broken — so a surface outside the Install tab
 * shows the same banners the tab does, and shows none once there is nothing to say. `verifying`
 * cannot reach such a surface: the busy flag is one visit's.
 */
export function installNeedsAttention(model: InstallModel): boolean {
  return !SITUATIONS[model.situation].healthy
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
