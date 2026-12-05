import type {
  EventManagerContact,
  NotificationChannel,
  RegionManagerContact,
  ResolvedRecipient,
} from './types'
import type { Payload, PayloadRequest } from 'payload'

import { relationId } from '@/lib/utilities/relationId'
import type { Event, Manager, Region } from '@/payload-types'
import { capture } from '@/plugins/sentry/capture'

const PLATFORM_LABELS: Record<string, string> = {
  whatsapp: 'WhatsApp',
  telegram: 'Telegram',
  wechat: 'WeChat',
}

/**
 * How a manager is addressed, with a fallback for the blank-name row. Takes the
 * three columns rather than a `Manager`, so an authenticated user object
 * narrowed to them is also an argument.
 */
export function managerDisplayName(manager: {
  id: number
  name?: string | null
  email?: string | null
}): string {
  return manager.name || manager.email || `#${manager.id}`
}

/** The manager's name + every contact method (email + messaging handles). */
export function buildManagerContacts(manager: Manager): EventManagerContact {
  const contacts: { label: string; value: string }[] = []
  if (manager.email) contacts.push({ label: 'Email', value: manager.email })
  for (const entry of manager.contactDetails ?? []) {
    if (entry?.platform && entry?.identifier) {
      contacts.push({
        label: PLATFORM_LABELS[entry.platform] ?? entry.platform,
        value: entry.identifier,
      })
    }
  }
  return { name: managerDisplayName(manager), contacts }
}

/**
 * Pick the delivery channel + destination for a manager from their
 * `notificationPreferences[notificationKey].method` (defaults to
 * `event_verification`). A platform method (whatsapp/telegram/wechat) resolves
 * to the matching `contactDetails` handle; anything else — including an unset
 * method or a platform with no handle on file — falls back to email.
 */
export function pickChannel(
  manager: Manager,
  notificationKey = 'event_verification',
): {
  channel: NotificationChannel
  destination: string
} {
  const method = manager.notificationPreferences?.[notificationKey]?.method

  if (method === 'whatsapp' || method === 'telegram' || method === 'wechat') {
    const contact = (manager.contactDetails ?? []).find(
      (entry) => entry?.platform === method && entry?.identifier,
    )
    if (contact?.identifier) {
      return { channel: method, destination: contact.identifier }
    }
  }

  return { channel: 'email', destination: manager.email ?? '' }
}

/**
 * Find the region manager to escalate to: the first manager up the region
 * parent chain (nearest region first) who is NOT the event manager — so we
 * never email the same person twice. Returns that manager plus the name of the
 * region that links them to the event, or `null` if no distinct manager exists
 * anywhere up the chain.
 */
async function findRegionRecipient(
  payload: Payload,
  event: Event,
  eventManagerId: number | null,
  req?: PayloadRequest,
): Promise<{ manager: Manager; regionName: string } | null> {
  const regionId = relationId(event.region)
  if (!regionId) return null

  // Reuse the already-populated region's breadcrumbs (the job loads events at
  // depth 1); fetch only when region arrived as a bare id.
  const populatedRegion =
    typeof event.region === 'object' && event.region && Array.isArray(event.region.breadcrumbs)
      ? event.region
      : null

  return findManagerForRegion(payload, regionId, {
    excludeManagerId: eventManagerId,
    breadcrumbs: populatedRegion?.breadcrumbs ?? null,
    req,
  })
}

/**
 * Walk a region's parent chain (nearest first, up to the country) and return
 * the first manager who isn't `excludeManagerId`, plus the name of the region
 * that links them. The reusable core behind reminder escalation — and the
 * "who reviews this event submission?" lookup, which starts from a bare
 * region id rather than an event.
 */
