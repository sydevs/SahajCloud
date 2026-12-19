/**
 * What is open on one row, and how it reads.
 *
 * ⚠ **The one place a status's wording lives** — three homes and the digest
 * show the same list. Pure, with no clock but the one passed in.
 *
 * `reminded`, `escalated` and `urgent` are one **Overdue** status; `urgent`
 * ranks first because it is the last reminder before unpublishing.
 */

import type { OpenItemFilter, OpenItemPill } from './filters'

import { formatEmbedBox, MIN_EMBED_BOX } from '@/lib/clients/site'
import type { VerifiedEmbed } from '@/lib/clients/verification'
import { formatShortDate } from '@/lib/datetime'
import {
  isPublishedStage,
  LADDER_STEPS,
  unpublishDate,
  type VerificationStage,
} from '@/lib/eventVerification/stages'

/** Every stage a reminder lands on — the ladder's own steps, past its first. */
const REMINDED_STAGES: VerificationStage[] = LADDER_STEPS.map((step) => step.to)

/**
 * Overdue, as a reader meets it: a listing reminded once and still on the map. ⚠ **Wider
 * than {@link OVERDUE_QUERY_STAGES} on purpose, and never to be merged with it** — both
 * derive from the ladder, so neither drifts from the job, and a `reminded` listing is still
 * healthy for a region manager, who joins another's event at escalation (`docs/rules/access.md`).
 */
const OVERDUE_STATUS_STAGES: VerificationStage[] = REMINDED_STAGES.filter(isPublishedStage)

/**
 * The stages a query treats as overdue: escalated or worse.
 *
 * Every stage a reminder that *included the region* lands on — which is the
 * question being asked, since these are the listings a region manager has been
 * told about.
 */
export const OVERDUE_QUERY_STAGES: VerificationStage[] = LADDER_STEPS.filter(
  (step) => step.includeRegion,
).map((step) => step.to)

/** ⚠ One definition, so the Total events tile and the Programs column agree. */
export function isProgramStage(stage: string): boolean {
  return stage !== 'finished'
}

/** Programs in a stage-keyed count map. */
export function countPrograms(byStage: Record<string, number | undefined>): number {
  return Object.entries(byStage).reduce(
    (sum, [stage, n]) => (isProgramStage(stage) ? sum + (n ?? 0) : sum),
    0,
  )
}

export interface OpenItemTarget {
  collection: 'clients' | 'events' | 'regions' | 'user-submissions'
  id: number
  /** A document view of its own, e.g. a service's Install tab. */
  view?: 'install'
}

export interface OpenItemStatus {
  key: OpenItemStatusKey
  /** The pill's text, or the text beside the tick for `up-to-date`. */
  label: string
  pill: OpenItemPill
  /** What the pill means here, one fact per line; a row shows only its placing status's. */
  lines: string[]
  /** Lower comes first. */
  rank: number
  filter: OpenItemFilter | null
  /** Counts against progress. Recommendations never do: they are advice. */
  counts: boolean
  action: { label: string; target: OpenItemTarget } | null
  /** The email's sentence for this row, where it depends on the row rather than the status. */
  prompt?: ActionPrompt
  /** `lines` as the email draws them, where `prompt` already says one of them. */
  promptLines?: string[]
  /** When this status comes due, for the within-rank order. */
  deadline?: string | null
}

export interface OpenItemEvent {
  id: number
  title: string
  verificationStage: VerificationStage
  /** The latest version is a draft. */
  draft: boolean
  /**
   * When edits were saved and not published over a class that is still public. Like
   * `recommendations`, the reader's own classes only.
   */
  unpublishedEditsAt?: null | string
  createdAt: string
  updatedAt: string
  nextCheckAt?: null | string
  scheduleEnd?: null | string
  /** "7:00 PM, Tuesdays, Vancouver" — when and where the event meets. */
  timing?: string
  hasManager: boolean
  qualityOpenCount: number
  /** ⚠ Absent is not zero: the labels are read for the page alone, so the line falls back to the count. */
  recommendations?: string[]
  proposal?: null | { changedFields: string[]; id: number; receivedAt: string }
  /** On an admin's row, the region nothing up the chain manages. */
  unmanagedRegionId?: number
  /**
   * The reader's own listing: every event of a program scope, and a region
   * scope's "Your events", which the region email also leaves out.
   */
  ownEvent?: boolean
}

