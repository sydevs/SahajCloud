import type { PayloadRequest } from 'payload'

import type {
  DigestEmailProps,
  DigestTileBlock,
  ItemTableRow,
  StatusPillStyle,
} from '@/emails/DigestEmail'
import { failedDeliveries, failedDeliveriesPath } from '@/lib/atlasOverview/deliveryFailures'
import { changeLabel } from '@/lib/atlasOverview/filters'
import { loadOpenItems } from '@/lib/atlasOverview/openItems'
import { SPAM_SIGNUPS_PATH, spamSignups } from '@/lib/atlasOverview/refusals'
import type { OverviewScope } from '@/lib/atlasOverview/scope'
import { loadStatistics, type StatTile } from '@/lib/atlasOverview/statistics'
import { actionPrompt, type OpenItem, type OpenItemStatus } from '@/lib/atlasOverview/status'
import { formatLongDate, formatMonth } from '@/lib/datetime'
import type { ManagerRole } from '@/lib/notifications/managerRoles'
import {
  isSummaryFrequency,
  type NotificationKey,
  notificationFrequency,
  notificationTypesFor,
  type SummaryFrequency,
} from '@/lib/notifications/preferences'
import { adminDocUrl, adminUrl } from '@/lib/utilities/adminUrl'
import type { Manager } from '@/payload-types'

import { registrationGroups } from './registrations'

const DAY_MS = 24 * 60 * 60 * 1000

/** Midnight UTC, `days` before the day `now` falls on. */
const dayStart = (now: Date, days = 0): Date =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - days))

/**
 * When each pace's current period began, and how far back its window reaches with no watermark.
 *
 * ⚠ **One schedule, three paces**, decided from the same 07:00 UTC run: three schedules
 * would send a Weekly manager two emails on a Monday the 1st. Both anchors are absolute —
 * Monday, and the 1st — never "seven days since the last one", which drifts on a missed run.
 */
// ⚠ **Keyed by `SummaryFrequency`**, so a fourth cadence fails `tsc` here rather than
// leaving every manager who picks it unmailed. `Immediate`, `Never` and a retired pace are
// in no row, so are never due.
const PACES: Record<SummaryFrequency, { days: number; start(now: Date): Date }> = {
  Daily: { days: 1, start: (now) => dayStart(now) },
  Weekly: { days: 7, start: (now) => dayStart(now, (now.getUTCDay() + 6) % 7) },
  Monthly: { days: 30, start: (now) => dayStart(now, now.getUTCDate() - 1) },
}

const paceOf = (frequency: string) => (isSummaryFrequency(frequency) ? PACES[frequency] : null)

/**
 * A stored watermark as a date, `null` where there is none or it cannot be read.
 *
 * ⚠ **The one place the column is parsed.** Two readers deciding separately disagreed about
 * a mark neither could read — `isDue` saw `NaN < start` and never sent the section again,
 * while `windowStart` clamped and would have. No validator guards a JSON column.
 */
export function readMark(watermark: null | string | undefined): Date | null {
  if (!watermark) return null
  const at = new Date(watermark)
  return Number.isNaN(at.getTime()) ? null : at
}

/**
 * Whether a section still owes this period's send: nothing since the period began, or ever.
 *
 * ⚠ **Not "is today the anchor".** A send the daily budget held back or the mail provider
 * refused stays due the next morning, where an anchor test drops it for a month. It is also
 * what stops a retry or a second run re-sending.
 */
export function isDue(frequency: string, now: Date, watermark: Date | null): boolean {
  const start = paceOf(frequency)?.start(now)
  return start !== undefined && (!watermark || watermark < start)
}

/**
 * The start of a pace's window: the watermark, or one period back when there is
 * none or it is more than two periods old.
 *
 * ⚠ **The watermark is trusted inside two periods, counted in days**: a run
 * starting milliseconds later than the last would otherwise drop a day after
 * one missed send. Only a section turned back on after months is cut to one
 * period, or it would carry half a year of "new".
 */
export function windowStart(watermark: Date | null, frequency: string, runStart: Date): Date {
  const days = paceOf(frequency)?.days ?? 1
  return watermark && watermark >= dayStart(runStart, 2 * days)
    ? watermark
    : new Date(runStart.getTime() - days * DAY_MS)
}

/** A section's own watermark, read through the one parse above. */
const markOf = (manager: Manager, role: ManagerRole, key: NotificationKey): Date | null =>
  readMark(manager.digestWatermarks?.[role]?.[key])

/**
 * Which of a role's sections owe a send this morning, and whether every one is Monthly —
 * the ones `SendDigests` queues behind everybody's news.
 *
 * ⚠ **Dueness is decided here, before anything is queried**, so a role with news and a due
 * month builds one email rather than one per pace.
 */
