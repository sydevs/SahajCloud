/** The open-items list, for one role — built once for the three homes and the digest. */

import type { FlattenedField, PayloadRequest, Where } from 'payload'

import { TYPE_LABELS } from '@/collections/UserSubmissions/fields'
import { submissionRoutingRegionId } from '@/collections/UserSubmissions/lifecycle/mergeProposal'
import { labelForPath } from '@/collections/UserSubmissions/lifecycle/proposedChanges'
import { OPEN_REVIEW_STATUSES, VERDICT_LABELS } from '@/collections/UserSubmissions/statuses'
import { readSubmissionValue } from '@/collections/UserSubmissions/submissionData'
import {
  getNamedRegionTree,
  getRegionManagers,
  type NamedRegionTree,
  type RegionTree,
} from '@/lib/atlas/regionTree'
import { mapSite } from '@/lib/clients/mapSite'
import {
  hasSearchListings,
  isQuiet,
  ownedHost,
  primaryPageUrl,
  reportedMountsFor,
  setupPageRecord,
  verifiedPageUrl,
} from '@/lib/clients/site'
import { formatTimeOfDay, formatWeekdayDate } from '@/lib/datetime'
import { buildEventQualityReport } from '@/lib/eventQuality'
import { resolveTitleTemplates } from '@/lib/eventTitle/autoTitle'
import { listingProgressFromReport } from '@/lib/notifications/listingProgress'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'
import { relationId } from '@/lib/utilities/relationId'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'
import type { Event } from '@/payload-types'

import { failedDeliveriesWhere } from './deliveryFailures'
import { SPAM_SIGNUPS } from './refusals'
import { type OverviewArgs, type OverviewScope, scopeRegionIds } from './scope'
import {
  isProgramStage,
  openItem,
  type OpenItem,
  type OpenItemEvent,
  type OpenItemRow,
  overviewProgress,
  type OverviewProgress,
  OVERDUE_QUERY_STAGES,
  sortOpenItems,
} from './status'

/** A ceiling on reads nothing else bounds, so one pathological scope cannot load a table. */
const LIST_READ_LIMIT = 500

/** What a scope beyond the event's own manager lists: escalated or worse, or unadopted. */
const LISTED_STAGES = [...OVERDUE_QUERY_STAGES, 'unverified'] as const

const EVENT_SELECT = {
  title: true,
  verificationStage: true,
  _status: true,
  createdAt: true,
  updatedAt: true,
  nextCheckAt: true,
  qualityOpenCount: true,
  manager: true,
  region: true,
  address: { city: true },
  schedule: {
    firstDate: true,
    firstDate_tz: true,
    lastDate: true,
    recurrenceType: true,
    interval: true,
    weekdays: true,
    monthlyMode: true,
    monthDay: true,
    weekNumber: true,
    weekdayOfMonth: true,
  },
} as const

/** The columns the listing-quality report reads. */
const QUALITY_SELECT = {
  title: true,
  _status: true,
  deletedAt: true,
  verificationStage: true,
  description: true,
  images: true,
  website: true,
  onlineUrl: true,
  contactPhone: true,
  contactEmail: true,
  address: true,
  schedule: true,
  languages: true,
} as const

export interface OpenItemsResult {
  items: OpenItem[]
  /** `null` for an admin, whose list has no denominator. */
  progress: null | OverviewProgress
}

const WEEKDAYS: Record<string, string> = {
  MO: 'Monday',
  TU: 'Tuesday',
  WE: 'Wednesday',
  TH: 'Thursday',
  FR: 'Friday',
  SA: 'Saturday',
  SU: 'Sunday',
}
const NTH: Record<string, string> = { '1': '1st', '2': '2nd', '3': '3rd', '4': '4th', '-1': 'Last' }