export type OpenItemRow =
  | ({ kind: 'event' } & OpenItemEvent)
  | { kind: 'proposal'; id: number; title: string; receivedAt: string }
  | { kind: 'refusal'; id: number; title: string; reason: string; receivedAt: string }
  | {
      kind: 'delivery-failed'
      id: number
      title: string
      /** What the row is — "sign-up", "message" — so the line says what is stuck. */
      intake: string
      receivedAt: string
    }
  | ({
      kind: 'service'
      id: number
      title: string
    } & (
      | {
          notInstalled: null
          /** When an app's map was last opened, once that is long enough ago to ask about. */
          quietSince: string
        }
      | {
          notInstalled: null
          quietSince?: undefined
          /** When the check this row reports last ran. */
          checkedAt: string
          /** The page the map belongs on, while the nightly check cannot find it there. */
          missingOn: null | string
          /** The element's box and its page, where the last check found it too small to browse in. */
          tooSmall: null | (NonNullable<VerifiedEmbed['tooSmall']> & { page: string })
          /**
           * Whether a search check the site can pass is failing.
           *
           * ⚠ Carried, never inferred. A row is open for any one of the three.
           */
          searchProblem: boolean
          /** Whether the site still holds its region's links, which the third miss releases. */
          owned: boolean
          /** When the misses released the region, or `null`. */
          releasedAt: null | string
        }
      | {
          /** How far an install no check has confirmed or missed got. */
          notInstalled: 'not-detected' | 'unconfirmed'
          addedAt: string
        }
    ))

/** One row, with every status it has and the one that places it. */
export interface OpenItem {
  row: OpenItemRow
  statuses: OpenItemStatus[]
  /** The status at the lowest rank. */
  placing: OpenItemStatus
  rank: number
  /** The soonest deadline among the statuses at `rank`. */
  deadline: null | string
  since: string
  counts: boolean
  filters: OpenItemFilter[]
}

/** How many changed fields a line names before it counts the rest. */
const FIELDS_NAMED = 3

/** "Address, Schedule, Title +2 more" — a proposal's top-level fields, kept to one short line. */
function fieldList(fields: string[]): string {
  const more = fields.length - FIELDS_NAMED
  return fields.slice(0, FIELDS_NAMED).join(', ') + (more > 0 ? ` +${more} more` : '')
}

const shortDate = (iso: null | string | undefined): string =>
  iso ? formatShortDate(iso) || '' : ''

/** What a status is, whichever row carries it. Overdue's rank is `reminded`'s; `urgent` jumps to 0. */
const STATUS_TABLE = {
  overdue: { label: 'Overdue', pill: 'error', rank: 2, filter: 'overdue', counts: true },
  'change-proposed': {
    label: 'Change proposed',
    pill: 'success',
    rank: 1,
    filter: 'review',
    counts: true,
  },
  'class-proposed': {
    label: 'New event proposed',
    pill: 'success',
    rank: 1,
    filter: 'review',
    counts: true,
  },
  // In no filter: only an admin's list holds these.
  'confirmed-spam-pending': {
    label: 'Flagged as spam',
    pill: 'success',
    rank: 1,
    filter: null,
    counts: true,
  },
  // In no filter, like the refusals beside it: only an admin's list holds these.
  // Ranked with Overdue — a confirmation that never arrived is as public a
  // failure as a listing falling off the map.
  'delivery-failed': {
    label: 'Delivery failed',
    pill: 'error',
    rank: 2,
    filter: null,
    counts: true,
  },
  'no-manager': {
    label: 'No manager',
    pill: 'warning',
    rank: 3,
    filter: 'no-manager',
    counts: true,
  },
  // In no filter: a service row sits only in a service's and an admin's list.
  // Ranked with Overdue: visitors to the site see no map at all.
  'map-not-found': {
    label: 'Map not found',
    pill: 'error',
    rank: 2,
    filter: null,
    counts: true,
  },
  // In no filter, like `map-not-found` above, and below it: visitors reach the
  // page and the links still work, so what they cannot do is browse the map
  // they were sent to. ⚠ Tied with `search-problem`.
  'embed-too-small': {
    label: 'Map too small',
    pill: 'warning',
    rank: 3,
    filter: null,
    counts: true,
  },
  'search-problem': {
    label: 'Search problem',
    pill: 'warning',
    rank: 3,
    filter: null,
    counts: true,
  },
  // In no filter, like the three above.
  'app-quiet': {
    label: 'Still working?',
    pill: 'warning',
    rank: 3,
    filter: null,
    counts: true,
  },
  // In no filter: only an admin's list holds these. Below a broken install,
  // which visitors already see.
  'not-installed': {
    label: 'Not installed',
    pill: 'light-gray',
    rank: 4,
    filter: null,
    counts: true,
  },
  // Advice, never a deadline.
  recommendations: {
    label: 'Recommendations',
    pill: 'always-white',
    rank: 4,
    filter: 'recommendations',
    counts: false,
  },
  // As optional as a recommendation, and beside it: the class is public either way.
  'unpublished-edits': {
    label: 'Unpublished edits',
    pill: 'always-white',
    rank: 4,
    filter: 'recommendations',
    counts: false,
  },
  draft: { label: 'Draft', pill: 'light-gray', rank: 5, filter: 'review', counts: true },
  expired: { label: 'Expired', pill: 'error', rank: 6, filter: 'overdue', counts: true },
  'up-to-date': { label: 'Up to date', pill: 'check', rank: 7, filter: null, counts: false },
  finished: { label: 'Finished', pill: 'light-gray', rank: 8, filter: null, counts: false },
} satisfies Record<string, Pick<OpenItemStatus, 'counts' | 'filter' | 'label' | 'pill' | 'rank'>>

