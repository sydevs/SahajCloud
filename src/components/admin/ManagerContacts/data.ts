import { type CollectionSlug, docAccessOperation, type PayloadRequest } from 'payload'

import { formatShortDate } from '@/lib/datetime'
import { type EmailBounceState, hasBouncedEmail } from '@/lib/notifications/emailBounced'
import { humanDurationSince } from '@/lib/notifications/eventDetails'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'
import { relationId } from '@/plugins/access/documentManagers'

export type ManagerContactRow = {
  id: number
  name: string
  email: string
  /**
   * `Email bounced 1 Dec 2026`, or `null`: no bounce, or a sign-in since, which
   * only a link delivered to the address can give.
   */
  bounced: null | string
  /** `10 Nov 2026 - 3 weeks ago`, formatted against the server's "now". */
  lastSignIn: { text: string; stale: boolean } | null
}

/** A relationship value's ids, in order, once each. */
function idsOf(value: unknown): number[] {
  const ids = (Array.isArray(value) ? value : [value]).map(relationId)
  return [...new Set(ids.filter((id): id is number => id !== null))]
}

/**
 * Past this many months a sign-in shows red. No proof a manager is gone: a
 * reminder's link verifies an event without signing in.
 */
export const STALE_SIGN_IN_MONTHS = 6

function lastSignIn(iso: null | string | undefined, now: Date): ManagerContactRow['lastSignIn'] {
  if (!iso) return null
  const since = humanDurationSince(iso, now)
  const staleBefore = new Date(now)
  staleBefore.setUTCMonth(staleBefore.getUTCMonth() - STALE_SIGN_IN_MONTHS)
  return {
    text: `${formatShortDate(iso)} - ${since ? `${since} ago` : 'just now'}`,
    stale: new Date(iso) < staleBefore,
  }
}

function bounced(state: EmailBounceState): ManagerContactRow['bounced'] {
  if (!hasBouncedEmail(state)) return null
  return `Email bounced ${formatShortDate(state.emailBouncedAt)}`
}

/**
 * The managers a relationship field names on a stored document, with how to reach them — or `null`
 * when the caller may not change that field, which is who may see their addresses.
 *
 * ⚠ It reads the stored row by id, never the form `data` Payload passes the field: a posted form
 * state could name any manager and any place. `docAccessOperation` judges that row, with the
 * collection's and the field's own update rules, so a trashed (archived) row is read too.
 *
 * ⚠ The manager rows are read after the gate, with `overrideAccess` past the field locks, so the
 * `select` is what keeps the rest of each row out. `field` is a top-level field's name.
 */
export async function loadManagerContacts(
  req: PayloadRequest,
  collection: CollectionSlug,
  field: string,
  docID: number | string | undefined,
  now: Date = new Date(),
): Promise<ManagerContactRow[] | null> {
  // `/create` resolves a document view with `docID` of `'create'`.
  const id = Number(docID)
  if (docID == null || !Number.isInteger(id)) return null

  // Server components render concurrently, so each read takes its own `req`.
  const doc = await req.payload.findByID({
    collection,
    id,
    depth: 0,
    disableErrors: true,
    overrideAccess: true,
    trash: true,
    req: localeIsolatedReq(req),
  })
  if (!doc) return null

  const { fields } = await docAccessOperation({
    collection: req.payload.collections[collection],
    data: doc,
    id,
    req: localeIsolatedReq(req),
  })
  const permission = fields === true ? true : fields[field]
  if (permission !== true && permission?.update !== true) return null

  const managerIds = idsOf((doc as unknown as Record<string, unknown>)[field])
  if (!managerIds.length) return []

  const { docs } = await req.payload.find({
    collection: 'managers',
    where: { id: { in: managerIds } },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    select: { name: true, email: true, emailBouncedAt: true, lastLoginAt: true },
    req: localeIsolatedReq(req),
  })
  const byId = new Map(docs.map((manager) => [manager.id, manager]))

  return managerIds.flatMap((managerId) => {
    const manager = byId.get(managerId)
    if (!manager) return []
    return [
      {
        id: manager.id,
        name: manager.name,
        email: manager.email,
        bounced: bounced(manager),
        lastSignIn: lastSignIn(manager.lastLoginAt, now),
      },
    ]
  })
}