/** "Tuesdays", "Alternate Tuesdays", "Last Friday monthly" — the cadence in as few words as reads. */
function cadence(schedule: NonNullable<Event['schedule']>, start: Date, zone: string): string {
  const interval = schedule.interval && schedule.interval > 1 ? schedule.interval : 1
  const days = (schedule.weekdays ?? []).map((code) => `${WEEKDAYS[code] ?? code}s`)
  switch (schedule.recurrenceType) {
    case 'DAILY':
      return interval > 1 ? `Every ${interval} days` : 'Daily'
    case 'WEEKLY': {
      const list = days.join(' & ')
      if (interval === 2) return `Alternate ${list}`
      return interval > 2 ? `Every ${interval} weeks, ${list}` : list
    }
    case 'MONTHLY':
      if (schedule.monthlyMode === 'weekday' && schedule.weekdayOfMonth) {
        return `${NTH[String(schedule.weekNumber)] ?? ''} ${WEEKDAYS[schedule.weekdayOfMonth]} monthly`.trim()
      }
      return schedule.monthDay ? `Day ${schedule.monthDay} monthly` : 'Monthly'
    default:
      return formatWeekdayDate(start, zone)
  }
}

/**
 * "7:00 PM, Tuesdays, Vancouver" — when and where an event meets, short enough
 * to sit under its title. Manager-facing, so English, in the event's own zone.
 */
function eventSubtitle(schedule: Event['schedule'], place: null | string): string {
  const zone: string = schedule?.firstDate_tz || 'UTC'
  const start = schedule?.firstDate ? new Date(schedule.firstDate) : null
  const when =
    start && !Number.isNaN(start.getTime())
      ? [formatTimeOfDay(start, zone), cadence(schedule!, start, zone)]
      : []
  return [...when, place].filter(Boolean).join(', ')
}

/** The city an event sits in: its region's, or the city above a venue, else its address's. */
function placeOf(
  doc: { address?: { city?: null | string } | null; region?: unknown },
  tree: NamedRegionTree,
): null | string {
  const regionId = relationId(doc.region)
  if (regionId !== null) {
    const id =
      tree.levelById.get(regionId) === 'venue'
        ? (tree.chainById.get(regionId)?.at(-2) ?? regionId)
        : regionId
    const name = tree.nameById.get(id)?.trim()
    if (name) return name
  }
  return doc.address?.city?.trim() || null
}

/** The top-level fields a change proposal touches, in the Events config's own wording. */
function changedFields(proposed: unknown, fields: FlattenedField[]): string[] {
  if (typeof proposed !== 'object' || proposed === null || Array.isArray(proposed)) return []
  return Object.keys(proposed).map((key) => labelForPath([key], fields))
}

/** The regions nobody manages, at any level above them. */
function regionsWithNoManagerAbove(
  tree: RegionTree,
  managersById: Map<number, number[]>,
): Set<number> {
  const unmanaged = new Set<number>()
  for (const [id, chain] of tree.chainById) {
    if (!chain.some((link) => managersById.get(link)?.length)) unmanaged.add(id)
  }
  return unmanaged
}

/**
 * The open proposals that reach nobody but an admin, mirroring `deliverProposal`'s
 * routing: a new class routed nowhere or under no manager, or a change to an
 * unadopted listing in such a region.
 */
function adminProposalsWhere(unmanaged: number[]): Where {
  const unset = (path: string): Where => ({ [path]: { exists: false } })
  const unmanagedOr = (path: string): Where =>
    unmanaged.length ? { or: [unset(path), { [path]: { in: unmanaged } }] } : unset(path)
  const newClass: Where[] = [{ and: [unset('region'), unmanagedOr('routingRegion')] }]
  if (unmanaged.length) newClass.push({ region: { in: unmanaged } })
  return {
    or: [
      { and: [unset('event'), { or: newClass }] },
      { and: [{ event: { exists: true } }, unset('event.manager'), unmanagedOr('event.region')] },
    ],
  }
}

/** Memoized, because the digest asks once per manager per role. */
function loadOpenProposals(req: PayloadRequest, adminUnmanaged?: number[]) {
  const where: Where = {
    and: [
      { type: { equals: 'proposal' } },
      { status: { in: [...OPEN_REVIEW_STATUSES] } },
      ...(adminUnmanaged ? [adminProposalsWhere(adminUnmanaged)] : []),
    ],
  }
  return memoizeOnRequest(
    req,
    `atlasOverview:openProposals${adminUnmanaged ? ':admin' : ''}`,
    async () =>
      (
        await req.payload.find({
          collection: 'user-submissions',
          where,
          depth: 0,
          pagination: false,
          overrideAccess: true,
          req: localeIsolatedReq(req),
          select: {
            createdAt: true,
            event: true,
            proposed: true,
            region: true,
            routingRegion: true,
            submissionData: true,
          },
        })
      ).docs,
  )
}