export function dueSections(args: { manager: Manager; role: ManagerRole; runStart: Date }): {
  keys: NotificationKey[]
  monthOnly: boolean
} {
  const { manager, role, runStart } = args
  const prefs = manager.notificationPreferences
  const monthly = (key: NotificationKey) => notificationFrequency(prefs, key) === 'Monthly'
  // Only a row this hat is shown: a service's managers set no Statistics pace, so the
  // default must not send them one.
  const keys = notificationTypesFor([role])
    .map((type) => type.key)
    .filter((key) => isDue(notificationFrequency(prefs, key), runStart, markOf(manager, role, key)))
  return { keys, monthOnly: keys.length > 0 && keys.every(monthly) }
}

/**
 * What each role is called in a digest's heading and subject, and why its email
 * reaches its reader — the `reason` finishing "You’re getting this because…".
 *
 * One entry per role, so a new role cannot be half-added.
 */
const ROLES: Record<ManagerRole, { heading: string; reason: string }> = {
  program: {
    heading: 'Your events',
    reason: 'you’re the contact person for classes on Sahaj Atlas',
  },
  region: { heading: 'Your regions', reason: 'you’re a region manager on Sahaj Atlas' },
  service: {
    heading: 'Your websites and apps',
    reason: 'you look after the Sahaj Atlas class map on a website or in an app',
  },
  admin: { heading: 'Sahaj Atlas', reason: 'you’re a Sahaj Atlas administrator' },
}

/** One role's email, plus what the run needs to record afterwards. */
export interface BuiltDigest {
  /** Preference keys whose watermark this send advances. */
  advance: string[]
  /**
   * `null` when nothing was due or nothing had anything to say.
   *
   * ⚠ **A null email still advances its watermarks**, or a quiet or muted
   * section would arrive as everything since the last send (#1052).
   */
  email: DigestEmailProps | null
  /** Sections whose own query threw, counted and left out. */
  failed: number
}

/** Pills a home draws that an email must still draw as something. */
function pillFor(status: OpenItemStatus): StatusPillStyle {
  if (status.pill === 'error' || status.pill === 'warning' || status.pill === 'success') {
    return status.pill
  }
  // `check` and `always-white` are a tick and a bordered pill in the panel,
  // neither of which an email client can be relied on to draw — grey is what
  // both degrade to.
  return 'light-gray'
}

/** An open item as the email lists it, worded as the dashboard words it. */
export function toEmailRow(item: OpenItem): ItemTableRow {
  const { placing } = item
  const prompt = actionPrompt(placing)
  return {
    action:
      placing.action && prompt
        ? {
            href: adminDocUrl(
              placing.action.target.collection,
              placing.action.target.id,
              placing.action.target.view,
            ),
            ...prompt,
          }
        : null,
    lines: placing.promptLines ?? placing.lines,
    statuses: item.statuses.map((status) => ({ pillStyle: pillFor(status), text: status.label })),
    subtitle: item.row.kind === 'event' ? item.row.timing || undefined : undefined,
    title: item.row.title,
  }
}

const tileText = (tile: StatTile) => ({
  change: tile.change === null ? null : changeLabel(tile.change),
  label: tile.label,
  of: tile.of === undefined ? null : String(tile.of),
  value: String(tile.value),
})

/** A proposal or refusal that arrived inside the window, for a "new since" section. */
function arrivedSince(item: OpenItem, since: Date): boolean {
  if (item.row.kind === 'service') return false
  const at = item.row.kind === 'event' ? item.row.proposal?.receivedAt : item.row.receivedAt
  return at !== undefined && at !== null && new Date(at) > since
}

/**
 * An admin's closing lines: sign-ups filed as spam in the last week, and deliveries that
 * never went out.
 *
 * Each is a count with a link rather than a row per item — neither is work for the person
 * reading, and the open-items list above already carries both one by one.
 */
async function closingNotesFor(
  req: PayloadRequest,
  now: Date,
): Promise<{ href: string; text: string }[]> {
  const [spam, undelivered] = await Promise.all([
    spamSignups({ now, overrideAccess: true, req }),
    failedDeliveries({ overrideAccess: true, req }),
  ])
  const notes: { href: string; text: string }[] = []
  if (spam) notes.push({ href: adminUrl(SPAM_SIGNUPS_PATH), text: spam.text })
  if (undelivered) {
    notes.push({ href: adminUrl(await failedDeliveriesPath(req)), text: undelivered.text })
  }
  return notes
}