export async function findManagerForRegion(
  payload: Payload,
  regionId: number,
  options: {
    excludeManagerId?: number | null
    /** Already-loaded breadcrumbs for `regionId`, when the caller has them. */
    breadcrumbs?: Region['breadcrumbs'] | null
    req?: PayloadRequest
  } = {},
): Promise<{ manager: Manager; regionName: string } | null> {
  const { excludeManagerId = null, req } = options

  const region = options.breadcrumbs
    ? { breadcrumbs: options.breadcrumbs }
    : await payload
        .findByID({
          collection: 'regions',
          id: regionId,
          depth: 0,
          overrideAccess: true,
          // The chain is all this reads, so skip the four joins and the URL virtuals.
          select: { breadcrumbs: true },
          joins: false,
          req,
        })
        .catch(() => null)

  const breadcrumbIds = Array.isArray(region?.breadcrumbs)
    ? region.breadcrumbs
        .map((crumb) => relationId(crumb?.doc))
        .filter((id): id is number => id !== null)
    : []
  // Nearest region first (the event's own region), then up to the country.
  const chainIds = [...new Set([regionId, ...breadcrumbIds.reverse()])]

  const { docs: regions } = await payload.find({
    collection: 'regions',
    where: { id: { in: chainIds } },
    depth: 1,
    limit: chainIds.length,
    overrideAccess: true,
    // `Regions` declares four join fields, three of them recursive over every
    // descendant, and `defaultPopulate` suppresses those only for relationship
    // hydration — a direct read enables all four. Every reminder pays for this
    // walk now, a country node's descendant set included.
    joins: false,
    select: { name: true, managers: true },
    req,
  })
  const byId = new Map(regions.map((region) => [region.id, region]))

  for (const id of chainIds) {
    const region = byId.get(id)
    if (!region) continue
    for (const manager of region.managers ?? []) {
      if (typeof manager === 'object' && manager && manager.id !== excludeManagerId) {
        // `name` is only set once a location is chosen (it's conditional on
        // mapboxId), so fall back to a stable id label for the rare unnamed node.
        return { manager, regionName: region.name || `#${region.id}` }
      }
    }
  }
  return null
}

/**
 * Resolve who to notify for an event, plus the region manager to point replies
 * at. The event manager is always included (role `manager`). When
 * `includeRegion` is set (from `escalated` onward), the nearest region manager
 * up the parent chain who is NOT the event manager is added as a recipient too
 * (role `region`, tagged with the linking region's name), and their absence is
 * reported to Sentry — at `due` there is nobody to escalate to yet, so an
 * absence there is ordinary.
 *
 * `regionManager` is that same manager at every stage, whether or not they are
 * a recipient: the event manager's own copy replies to them.
 */
export async function resolveRecipients(args: {
  payload: Payload
  event: Event
  includeRegion: boolean
  req?: PayloadRequest
}): Promise<{ recipients: ResolvedRecipient[]; regionManager: RegionManagerContact | null }> {
  const { payload, event, includeRegion, req } = args
  const recipients: ResolvedRecipient[] = []

  // Event manager (populate if it arrived as a bare id).
  let eventManager: Manager | null = null
  if (typeof event.manager === 'object' && event.manager) {
    eventManager = event.manager
  } else {
    const managerId = relationId(event.manager)
    if (managerId) {
      eventManager = await payload
        .findByID({ collection: 'managers', id: managerId, depth: 0, overrideAccess: true, req })
        .catch(() => null)
    }
  }
  if (eventManager) {
    const { channel, destination } = pickChannel(eventManager)
    recipients.push({ manager: eventManager, role: 'manager', channel, destination })
  }

  // One lookup per event, whatever the stage: every reminder needs the contact,
  // and only `includeRegion` decides whether they are also sent one themselves.
  const region = await findRegionRecipient(payload, event, eventManager?.id ?? null, req)

  if (includeRegion) {
    if (region) {
      const { channel, destination } = pickChannel(region.manager)
      recipients.push({
        manager: region.manager,
        role: 'region',
        channel,
        destination,
        regionName: region.regionName,
      })
    } else {
      capture({
        message:
          'ExpireEvents: no region manager (distinct from the event manager) found to escalate to',
        extra: {
          eventId: event.id,
          regionId: relationId(event.region),
          eventManagerId: eventManager?.id ?? null,
        },
        logger: payload.logger,
      })
    }
  }

  return {
    recipients,
    regionManager: region
      ? {
          name: managerDisplayName(region.manager),
          email: region.manager.email,
          region: region.regionName,
        }
      : null,
  }
}