/**
 * The newest rows a predicate holds, for one of the admin's two submission lists.
 *
 * ⚠ **Bounded, and `pagination: false`.** Nothing caps how many rows one spam wave or one
 * provider outage leaves, and an admin's home is no place for an unbounded read — but
 * nothing reads `totalDocs`, and the paginated form pays a `countDistinct` to produce it.
 */
async function readSubmissions<T extends SubmissionSelect>(
  req: PayloadRequest,
  where: Where,
  select: T,
) {
  const { docs } = await req.payload.find({
    collection: 'user-submissions',
    where,
    depth: 0,
    limit: LIST_READ_LIMIT,
    pagination: false,
    sort: '-createdAt',
    overrideAccess: true,
    req: localeIsolatedReq(req),
    select: { createdAt: true, ...select },
  })
  return docs
}

type SubmissionSelect = Partial<Record<'screeningResult' | 'submissionData' | 'type', true>>

/** The sign-ups the spam check refused, newest first. */
function loadRefusals(req: PayloadRequest): Promise<OpenItemRow[]> {
  return memoizeOnRequest(req, 'atlasOverview:refusals', async () =>
    (
      await readSubmissions(
        req,
        { and: SPAM_SIGNUPS },
        { screeningResult: true, submissionData: true },
      )
    ).map((doc) => {
      const verdict = doc.screeningResult?.verdict
      return {
        kind: 'refusal' as const,
        id: doc.id,
        title: readSubmissionValue(doc.submissionData, 'name')?.trim() || 'A refused sign-up',
        reason:
          verdict && verdict in VERDICT_LABELS ? VERDICT_LABELS[verdict] : 'refused by screening',
        receivedAt: doc.createdAt,
      }
    }),
  )
}

/**
 * The intakes whose delivery failed, newest first (#1120 decision 2).
 *
 * Memoized like every other loader here: the nightly digest runs its whole
 * loop on one request, so an un-memoized read repeats once per admin.
 */
function loadFailedDeliveries(req: PayloadRequest): Promise<OpenItemRow[]> {
  return memoizeOnRequest(req, 'atlasOverview:failedDeliveries', async () =>
    (
      await readSubmissions(req, await failedDeliveriesWhere(req), {
        submissionData: true,
        type: true,
      })
    ).map((doc) => ({
      kind: 'delivery-failed' as const,
      id: doc.id,
      title: readSubmissionValue(doc.submissionData, 'name')?.trim() || TYPE_LABELS[doc.type],
      // Lower-cased for the line it lands in: "This registration was never
      // delivered". The label itself is Title Case, for a column heading.
      intake: TYPE_LABELS[doc.type].toLowerCase(),
      receivedAt: doc.createdAt,
    })),
  )
}

/**
 * The websites whose map is missing or whose last SEO checks failed, and the apps whose map has
 * gone quiet: a service scope's own, or every one for an admin (#1055), read off the stored record.
 * An admin's list also holds every website no check has confirmed or missed yet, and every app that
 * never opened its map; a manager's digest leaves those out to the Install tab.
 */
