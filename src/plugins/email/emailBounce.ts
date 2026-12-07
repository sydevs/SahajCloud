import type { Bounce } from './resendWebhook'
import type { CollectionAfterChangeHook, Payload } from 'payload'

import { createElement } from 'react'

import { managersLogin } from '@/collections/Managers/login'
import {
  type BouncedItem,
  BounceNoticeEmail,
  type BounceNoticeEmailProps,
  bounceNoticeSubject,
} from '@/emails/BounceNoticeEmail'
import { CONTACT_EMAIL } from '@/lib/contact'
import { findManagerForRegion, managerDisplayName } from '@/lib/notifications/recipients'
import { adminDocPath, adminDocUrl } from '@/lib/utilities/adminUrl'
import { stripNewlines } from '@/lib/utilities/emailSafeText'
import { relationId } from '@/lib/utilities/relationId'
import type { Manager, ProjectSlug } from '@/payload-types'
import { emailFrom, pageLinkUrl } from '@/plugins/login'

import { renderEmail } from './render'

/**
 * A permanent bounce from Resend: flag a manager's address, and tell someone
 * who can correct it. Whichever email bounced, the address is bad for
 * everything they look after, so that is what the notice names (owner
 * decision, 2026-12-07).
 *
 * Who is told follows who can act: Atlas work (classes, regions, websites) goes
 * to the nearest region manager above it, and anything with nobody nearer —
 * We Meditate pages included — to support (owner decisions, 2026-12-04 and
 * 2026-12-07: no Resend tags, so no assigner to tell).
 *
 * ⚠ **Announced once per flagging, and Resend may deliver one bounce twice.** So
 * the flag is claimed by one conditional UPDATE on an unflagged address, and
 * only the delivery whose write lands announces it. The claim is given back
 * only when no notice at all was sent, so Resend's retry of a partial failure
 * does not announce again to whoever the first attempt reached. Changing the
 * address clears the flag (`clearEmailBounce`), so a new address bouncing is
 * news.
 */
export async function recordEmailBounce({
  bounce,
  payload,
}: {
  bounce: Bounce
  payload: Payload
}): Promise<void> {
  const at = new Date(bounce.created_at).toISOString()
  for (const address of bounce.data.to) {
    const { docs } = await payload.find({
      collection: 'managers',
      // Payload stores an auth email lowercased.
      where: { email: { equals: address.toLowerCase() } },
      depth: 0,
      limit: 1,
      overrideAccess: true,
      select: { email: true, name: true },
      joins: false,
    })
    const manager = docs[0]
    if (!manager) continue

    const claimed = await payload.db.updateOne({
      collection: 'managers',
      where: { and: [{ id: { equals: manager.id } }, { emailBouncedAt: { exists: false } }] },
      data: { emailBouncedAt: at },
      options: { atomic: true },
    })
    if (!claimed) continue

    try {
      await sendBounceNotices({ manager, payload })
    } catch (error) {
      await payload.db.updateOne({
        collection: 'managers',
        id: manager.id,
        data: { emailBouncedAt: null },
        returning: false,
      })
      throw error
    }
  }
}

type Recipient = Pick<Manager, 'email' | 'id' | 'name'>

/** A notice's reader (`null` for the support inbox), why them, and what to tell them. */
interface Notice {
  recipient: null | Recipient
  reason: BounceNoticeEmailProps['reason']
  items: HeldDocument[]
}

type HeldCollection = 'clients' | 'events' | 'pages' | 'regions'

interface HeldDocument {
  collection: HeldCollection
  id: number
  title: string
  /** Where its nearest region manager is found; a page has none, and goes to support. */
  region: null | number
}

/** What a notice calls each kind of document, and the field naming its managers. */
const HELD: Record<HeldCollection, { field: 'manager' | 'managers'; kind: BouncedItem['kind'] }> = {
  clients: { field: 'managers', kind: 'website' },
  events: { field: 'manager', kind: 'class' },
  pages: { field: 'managers', kind: 'page' },
  regions: { field: 'managers', kind: 'region' },
}