type OpenItemStatusKey = keyof typeof STATUS_TABLE

function status(
  key: OpenItemStatusKey,
  own: Pick<OpenItemStatus, 'action' | 'lines'> &
    Partial<Pick<OpenItemStatus, 'deadline' | 'label' | 'prompt' | 'promptLines' | 'rank'>>,
): OpenItemStatus {
  return { key, ...STATUS_TABLE[key], ...own }
}

function regionNote(event: OpenItemEvent): string[] {
  return event.unmanagedRegionId === undefined ? [] : ['No region manager']
}

/** An admin's next step: nobody will verify a listing for a manager who does not exist. */
function addRegionManager(event: OpenItemEvent): OpenItemStatus['action'] {
  return event.unmanagedRegionId === undefined
    ? null
    : {
        label: 'Add region manager',
        target: { collection: 'regions', id: event.unmanagedRegionId },
      }
}

const eventAction = (event: OpenItemEvent, label: string): OpenItemStatus['action'] => ({
  label,
  target: { collection: 'events', id: event.id },
})

function eventStatuses(event: OpenItemEvent, now: Date): OpenItemStatus[] {
  const stage = event.verificationStage

  if (stage === 'finished') {
    return [
      status('finished', {
        lines: [
          event.scheduleEnd ? `Ended ${shortDate(event.scheduleEnd)}` : 'The schedule has ended',
        ],
        action: null,
      }),
    ]
  }

  const statuses: OpenItemStatus[] = []

  if (OVERDUE_STATUS_STAGES.includes(stage)) {
    // ⚠ From the stage's own check, not from now: the ladder's offsets start when it comes due.
    const due = unpublishDate(
      stage,
      event.nextCheckAt ? new Date(event.nextCheckAt) : now,
    ).toISOString()
    statuses.push(
      status('overdue', {
        lines: [`Unpublishes ${shortDate(due)}`, ...regionNote(event)],
        ...(stage === 'urgent' && { rank: 0 }),
        action: addRegionManager(event) ?? eventAction(event, 'Verify'),
        deadline: due,
      }),
    )
  }

  if (event.proposal) {
    statuses.push(
      status('change-proposed', {
        lines: [
          fieldList(event.proposal.changedFields),
          `Received ${shortDate(event.proposal.receivedAt)}`,
        ].filter(Boolean),
        action: {
          label: 'Review',
          target: { collection: 'user-submissions', id: event.proposal.id },
        },
        deadline: event.proposal.receivedAt,
      }),
    )
  }

  // Not `denied`: the community voted it off the map, so adopting it is not the next step.
  if (stage === 'unverified' && !event.hasManager) {
    statuses.push(
      status('no-manager', {
        lines: regionNote(event),
        action: addRegionManager(event) ?? eventAction(event, 'Assign manager'),
        deadline: null,
      }),
    )
  }

  if (event.qualityOpenCount > 0) {
    const count = event.qualityOpenCount
    statuses.push(
      status('recommendations', {
        label: `${count} recommendation${count === 1 ? '' : 's'}`,
        lines: [
          event.recommendations?.length
            ? event.recommendations.join(', ')
            : `${count} thing${count === 1 ? '' : 's'} would make this listing easier to find`,
        ],
        action: eventAction(event, 'Improve listing'),
      }),
    )
  }

  if (event.unpublishedEditsAt) {
    statuses.push(
      status('unpublished-edits', {
        lines: [`Last edited ${shortDate(event.unpublishedEditsAt)}`],
        action: eventAction(event, 'Continue editing'),
      }),
    )
  }

  if (event.draft) {
    statuses.push(
      status('draft', {
        lines: [`Last edited ${shortDate(event.updatedAt)}`],
        action: eventAction(event, 'Continue editing'),
      }),
    )
  }

  if (stage === 'expired') {
    statuses.push(
      status('expired', {
        lines: [
          event.nextCheckAt ? `Deleted on ${shortDate(event.nextCheckAt)}` : 'Unpublished',
          ...regionNote(event),
        ],
        action: addRegionManager(event) ?? eventAction(event, 'Verify'),
        deadline: event.nextCheckAt ?? null,
      }),
    )
  }

  if (statuses.length === 0) {
    statuses.push(
      status('up-to-date', {
        lines: event.nextCheckAt ? [`Next check ${shortDate(event.nextCheckAt)}`] : [],
        action: null,
      }),
    )
  }

  return statuses
}