/**
 * Build one manager's email for one role, holding only what is due.
 *
 * ⚠ **A section that throws is counted and left out**, never allowed to empty the email: a
 * manager whose statistics query fails should still get their open items. The count rides
 * out in the run's output, so a silently degraded email is visible in the job row.
 *
 * ⚠ **Open items is one list, however many paces contribute to it.** At the `open_items`
 * pace it is the whole list; at `new_proposals` the proposals since that key's own watermark
 * join it, and for an admin the refused sign-ups do the same. Three sections would mean one
 * listing appearing twice in one email, under two headings.
 */
export async function buildDigest(args: {
  manager: Manager
  req: PayloadRequest
  role: ManagerRole
  runStart: Date
}): Promise<BuiltDigest> {
  const { manager, req, role, runStart } = args
  const prefs = manager.notificationPreferences
  const keys = new Set(dueSections({ manager, role, runStart }).keys)
  const due = (key: NotificationKey) => keys.has(key)
  /** A section's "new since" bound: its watermark, or one period back. */
  const since = (key: NotificationKey) =>
    windowStart(markOf(manager, role, key), notificationFrequency(prefs, key), runStart)

  const scope: OverviewScope = role === 'admin' ? { role } : { managerId: manager.id, role }
  const advance: string[] = []
  const parts: string[] = []
  let failed = 0

  /**
   * ⚠ **One wrapper, because `failed` rides out in the task's output.** A
   * per-section catch is one copy-paste from a green job row over an email
   * silently short a section.
   */
  const section = async (name: string, run: () => Promise<void>): Promise<void> => {
    try {
      await run()
    } catch (error) {
      failed += 1
      req.payload.logger.warn({
        error: error instanceof Error ? error.message : String(error),
        managerId: manager.id,
        msg: `SendDigests: ${name} section failed — left out`,
        role,
      })
    }
  }

  const statistics: DigestTileBlock[] = []
  if (due('statistics')) {
    await section('statistics', async () => {
      const stats = await loadStatistics({ now: runStart, overrideAccess: true, req, scope })
      if (stats.health.length) {
        statistics.push({ heading: 'Verification health', tiles: stats.health.map(tileText) })
      }
      // No Most registered in email: a tile naming one listing is a thing to
      // click, and this is the one surface where clicking costs a page load.
      statistics.push({ heading: 'Statistics', tiles: stats.analytics.map(tileText) })
      advance.push('statistics')
      parts.push(`${formatMonth(runStart)} statistics`)
    })
  }

  let openItems: DigestEmailProps['openItems']
  let closingNotes: DigestEmailProps['closingNotes'] = null
  const wholeList = due('open_items')
  const newProposals = due('new_proposals')
  const newRefusals = due('refused_signups')

  if (wholeList || newProposals || newRefusals) {
    await section('open items', async () => {
      const result = await loadOpenItems({ now: runStart, overrideAccess: true, req, scope })
      const items = result.items.filter((item) => {
        // A region email leaves out the manager's own listings: those are the
        // program email's, and one manager holding both roles would otherwise
        // read every one of them twice.
        if (role === 'region' && item.row.kind === 'event' && item.row.ownEvent) return false
        if (wholeList) return true
        if (newProposals && arrivedSince(item, since('new_proposals'))) return true
        return Boolean(
          newRefusals &&
          item.row.kind === 'refusal' &&
          arrivedSince(item, since('refused_signups')),
        )
      })

      if (items.length) {
        openItems = { rows: items.map(toEmailRow) }
        parts.push(`${items.length} open item${items.length === 1 ? '' : 's'}`)
      }
      if (wholeList) advance.push('open_items')
      if (newProposals) advance.push('new_proposals')
      if (newRefusals) advance.push('refused_signups')
      if (role === 'admin' && openItems) closingNotes = await closingNotesFor(req, runStart)
    })
  }

  let registrations: DigestEmailProps['registrations']
  if (due('event_registration')) {
    await section('registrations', async () => {
      const groups = await registrationGroups({
        managerId: manager.id,
        req,
        runStart,
        since: since('event_registration'),
      })
      if (groups.length) {
        registrations = groups
        const total = groups.reduce((sum, group) => sum + group.rows.length, 0)
        parts.push(`${total} new registration${total === 1 ? '' : 's'}`)
      }
      advance.push('event_registration')
    })
  }

  // Nothing to say is not an email.
  if (!statistics.length && !openItems && !registrations) {
    return { advance, email: null, failed }
  }

  return {
    advance,
    email: {
      closingNotes,
      dashboardUrl: adminUrl('/'),
      date: formatLongDate(runStart.toISOString()),
      heading: ROLES[role].heading,
      reason: ROLES[role].reason,
      notificationsUrl: adminUrl('/account'),
      openItems,
      recipientName: manager.name || null,
      registrations,
      statistics: statistics.length ? statistics : undefined,
      summary: parts.join(' · '),
    },
    failed,
  }
}