async function readServiceRows(
  args: OverviewArgs & { scope: Extract<OverviewScope, { role: 'admin' | 'service' }> },
): Promise<OpenItemRow[]> {
  const { now, req, scope } = args
  const { docs } = await req.payload.find({
    collection: 'clients',
    where: {
      and: [
        { roles: { contains: 'sahaj-atlas-client' } },
        { enabled: { equals: true } },
        ...(scope.role === 'service' ? [{ managers: { in: [scope.managerId] } }] : []),
      ],
    },
    depth: 0,
    limit: LIST_READ_LIMIT,
    pagination: false,
    sort: 'label',
    overrideAccess: args.overrideAccess,
    req: localeIsolatedReq(req),
    select: {
      type: true,
      label: true,
      createdAt: true,
      updatedAt: true,
      enabled: true,
      site: { domain: true, page: true, track: true },
      canonical: { owned: true, pages: true },
      embedMetadata: true,
    },
  })
  return docs.flatMap((doc): OpenItemRow[] => {
    const head = {
      kind: 'service',
      id: doc.id,
      title: doc.label?.trim() || 'Untitled website or app',
    } as const
    const [opened] = reportedMountsFor(doc.embedMetadata, mapSite(doc))
    // Opening it is all there is to an app: no check can load a map that only runs inside one.
    if (doc.type === 'app' && opened) {
      const { lastSeen } = opened.record
      return isQuiet(lastSeen, now) ? [{ ...head, notInstalled: null, quietSince: lastSeen }] : []
    }
    const verification = setupPageRecord(doc)
    // Only a website with a page is checked, so only one can have missed.
    const missingOn = verification?.failureCount ? primaryPageUrl(doc.site) : null
    // ⚠ A page never confirmed but already missed by a check stays "Map not
    // found" (`!missingOn`): that install started, and the miss says why.
    if (scope.role === 'admin' && !missingOn && !verification?.verified) {
      return [
        {
          ...head,
          notInstalled: opened ? 'unconfirmed' : 'not-detected',
          addedAt: doc.createdAt,
        },
      ]
    }
    const seo = verification?.seo
    // No track yet means the install is unfinished, which is not a problem to report.
    // ⚠ A track with no search listings is never a search problem either, whatever the
    // snapshot holds, as on the Install tab (`installModel.ts`).
    const searchProblem =
      Boolean(doc.site?.track) &&
      hasSearchListings(doc.site?.track) &&
      (seo?.results ?? []).some((result) => result.status === 'fail')
    const verified = verification?.verified
    const tooSmall = verified?.tooSmall
      ? { ...verified.tooSmall, page: verifiedPageUrl(verified) }
      : null
    if (!missingOn && !searchProblem && !tooSmall) return []
    // ⚠ The date behind the status that places the row, by the push order in
    // `serviceStatuses`. A skipped SEO run keeps its old `seo.at`, which would
    // date a box measured tonight months back.
    const checkedAt = missingOn ? verification?.attempts[0]?.at : tooSmall ? verified?.at : seo?.at
    return [
      {
        ...head,
        notInstalled: null,
        checkedAt: checkedAt ?? doc.updatedAt,
        missingOn,
        owned: ownedHost(doc) !== null,
        releasedAt: verification?.releasedAt ?? null,
        searchProblem,
        tooSmall,
      },
    ]
  })
}

/** An admin's are the same for every admin, and the digest asks once per admin. */
const loadAdminServiceRows = (args: OverviewArgs & { scope: { role: 'admin' } }) =>
  memoizeOnRequest(args.req, `atlasOverview:adminServices:${args.overrideAccess}`, () =>
    readServiceRows(args),
  )

/** A scope's own events: every one a program manages, a region's inside `?region=` when it names one. */
function ownEventsWhere(scope: OverviewScope, regionIds: null | Set<number>): Where[] {
  if (scope.role === 'program') return [{ manager: { equals: scope.managerId } }]
  if (scope.role !== 'region' || scope.managerId === null) return []
  const own: Where = { manager: { equals: scope.managerId } }
  if (scope.regionId === undefined) return [own]
  return regionIds?.size ? [{ and: [own, { region: { in: [...regionIds] } }] }] : []
}

/** The events one scope lists, or `null` for none. */
function scopedEventsWhere(
  scope: OverviewScope,
  regionIds: null | Set<number>,
  unmanaged: Set<number>,
): null | Where {
  const listedIn = (ids: number[]): Where[] =>
    ids.length
      ? [{ and: [{ region: { in: ids } }, { verificationStage: { in: [...LISTED_STAGES] } }] }]
      : []
  // ⚠ An admin sees only what nobody below them covers.
  const or: Where[] =
    scope.role === 'admin'
      ? listedIn([...unmanaged])
      : [...ownEventsWhere(scope, regionIds), ...listedIn([...(regionIds ?? [])])]
  if (!or.length) return null
  return or.length === 1 ? or[0]! : { or }
}

/**
 * A region scope's unfinished events, quiet ones included: its list holds only
 * what needs a hand, but progress is measured against everything it covers.
 */