/**
 * What is wrong with a website's or app's map, said in a volunteer's terms (#1055): which
 * page and which check is the Install tab's to say, and the row links there.
 *
 * ⚠ **A missing map hides the other two from its first miss**, not the Install
 * tab's third: both were read off a pass that found the map.
 */
function serviceStatuses(row: Extract<OpenItemRow, { kind: 'service' }>): OpenItemStatus[] {
  const action = { label: 'Review', target: rowTarget(row) }

  // Admin-facing, unlike the rest: these are the admin's to follow up.
  if (row.notInstalled) {
    const detected = row.notInstalled === 'unconfirmed'
    return [
      status('not-installed', {
        lines: [
          detected ? 'Atlas detected, not yet confirmed' : 'Atlas not detected yet',
          `Added ${shortDate(row.addedAt)}`,
        ],
        action,
      }),
    ]
  }
  if (row.quietSince !== undefined) {
    const last = shortDate(row.quietSince)
    return [
      status('app-quiet', {
        lines: [`Last opened ${last}`],
        action,
        prompt: {
          before: `No one has opened the map in this app since ${last}. `,
          link: 'Review the install',
          after: '.',
        },
        promptLines: [],
      }),
    ]
  }
  const lines = [`Checked ${shortDate(row.checkedAt)}`]
  if (row.missingOn) {
    const prompt: ActionPrompt = {
      lead: { text: 'Check ', link: 'your site', href: row.missingOn },
      before: ', then ',
      link: 'review the install',
      after: row.releasedAt
        ? '. Until the map is back, we cannot send people from Google to your website. Contact us if you need help.'
        : row.owned
          ? ' so that we can keep sending people from Google to your website.'
          : '.',
    }
    return [status('map-not-found', { lines, action, prompt })]
  }
  // ⚠ The two tie on rank, so this push order picks the lead pill. It matches
  // the Install tab's `INSTALL_PROBLEMS`, and nothing enforces that.
  const statuses: OpenItemStatus[] = []
  if (row.tooSmall) {
    const box = formatEmbedBox(row.tooSmall)
    statuses.push(
      status('embed-too-small', {
        lines: [`${box} pixels — needs at least ${MIN_EMBED_BOX}`, ...lines],
        action,
        prompt: {
          before: `The map is ${box} pixels on your page. It needs at least ${MIN_EMBED_BOX} pixels. Check `,
          link: 'your site',
          href: row.tooSmall.page,
          after: '.',
        },
        promptLines: lines,
      }),
    )
  }
  if (row.searchProblem) {
    statuses.push(
      status('search-problem', {
        lines,
        action,
      }),
    )
  }
  // ⚠ Total, like `eventStatuses`: the loader emits no such row today, and a
  // caller reading `placing` would throw rather than show nothing.
  if (statuses.length === 0) statuses.push(status('up-to-date', { lines, action: null }))
  return statuses
}

/** The document a row is, which its title links to. */
export function rowTarget(row: OpenItemRow): OpenItemTarget {
  if (row.kind === 'event') return { collection: 'events', id: row.id }
  if (row.kind === 'service') return { collection: 'clients', id: row.id, view: 'install' }
  return { collection: 'user-submissions', id: row.id }
}

/**
 * A next step said as a sentence, for a surface with room for one.
 *
 * ⚠ **The digest draws it beside the status's lines**, so a fact goes in one or the other: a
 * sentence that says a line's fact leaves it out of `promptLines`.
 */
export interface ActionPrompt {
  /** A clause opening the sentence with a link of its own, to somewhere other than the CMS. */
  lead?: { href: string; link: string; text: string }
  /** Words ahead of the link: what is wrong, or what joins the lead to it. */
  before?: string
  link: string
  /** Where the link goes, when that is not the status's own target. */
  href?: string
  after: string
}