async function sendBounceNotices({ manager, payload }: { manager: Recipient; payload: Payload }) {
  const documents = await readHeld(payload, manager.id)
  const regions = new Set(documents.flatMap(({ region }) => region ?? []))
  const nearest = new Map(
    await Promise.all(
      [...regions].map(async (region) => {
        const found = await findManagerForRegion(payload, region, {
          excludeManagerId: manager.id,
        })
        // A region manager whose own address has bounced cannot read the notice,
        // so the documents under them go to support instead.
        return [region, found?.manager.emailBouncedAt ? null : found] as const
      }),
    ),
  )

  const notices = new Map<number | 'support', Notice>()
  const tell = (recipient: Notice['recipient'], reason: Notice['reason']) => {
    const key = recipient?.id ?? 'support'
    if (!notices.has(key)) notices.set(key, { recipient, reason, items: [] })
    return notices.get(key)!
  }
  for (const document of documents) {
    const found = document.region === null ? null : nearest.get(document.region)
    const notice = found
      ? tell(found.manager, { kind: 'region', regionName: found.regionName })
      : tell(null, { kind: 'support' })
    notice.items.push(document)
  }
  // Someone holding nothing still holds access, which only support can see to.
  if (notices.size === 0) tell(null, { kind: 'support' })

  let sent = 0
  let failure: unknown = null
  for (const { items, reason, recipient } of notices.values()) {
    // A notice naming only pages speaks for We Meditate; anything else is Atlas work.
    const project: ProjectSlug =
      items.length > 0 && items.every(({ collection }) => collection === 'pages')
        ? 'wemeditate-web'
        : 'sahaj-atlas'
    const props: BounceNoticeEmailProps = {
      name: recipient ? managerDisplayName(recipient) : 'SahajCloud support',
      project,
      bounced: {
        email: manager.email,
        name: managerDisplayName(manager),
        // Only support can correct an address; anyone else does it by replying.
        url: recipient ? null : adminDocUrl('managers', manager.id),
      },
      items: await Promise.all(
        items.map(async ({ collection, id, title }) => ({
          kind: HELD[collection].kind,
          title,
          url: recipient
            ? await pageLinkUrl(
                managersLogin,
                recipient.id,
                { label: title, to: adminDocPath(collection, id) },
                payload.secret,
              )
            : adminDocUrl(collection, id),
        })),
      ),
      reason,
      supportEmail: CONTACT_EMAIL,
    }
    try {
      await payload.sendEmail({
        to: recipient?.email ?? CONTACT_EMAIL,
        from: emailFrom(project),
        ...(recipient ? { replyTo: CONTACT_EMAIL } : {}),
        subject: stripNewlines(bounceNoticeSubject(props)),
        ...(await renderEmail(createElement(BounceNoticeEmail, props))),
      })
      sent += 1
    } catch (error) {
      // The adapter has already reported it; what matters here is whether the
      // claim may be given back.
      failure = error
    }
  }
  if (sent === 0 && failure) throw failure
}

/** Everything the bounced manager looks after now. */
async function readHeld(payload: Payload, managerId: number): Promise<HeldDocument[]> {
  const read = await Promise.all(
    (Object.keys(HELD) as HeldCollection[]).map(async (collection) => {
      const { docs } = await payload.find({
        collection,
        where: { [HELD[collection].field]: { in: [managerId] } },
        depth: 0,
        overrideAccess: true,
        pagination: false,
      })
      const titleField = payload.collections[collection].config.admin.useAsTitle ?? 'id'
      return (docs as unknown as { id: number; [field: string]: unknown }[]).map((doc) => {
        const title = doc[titleField]
        return {
          collection,
          id: doc.id,
          title: typeof title === 'string' && title ? title : `#${doc.id}`,
          region:
            collection === 'regions'
              ? doc.id
              : collection === 'pages'
                ? null
                : relationId(doc.region),
        }
      })
    }),
  )
  return read.flat()
}

/**
 * A new address has not bounced: clear `emailBouncedAt` when `email` changes,
 * so the contacts table stops warning about an address nobody uses any more.
 *
 * ⚠ `afterChange` with `payload.db.updateOne`, not `beforeChange`: the field's
 * `update: () => false` lock strips any value a hook adds to `data`, which is
 * what keeps the bounce webhook its only other writer.
 */
export const clearEmailBounce: CollectionAfterChangeHook = async ({ doc, previousDoc, req }) => {
  if (!doc.emailBouncedAt || !previousDoc || previousDoc.email === doc.email) return doc
  await req.payload.db.updateOne({
    collection: 'managers',
    id: doc.id,
    data: { emailBouncedAt: null },
    req,
    returning: false,
  })
  return { ...doc, emailBouncedAt: null }
}