async function countRegionPrograms(
  args: OverviewArgs,
  regionIds: null | Set<number>,
): Promise<number> {
  const { req, scope } = args
  if (scope.role !== 'region') return 0
  const covers: Where[] = [
    ...(regionIds?.size ? [{ region: { in: [...regionIds] } }] : []),
    ...ownEventsWhere(scope, regionIds),
  ]
  if (!covers.length) return 0
  const { totalDocs } = await req.payload.count({
    collection: 'events',
    where: { and: [{ verificationStage: { not_equals: 'finished' } }, { or: covers }] },
    overrideAccess: args.overrideAccess,
    req: localeIsolatedReq(req),
  })
  return totalDocs
}

/**
 * When each of the reader's own public classes was last edited without publishing, by id.
 *
 * ⚠ A read of its own: the rows come from the live class, which knows nothing of its newer draft.
 */
async function unpublishedEdits(
  args: OverviewArgs,
  regionIds: null | Set<number>,
): Promise<Map<number, string>> {
  const { req, scope } = args
  const own = ownEventsWhere(scope, regionIds)
  if (!own.length) return new Map()
  const { docs } = await req.payload.find({
    collection: 'events',
    where: {
      and: [...own, { _status: { equals: 'draft' } }, { publicStatus: { equals: 'public' } }],
    },
    depth: 0,
    draft: true,
    pagination: false,
    overrideAccess: args.overrideAccess,
    req: localeIsolatedReq(req),
    select: { updatedAt: true },
  })
  return new Map(docs.map((doc) => [doc.id, doc.updatedAt]))
}

/**
 * Every row one role sees, already ordered.
 *
 * ⚠ **A change proposal is a status on the event it changes, never a row**, or
 * "N to go" could exceed the denominator it is measured against.
 */