const PROMPTS: Partial<Record<OpenItemStatusKey, ActionPrompt>> = {
  overdue: { link: 'Verify this event', after: ' to keep it on the map.' },
  expired: { link: 'Verify this event', after: ' to put it back on the map before it is deleted.' },
  'change-proposed': { link: 'Review the proposed changes', after: ' and accept or reject them.' },
  'class-proposed': { link: 'Review the proposed event', after: ' and accept or reject it.' },
  'confirmed-spam-pending': {
    link: 'Review the sign-up',
    after: ' and confirm it as spam or release it.',
  },
  'delivery-failed': { link: 'Open the row', after: ' and send it again.' },
  'not-installed': { link: 'Review the install', after: ' and follow up with its managers.' },
  'search-problem': { link: 'Review the install', after: ' so that Google can read your map.' },
  'no-manager': { link: 'Assign a manager', after: ' so someone keeps this listing up to date.' },
  recommendations: { link: 'Improve the listing', after: ' so it is easier to find.' },
  'unpublished-edits': { link: 'Finish your edits', after: ' and publish them.' },
  draft: { link: 'Finish the draft', after: ' and publish it.' },
}

/** The sentence for a status's next step, or `null` when it has none. */
export function actionPrompt(status: OpenItemStatus): ActionPrompt | null {
  if (!status.action) return null
  if (status.prompt) return status.prompt
  if (status.action.target.collection === 'regions') {
    return { link: 'Add a region manager', after: ' so someone looks after this region.' }
  }
  return PROMPTS[status.key] ?? { link: status.action.label, after: '.' }
}

function rowStatuses(row: OpenItemRow, now: Date): OpenItemStatus[] {
  if (row.kind === 'event') return eventStatuses(row, now)
  if (row.kind === 'service') return serviceStatuses(row)
  const action = { label: 'Review', target: rowTarget(row) }
  const received = `Received ${shortDate(row.receivedAt)}`
  if (row.kind === 'proposal') {
    return [status('class-proposed', { lines: [received], action, deadline: row.receivedAt })]
  }
  if (row.kind === 'delivery-failed') {
    return [
      status('delivery-failed', {
        lines: [`This ${row.intake} was never delivered`, received],
        action: { label: 'Send again', target: rowTarget(row) },
        deadline: row.receivedAt,
      }),
    ]
  }
  return [
    status('confirmed-spam-pending', {
      lines: [row.reason.charAt(0).toUpperCase() + row.reason.slice(1), received],
      action,
      deadline: row.receivedAt,
    }),
  ]
}

/**
 * One row with every status it has, placed by the lowest rank — an event can
 * be two problems at once, and hiding one is how it never gets fixed.
 */
export function openItem(row: OpenItemRow, now: Date): OpenItem {
  const statuses = rowStatuses(row, now)

  const rank = Math.min(...statuses.map((s) => s.rank))
  const deadlines = statuses
    .filter((s) => s.rank === rank && s.deadline)
    .map((s) => s.deadline as string)
    .sort()
  return {
    row,
    statuses,
    placing: statuses.find((s) => s.rank === rank)!,
    rank,
    deadline: deadlines[0] ?? null,
    since:
      row.kind === 'event'
        ? row.createdAt
        : row.kind === 'service'
          ? row.notInstalled
            ? row.addedAt
            : (row.quietSince ?? row.checkedAt)
          : row.receivedAt,
    counts: statuses.some((s) => s.counts),
    filters: [...new Set(statuses.flatMap((s) => (s.filter === null ? [] : [s.filter])))],
  }
}

/**
 * Most urgent first: by rank, then the soonest deadline, then the longest wait.
 * A row with no deadline sorts after those with one at its rank.
 */
export function sortOpenItems(items: OpenItem[]): OpenItem[] {
  return [...items].sort(
    (a, b) =>
      a.rank - b.rank ||
      (a.deadline ?? '￿').localeCompare(b.deadline ?? '￿') ||
      a.since.localeCompare(b.since),
  )
}

export interface OverviewProgress {
  /** Rows that count against progress — "N to go". */
  open: number
  total: number
  /** Whole per cent, 100 when there is nothing to do. */
  percent: number
  /** The meter's line on the home. */
  label: string
}

/**
 * How much of the scope is on track.
 *
 * ⚠ **`total` is not the row count**: it is the scope's unfinished events plus
 * new-class proposals, so a change proposal counts on the event it changes.
 */
export function overviewProgress(open: number, total: number): OverviewProgress {
  const percent = total > 0 ? Math.round(((total - open) / total) * 100) : 100
  return { open, total, percent, label: `${percent}% on track · ${open} to go` }
}
