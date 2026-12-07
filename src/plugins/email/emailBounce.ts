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
      await sendBounceNotices(payload, manager, tags)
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

type Person = Pick<Manager, 'email' | 'id' | 'name'>

/** One thing the bounced email named: what a notice calls it, and the region whose manager can act. */
interface Item {
  collection: TaggedCollection
  id: number
  kind: BouncedItem['kind']
  region: null | number
  title: string
}

/** One notice's reader, and the key that gathers their items into one email. */
interface Reader {
  key: string
  reason: BounceNoticeEmailProps['reason']
  /** `null` for the support inbox, which is no one account. */
  recipient: null | Person
}

const SUPPORT: Reader = { key: 'support', reason: { kind: 'support' }, recipient: null }

/**
 * Per tagged collection: what a notice calls it, and where the region whose
 * manager can act is read from — a region is its own, a class and a website
 * carry one, and a page is the assigner's to correct (owner decision,
 * 2026-12-04).
 */
const TAGGED: Record<
  TaggedCollection,
  { kind: BouncedItem['kind']; region: 'own' | 'relation' | null }
> = {
  clients: { kind: 'website', region: 'relation' },
  events: { kind: 'class', region: 'relation' },
  pages: { kind: 'page', region: null },
  regions: { kind: 'region', region: 'own' },
}

/**
 * Tell whoever can correct the address: the nearest region manager above Atlas
 * work, whoever assigned a page or a role, and support for anything with
 * nobody nearer. One email per reader, however many items they are sent.
 */
async function sendBounceNotices(payload: Payload, bounced: Person, tags: ResponsibilityTags) {
  const read = await Promise.all(
    (Object.entries(tags.documents) as [TaggedCollection, number[]][]).map(([collection, ids]) =>
      readItems(payload, collection, ids ?? []),
    ),
  )
  const items = read.flat()

  const assigner = await readAssigner(payload, tags.assigner, bounced.id)
  const byAssigner: Reader = assigner
    ? { key: `manager:${assigner.id}`, reason: { kind: 'assigner' }, recipient: assigner }
    : SUPPORT
  // One walk per region, however many of the email's classes sit in it.
  const walks = new Map<number, ReturnType<typeof findManagerForRegion>>()
  const byRegion = async (region: null | number): Promise<Reader> => {
    if (region === null) return SUPPORT
    if (!walks.has(region)) {
      walks.set(region, findManagerForRegion(payload, region, { excludeManagerId: bounced.id }))
    }
    const found = await walks.get(region)!
    return found
      ? {
          key: `manager:${found.manager.id}`,
          reason: { kind: 'region', regionName: found.regionName },
          recipient: found.manager,
        }
      : SUPPORT
  }

  const notices = new Map<string, { items: Item[]; reader: Reader }>()
  const gather = (reader: Reader): Item[] => {
    const notice = notices.get(reader.key) ?? { items: [], reader }
    notices.set(reader.key, notice)
    return notice.items
  }
  for (const item of items) {
    const reader = TAGGED[item.collection].region ? await byRegion(item.region) : byAssigner
    gather(reader).push(item)
  }
  // An email naming nothing still held was about access, which its assigner gave.
  if (notices.size === 0) gather(byAssigner)

  const project = (tags.project || 'sahaj-atlas') as ProjectSlug
  for (const notice of notices.values()) {
    await sendNotice(payload, { ...notice, bounced, project })
  }
}

async function sendNotice(
  payload: Payload,
  {
    bounced,
    items,
    project,
    reader,
  }: { bounced: Person; items: Item[]; project: ProjectSlug; reader: Reader },
) {
  const { recipient } = reader
  const props: BounceNoticeEmailProps = {
    name: recipient ? managerDisplayName(recipient) : 'SahajCloud support',
    project,
    bounced: {
      email: bounced.email,
      name: managerDisplayName(bounced),
      // Only support can correct an address; anyone else does it by replying.
      url: recipient ? null : adminDocUrl('managers', bounced.id),
    },
    items: await Promise.all(
      items.map(async ({ collection, id, kind, title }) => ({
        kind,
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
    reason: reader.reason,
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

/** Whoever assigned the work, unless nobody did or it was the bounced manager. */
async function readAssigner(
  payload: Payload,
  assignerId: null | number,
  bouncedId: number,
): Promise<null | Person> {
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

/** Each tagged document of one collection still there, titled and placed. */
async function readItems(
  payload: Payload,
  collection: TaggedCollection,
  ids: number[],
): Promise<Item[]> {
  if (ids.length === 0) return []
  const { kind, region } = TAGGED[collection]
  const titleField = payload.collections[collection].config.admin.useAsTitle ?? 'id'
  const { docs } = await payload.find({
    collection,
    where: { id: { in: ids } },
    depth: 0,
    limit: ids.length,
    overrideAccess: true,
    pagination: false,
    // Typed per collection, and `collection` here is a union of four.
    select: { [titleField]: true, ...(region === 'relation' ? { region: true } : {}) } as never,
    trash: true,
  })
  return (docs as { id: number; [field: string]: unknown }[]).map((doc) => {
    const title = doc[titleField]
    return {
      collection,
      id: doc.id,
      kind,
      region: region === 'own' ? doc.id : region === 'relation' ? relationId(doc.region) : null,
      title: typeof title === 'string' && title ? title : `#${doc.id}`,
    }
  })
}
