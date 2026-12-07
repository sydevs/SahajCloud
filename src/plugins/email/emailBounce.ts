import type { Bounce } from './resendWebhook'
import type { Payload } from 'payload'

import { createElement } from 'react'

import { MANAGER_INACTIVE, managersLogin } from '@/collections/Managers/login'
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
import { readResponsibilityTags, type ResponsibilityTags } from './tags'

/**
 * A permanent bounce from Resend: flag the address, and when the email was a
 * responsibility email, tell someone who can correct it.
 *
 * Who is told follows who can act: Atlas work (classes, regions, websites) goes
 * to the nearest region manager above it, We Meditate work and roles to whoever
 * assigned them, and anything with nobody nearer to support (owner decision,
 * 2026-12-04).
 *
 * ⚠ **Resend retries a delivery we answer 5xx, and may deliver one twice.** So
 * the flag is claimed first, by one conditional UPDATE keyed on this bounce's
 * own instant, and only the delivery whose write lands announces it. A failed
 * send gives the claim back, so Resend's retry announces it again. Another
 * email bouncing from the same address carries another instant, and is
 * announced in its own right.
 */
export async function recordEmailBounce({
  bounce,
  payload,
}: {
  bounce: Bounce
  payload: Payload
}): Promise<void> {
  const tags = readResponsibilityTags(bounce.data.tags)
  const at = new Date(bounce.created_at).toISOString()
  for (const address of bounce.data.to) {
    const { docs } = await payload.find({
      collection: 'managers',
      // Payload stores an auth email lowercased.
      where: { email: { equals: address.toLowerCase() } },
      depth: 0,
      limit: 1,
      overrideAccess: true,
      select: { email: true, emailBouncedAt: true, name: true },
      joins: false,
    })
    const manager = docs[0]
    if (!manager) continue

    const claimed = await payload.db.updateOne({
      collection: 'managers',
      where: {
        and: [
          { id: { equals: manager.id } },
          { or: [{ emailBouncedAt: { exists: false } }, { emailBouncedAt: { not_equals: at } }] },
        ],
      },
      data: { emailBouncedAt: at },
      options: { atomic: true },
    })
    if (!claimed || tags?.manager !== manager.id) continue

    try {
      await sendBounceNotices({ manager, payload, tags })
    } catch (error) {
      await payload.db.updateOne({
        collection: 'managers',
        id: manager.id,
        data: { emailBouncedAt: manager.emailBouncedAt ?? null },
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
  /** Where its nearest region manager is found; a page has none, and goes to its assigner. */
  region: null | number
}

/** What a notice calls each kind of document, and the field naming its managers. */
const HELD: Record<HeldCollection, { field: 'manager' | 'managers'; kind: BouncedItem['kind'] }> = {
  clients: { field: 'managers', kind: 'website' },
  events: { field: 'manager', kind: 'class' },
  pages: { field: 'managers', kind: 'page' },
  regions: { field: 'managers', kind: 'region' },
}

async function sendBounceNotices({
  manager,
  payload,
  tags,
}: {
  manager: Recipient
  payload: Payload
  tags: ResponsibilityTags
}) {
  const documents = await readHeld(payload, manager.id)
  const assigner = await readAssigner(payload, tags.assigner, manager.id)
  const regions = new Set(documents.flatMap(({ region }) => region ?? []))
  const nearest = new Map(
    await Promise.all(
      [...regions].map(
        async (region) =>
          [
            region,
            await findManagerForRegion(payload, region, { excludeManagerId: manager.id }),
          ] as const,
      ),
    ),
  )

  const notices = new Map<number | 'support', Notice>()
  const tell = (recipient: Notice['recipient'], reason: Notice['reason']) => {
    const key = recipient?.id ?? 'support'
    if (!notices.has(key)) notices.set(key, { recipient, reason, items: [] })
    return notices.get(key)!
  }
  const tellAssigner = () =>
    assigner ? tell(assigner, { kind: 'assigner' }) : tell(null, { kind: 'support' })
  for (const document of documents) {
    const found = document.region === null ? null : nearest.get(document.region)
    const notice =
      document.collection === 'pages'
        ? tellAssigner()
        : found
          ? tell(found.manager, { kind: 'region', regionName: found.regionName })
          : tell(null, { kind: 'support' })
    notice.items.push(document)
  }
  // An email naming nothing still held was about access, which its assigner gave.
  if (notices.size === 0) tellAssigner()

  const project = (tags.project || 'sahaj-atlas') as ProjectSlug
  for (const { items, reason, recipient } of notices.values()) {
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
    await payload.sendEmail({
      to: recipient?.email ?? CONTACT_EMAIL,
      from: emailFrom(project),
      ...(recipient ? { replyTo: CONTACT_EMAIL } : {}),
      subject: stripNewlines(bounceNoticeSubject(props)),
      ...(await renderEmail(createElement(BounceNoticeEmail, props))),
    })
  }
}

/** Whoever assigned the work, unless nobody did, it was the bounced manager, or they left. */
async function readAssigner(
  payload: Payload,
  assignerId: null | number,
  bouncedId: number,
): Promise<null | Recipient> {
  if (!assignerId || assignerId === bouncedId) return null
  const assigner = await payload
    .findByID({
      collection: 'managers',
      id: assignerId,
      depth: 0,
      overrideAccess: true,
      select: { email: true, name: true, type: true },
      joins: false,
    })
    .catch(() => null)
  return assigner && assigner.type !== MANAGER_INACTIVE ? assigner : null
}

/**
 * Everything the bounced manager looks after now. The address is bad for all of
 * it, not only for what the bounced email named (owner decision, 2026-12-07).
 */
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
