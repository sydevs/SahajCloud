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
import { readResponsibilityTags, type ResponsibilityTags, type TaggedCollection } from './tags'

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
  const tags = readResponsibilityTags(bounce.tags)
  const at = bounce.bouncedAt.toISOString()
  for (const address of bounce.to) {
    const { docs } = await payload.find({
      collection: 'managers',
      where: { email: { in: [...new Set([address, address.toLowerCase()])] } },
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

type BouncedManager = Pick<Manager, 'email' | 'id' | 'name'>

/** A notice's reader, and what to tell them. */
interface Notice {
  /** `null` for the support inbox, which is no one account. */
  recipient: null | Pick<Manager, 'email' | 'id' | 'name'>
  reason: BounceNoticeEmailProps['reason']
  items: { collection: TaggedCollection; id: number; kind: BouncedItem['kind']; title: string }[]
}

const KINDS: Record<TaggedCollection, BouncedItem['kind']> = {
  clients: 'website',
  events: 'class',
  pages: 'page',
  regions: 'region',
}

/** Atlas work lives in a region, so its nearest region manager can act on it. */
const REGIONAL: TaggedCollection[] = ['clients', 'events', 'regions']

async function sendBounceNotices({
  manager,
  payload,
  tags,
}: {
  manager: BouncedManager
  payload: Payload
  tags: ResponsibilityTags
}) {
  const notices = new Map<string, Notice>()
  const noticeFor = (key: string, recipient: Notice['recipient'], reason: Notice['reason']) => {
    if (!notices.has(key)) notices.set(key, { recipient, reason, items: [] })
    return notices.get(key)!
  }
  let assigner: Promise<Notice['recipient']> | undefined
  const assignerNotice = async (): Promise<Notice> => {
    assigner ??= readAssigner(payload, tags.assigner, manager.id)
    const found = await assigner
    return found
      ? noticeFor(`manager:${found.id}`, found, { kind: 'assigner' })
      : noticeFor('support', null, { kind: 'support' })
  }
  // One walk per region, however many of the email's classes sit in it.
  const regionManagers = new Map<number, ReturnType<typeof findManagerForRegion>>()
  const regionManager = (region: number) => {
    if (!regionManagers.has(region)) {
      regionManagers.set(
        region,
        findManagerForRegion(payload, region, { excludeManagerId: manager.id }),
      )
    }
    return regionManagers.get(region)!
  }

  const collections = Object.keys(tags.documents) as TaggedCollection[]
  const read = await Promise.all(
    collections.map((collection) =>
      readDocuments(payload, collection, tags.documents[collection] ?? []),
    ),
  )
  for (const [index, collection] of collections.entries()) {
    for (const doc of read[index]!) {
      const item = { collection, id: doc.id, kind: KINDS[collection], title: doc.title }
      if (!REGIONAL.includes(collection)) {
        ;(await assignerNotice()).items.push(item)
        continue
      }
      const found = doc.region ? await regionManager(doc.region) : null
      const notice = found
        ? noticeFor(`manager:${found.manager.id}`, found.manager, {
            kind: 'region',
            regionName: found.regionName,
          })
        : noticeFor('support', null, { kind: 'support' })
      notice.items.push(item)
    }
  }
  // An email naming nothing still held was about access, which its assigner gave.
  if (notices.size === 0) await assignerNotice()

  const project = (tags.project || 'sahaj-atlas') as ProjectSlug
  const bouncedName = managerDisplayName(manager)
  for (const notice of notices.values()) {
    const recipient = notice.recipient
    const props: BounceNoticeEmailProps = {
      name: recipient ? managerDisplayName(recipient) : 'SahajCloud support',
      project,
      bounced: {
        email: manager.email,
        name: bouncedName,
        // Only support can correct an address; anyone else does it by replying.
        url: recipient ? null : adminDocUrl('managers', manager.id),
      },
      items: await Promise.all(
        notice.items.map(async (item) => ({
          kind: item.kind,
          title: item.title,
          url: recipient
            ? await pageLinkUrl(
                managersLogin,
                recipient.id,
                { label: item.title, to: adminDocPath(item.collection, item.id) },
                payload.secret,
              )
            : adminDocUrl(item.collection, item.id),
        })),
      ),
      reason: notice.reason,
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

/** Whoever assigned the work, unless nobody did or it was the bounced manager. */
async function readAssigner(
  payload: Payload,
  assignerId: null | number,
  bouncedId: number,
): Promise<Notice['recipient']> {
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

/** Each tagged document still there, with the region its manager is found from. */
async function readDocuments(
  payload: Payload,
  collection: TaggedCollection,
  ids: number[],
): Promise<{ id: number; region: null | number; title: string }[]> {
  if (ids.length === 0) return []
  const titleField = payload.collections[collection].config.admin.useAsTitle ?? 'id'
  const { docs } = await payload.find({
    collection,
    where: { id: { in: ids } },
    depth: 0,
    limit: ids.length,
    overrideAccess: true,
    pagination: false,
    // Typed per collection, and `collection` here is a union of four.
    select: {
      [titleField]: true,
      ...(collection === 'events' || collection === 'clients' ? { region: true } : {}),
    } as never,
    trash: true,
  })
  return (docs as { id: number; [field: string]: unknown }[]).map((doc) => {
    const title = doc[titleField]
    return {
      id: doc.id,
      region:
        collection === 'regions' ? doc.id : collection === 'pages' ? null : relationId(doc.region),
      title: typeof title === 'string' && title ? title : `#${doc.id}`,
    }
  })
}