export async function loadOpenItems(args: OverviewArgs): Promise<OpenItemsResult> {
  const { now, req, scope } = args
  // A service manager's list is their websites and apps alone: no events, no region tree.
  if (scope.role === 'service') {
    const rows = await readServiceRows({ ...args, scope })
    return { items: sortOpenItems(rows.map((row) => openItem(row, now))), progress: null }
  }

  const tree = await getNamedRegionTree(req)
  const regionIds = await scopeRegionIds(req, scope, tree)
  const unmanaged =
    scope.role === 'admin'
      ? regionsWithNoManagerAbove(tree, await getRegionManagers(req))
      : new Set<number>()

  const readEvents = async (where: Where) =>
    (
      await req.payload.find({
        collection: 'events',
        where,
        depth: 0,
        pagination: false,
        overrideAccess: args.overrideAccess,
        req: localeIsolatedReq(req),
        select: EVENT_SELECT,
      })
    ).docs

  const eventsWhere = scopedEventsWhere(scope, regionIds, unmanaged)
  const [events, editedAt, proposals] = await Promise.all([
    eventsWhere ? readEvents(eventsWhere) : [],
    unpublishedEdits(args, regionIds),
    loadOpenProposals(req, scope.role === 'admin' ? [...unmanaged] : undefined),
  ])

  const eventFields = req.payload.collections.events?.config.flattenedFields ?? []
  const byId = new Map(events.map((doc) => [doc.id, doc]))
  const changeByEvent = new Map<number, OpenItemEvent['proposal']>()
  const standalone: OpenItemRow[] = []
  const extraEventIds: number[] = []

  for (const proposal of proposals) {
    const eventId = relationId(proposal.event)
    let mine = true
    if (scope.role === 'program') {
      // A new class is nobody's program yet.
      mine = eventId !== null && byId.has(eventId)
    } else if (scope.role === 'region') {
      // Only what no program manager holds: a new class routed into the scope,
      // or a change to an unadopted listing in it. ⚠ A change proposal carries
      // no region of its own, so its event decides (`resolveProposalRegion`).
      if (eventId === null) {
        const routingRegion = submissionRoutingRegionId(proposal)
        mine = routingRegion !== null && (regionIds?.has(routingRegion) ?? true)
      } else {
        mine = byId.has(eventId) && relationId(byId.get(eventId)!.manager) === null
      }
    }
    if (!mine) continue

    if (eventId === null) {
      standalone.push({
        kind: 'proposal',
        id: proposal.id,
        title: readSubmissionValue(proposal.submissionData, 'name')?.trim() || 'A proposed event',
        receivedAt: proposal.createdAt,
      })
      continue
    }
    changeByEvent.set(eventId, {
      changedFields: changedFields(proposal.proposed, eventFields),
      id: proposal.id,
      receivedAt: proposal.createdAt,
    })
    if (!byId.has(eventId)) extraEventIds.push(eventId)
  }

  // An admin's proposal can name an event their own list does not hold.
  if (extraEventIds.length) {
    for (const doc of await readEvents({ id: { in: extraEventIds } })) byId.set(doc.id, doc)
  }

  const rows: OpenItemRow[] = [...standalone]
  for (const doc of byId.values()) {
    const regionId = relationId(doc.region)
    // A program scope reads nothing but the manager's own events.
    const own =
      scope.role === 'program' ||
      (scope.role === 'region' &&
        scope.managerId !== null &&
        relationId(doc.manager) === scope.managerId)
    rows.push({
      kind: 'event',
      id: doc.id,
      title: doc.title?.trim() || 'Untitled event',
      verificationStage: doc.verificationStage,
      draft: doc._status === 'draft',
      unpublishedEditsAt: editedAt.get(doc.id) ?? null,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
      nextCheckAt: doc.nextCheckAt ?? null,
      scheduleEnd: doc.schedule?.lastDate ?? null,
      timing: eventSubtitle(doc.schedule as Event['schedule'], placeOf(doc, tree)),
      hasManager: relationId(doc.manager) !== null,
      // A region manager sees recommendations on their own events only.
      qualityOpenCount: scope.role !== 'region' || own ? (doc.qualityOpenCount ?? 0) : 0,
      proposal: changeByEvent.get(doc.id) ?? null,
      ...(regionId !== null && unmanaged.has(regionId) && { unmanagedRegionId: regionId }),
      ownEvent: own,
    })
  }

  if (scope.role === 'admin') {
    const [refusals, undelivered, services] = await Promise.all([
      loadRefusals(req),
      loadFailedDeliveries(req),
      loadAdminServiceRows({ ...args, scope }),
    ])
    rows.push(...refusals, ...undelivered, ...services)
  }

  const items = sortOpenItems(rows.map((row) => openItem(row, now)))
  const programs =
    scope.role === 'region'
      ? await countRegionPrograms(args, regionIds)
      : [...byId.values()].filter((doc) => isProgramStage(doc.verificationStage)).length
  const total = programs + standalone.length

  return {
    items,
    progress:
      scope.role === 'admin'
        ? null
        : overviewProgress(items.filter((item) => item.counts).length, total),
  }
}

/**
 * The failed listing-quality checks' labels, for one page's rows.
 *
 * ⚠ **Paid for the page alone** — the report needs the whole event, and reading
 * that for a subtree to render fifty rows is the #609 N+1 by another route.
 */
export async function withRecommendations(
  req: PayloadRequest,
  items: OpenItem[],
  now: Date,
): Promise<OpenItem[]> {
  const ids = items
    .filter((item) => item.row.kind === 'event' && item.row.qualityOpenCount > 0)
    .map((item) => item.row.id)
  if (!ids.length) return items

  const [templates, events] = await Promise.all([
    resolveTitleTemplates(req),
    req.payload.find({
      collection: 'events',
      where: { id: { in: ids } },
      depth: 0,
      draft: true,
      limit: LIST_READ_LIMIT,
      overrideAccess: true,
      req: localeIsolatedReq(req),
      select: QUALITY_SELECT,
    }),
  ])

  const labelsById = new Map<number, string[]>()
  for (const event of events.docs) {
    const labels = listingProgressFromReport(
      buildEventQualityReport(event, { now, templates }),
    )?.open.map((suggestion) => suggestion.label)
    if (labels) labelsById.set(event.id, labels)
  }

  return items.map((item) => {
    if (item.row.kind !== 'event') return item
    const labels = labelsById.get(item.row.id)
    if (!labels?.length) return item
    return openItem({ ...item.row, recommendations: labels }, now)
  })
}
