/**
 * Operator script: render the event verification reminder emails (due,
 * escalated, expired) and send them to the Mailpit capture inbox, for
 * visual review. Prints a direct preview link per level.
 *
 * Usage:
 *   pnpm tsx scripts/preview-event-emails.ts              # render-only (no DB)
 *   PERSIST_EVENT=1 pnpm tsx scripts/preview-event-emails.ts
 *
 * With PERSIST_EVENT=1, this script first seeds a fully populated
 * sample Event, and its connected manager and region docs, into the
 * local database, then renders the emails from that real event. This
 * needs the local Postgres schema to be up to date. If `push` would
 * prompt interactively, for example right after a schema change, sync
 * it first: restart the dev server and answer the prompts, or apply
 * the pending migration. Without the flag, no database is touched.
 *
 * It boots with a plain `getPayload`, not `lib/payloadBoot.ts`, on purpose: it only ever runs
 * locally, and the dev schema push is what keeps the local database current.
 */

import type {
  EventDetails,
  EventListingProgress,
  ReminderAudience,
  ReminderLevel,
} from '@/emails/EventVerificationEmail'
import type { Event } from '@/payload-types'

import dotenv from 'dotenv'
import { createCaptureTransport } from './mailpit-transport'

// Shell env wins, then .env.local, then .env (see seeds/env.ts).
dotenv.config({ path: ['.env.local', '.env'] })

const DAY_MS = 24 * 60 * 60 * 1000
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY_MS).toISOString()

interface SampleData {
  eventId: number
  eventTitle: string
  managerId: number
  managerName: string
  managerEmail: string
  adminUrl?: string
  regionLine?: string
  details?: EventDetails
  listingProgress?: EventListingProgress
}

/** Seed a fully populated Event and its connected docs, and return its summary. */
async function persistSampleEvent(): Promise<SampleData> {
  const { getPayload } = await import('payload')
  const { default: config } = await import('../src/payload.config')
  const { buildReminderEntry, buildVerificationEntry } = await import('@/lib/eventVerification/log')
  const { buildEventEmailDetails, listingProgressFromReport } = await import('@/lib/notifications')
  const { buildEventQualityReport } = await import('@/lib/eventQuality')
  const { EVENT_MACHINE } = await import('@/lib/eventVerification/machine')
  const { SUBMISSION_MACHINE } = await import('@/collections/UserSubmissions/machine')
  const { withActor } = await import('@/lib/stateMachine/actor')

  const payload = await getPayload({ config })
  const stamp = Date.now()

  const eventManager = await payload.create({
    collection: 'managers',
    data: {
      name: 'Priya Deshmukh',
      email: `priya.sample.${stamp}@example.com`,
      type: 'manager',
      notificationPreferences: {
        invitation: { frequency: 'Immediate', method: 'email' },
        event_verification: { frequency: 'Monthly', method: 'email' },
        event_registration: { frequency: 'Immediate', method: 'email' },
        open_items: { frequency: 'Monthly', method: 'email' },
      },
      contactDetails: [{ platform: 'whatsapp', identifier: '+91 98765 43210', verified: true }],
    },
  })
  const regionManager = await payload.create({
    collection: 'managers',
    data: {
      name: 'Rohan Patil',
      email: `rohan.sample.${stamp}@example.com`,
      type: 'manager',
    },
  })
  const country = await payload.create({
    collection: 'regions',
    data: {
      name: 'India',
      slug: `india-${stamp}`,
      level: 'country',
      mapboxId: `sample-in-${stamp}`,
      managers: [regionManager.id],
    },
  })
  const city = await payload.create({
    collection: 'regions',
    data: {
      name: 'Pune',
      slug: `pune-${stamp}`,
      level: 'city',
      mapboxId: `sample-pune-${stamp}`,
      parent: country.id,
      managers: [regionManager.id],
    },
  })

  let imageId: number | undefined
  try {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="100%" height="100%" fill="#2b6db5"/><text x="50%" y="50%" fill="#fff" font-family="sans-serif" font-size="32" text-anchor="middle" dominant-baseline="middle">Saturday Meditation</text></svg>`
    const image = await payload.create({
      collection: 'images',
      data: { alt: 'Saturday Morning Meditation banner' },
      file: {
        data: Buffer.from(svg, 'utf-8'),
        mimetype: 'image/svg+xml',
        name: `sample-event-${stamp}.svg`,
        size: Buffer.byteLength(svg),
      },
    })
    imageId = image.id
  } catch {
    // Image is optional. Continue without it.
  }

  const description = {
    root: {
      type: 'root',
      direction: 'ltr' as const,
      format: '' as const,
      indent: 0,
      version: 1,
      children: [
        {
          type: 'paragraph',
          direction: 'ltr',
          format: '',
          indent: 0,
          version: 1,
          children: [
            {
              type: 'text',
              version: 1,
              format: 0,
              text: 'A gentle weekly Sahaja Yoga meditation open to all. Experience cool vibrations, guided self-realisation, and a calm start to your weekend. No experience needed — just come as you are.',
            },
          ],
        },
      ],
    },
  }

  const event = await payload.create({
    collection: 'events',
    data: {
      title: 'Saturday Morning Sahaja Yoga Meditation',
      language: 'en',
      contactPhone: '+91 98765 43210',
      contactName: 'Priya Deshmukh',
      description,
      ...(imageId ? { images: [imageId] } : {}),
      eventType: 'offline',
      address: {
        street: '12 MG Road',
        room: '2nd Floor, Cultural Hall',
        postCode: '411001',
        country: 'IN',
        region: 'Maharashtra',
        city: 'Pune',
        latitude: 18.5204,
        longitude: 73.8567,
      },
      region: city.id,
      registrationMode: 'sahaj-atlas',
      registrationLimit: 30,
      registrationQuestions: {
        priorExperience: true,
        referralSource: true,
        healthInfo: true,
        accessibility: true,
        guests: true,
      },
      schedule: {
        firstDate: iso(-21),
        firstDate_tz: 'Asia/Calcutta',
        recurrenceType: 'WEEKLY',
        interval: 1,
        weekdays: ['SA'],
        endTime: '10:30',
        endingType: 'count',
        count: 52,
        exclusions: [{ startDate: iso(40), endDate: iso(42), reason: 'Diwali break' }],
      },
      manager: eventManager.id,
      _status: 'published',
      // Cast: the drafts-enabled create overload over-constrains an
      // inline literal. The runtime shape here is valid event data.
    } as unknown as Event,
  })

  // Put the event mid-escalation with a populated log, so the admin
  // notice banner and RecordTable show realistic data (skipVerifyHook
  // keeps these).
  const ref = (id: number, name: string) => ({ id, name })
  await payload.update({
    collection: 'events',
    id: event.id,
    overrideAccess: true,
    // The ladder's own writer, since this stands in for weeks of the job's runs.
    context: withActor({ skipVerifyHook: true }, EVENT_MACHINE, 'job:expireEvents'),
    data: {
      verificationStage: 'escalated',
      nextCheckAt: iso(13),
      activityLog: [
        buildVerificationEntry('import', ref(eventManager.id, eventManager.name!), iso(-35)),
        buildReminderEntry({
          stage: 'verified',
          level: 'due',
          role: 'manager',
          manager: ref(eventManager.id, eventManager.name!),
          channel: 'email',
          destination: eventManager.email,
          at: iso(-8),
        }),
        buildReminderEntry({
          stage: 'reminded',
          level: 'escalated',
          role: 'manager',
          manager: ref(eventManager.id, eventManager.name!),
          channel: 'email',
          destination: eventManager.email,
          at: iso(-1),
        }),
        buildReminderEntry({
          stage: 'reminded',
          level: 'escalated',
          role: 'region',
          region: 'Maharashtra',
          manager: ref(regionManager.id, regionManager.name!),
          channel: 'email',
          destination: regionManager.email,
          at: iso(-1),
        }),
      ],
    },
  })

  // Seed a few recent registrations (best-effort) so the email's
  // "Registrations (last 30 days)" row is populated.
  try {
    for (let i = 0; i < 8; i++) {
      await payload.create({
        collection: 'user-submissions',
        data: {
          type: 'registration',
          event: event.id,
          senderEmail: `seeker.sample.${stamp}@example.com`,
          status: 'accepted',
          uuid: `sample-reg-${stamp}-${i}`,
        },
        // A historical sign-up, authored settled: the fixture decides.
        context: withActor(undefined, SUBMISSION_MACHINE, 'import'),
      })
    }
  } catch {
    // Registrations are optional. The row is simply omitted without them.
  }

  const details = await buildEventEmailDetails({ payload, event })
  // Use the default auto-title templates, not the stored ones. A preview
  // only needs a representative list, and this keeps the script off `req`.
  const listingProgress = listingProgressFromReport(buildEventQualityReport(event)) ?? undefined

  const serverUrl = process.env.SAHAJCLOUD_URL || `http://localhost:${process.env.PORT || 3000}`
  return {
    eventId: event.id,
    eventTitle: event.title!,
    managerId: eventManager.id,
    managerName: eventManager.name!,
    managerEmail: eventManager.email,
    adminUrl: `${serverUrl}/admin/collections/events/${event.id}`,
    regionLine: `${city.name} → ${country.name} (region mgr ${regionManager.name})`,
    details,
    listingProgress,
  }
}

async function main() {
  const { createElement } = await import('react')
  const nodemailer = (await import('nodemailer')).default
  const { EventVerificationEmail } = await import('@/emails/EventVerificationEmail')
  const { renderEmail } = await import('@/plugins/email')
  const { reminderLinks } = await import('@/jobs/ExpireEvents/verifyUrl')
  const { subjectFor } = await import('@/lib/notifications/channels/email')
  const { formatLongDate } = await import('@/lib/notifications')
  const { EVENT_QUALITY_CHECK_METADATA } = await import('@/lib/eventQuality')

  const sample: SampleData = process.env.PERSIST_EVENT
    ? await persistSampleEvent()
    : {
        eventId: 1042,
        eventTitle: 'Saturday Morning Sahaja Yoga Meditation',
        managerId: 7,
        managerName: 'Priya Deshmukh',
        managerEmail: 'priya.deshmukh@example.com',
        details: {
          title: 'Saturday Morning Sahaja Yoga Meditation',
          locationLabel: 'Address',
          location: '12 MG Road, 2nd Floor, Cultural Hall, Pune, Maharashtra, IN 411001',
          schedule: 'Every week on Saturday at 9:26 AM',
          contact: 'Priya Deshmukh · +91 98765 43210',
          breaks: ['Diwali break: 21 Jul – 23 Jul 2026'],
          lastVerified: 'Wednesday, 12 March 2026',
          recentRegistrations: 8,
        },
        // Two open and two done, so the preview shows a part-filled bar
        // with names on both sides of it. Wording comes from the check
        // registry. See `@/lib/eventQuality/copy`.
        listingProgress: {
          open: [
            {
              key: 'title.quality',
              label: EVENT_QUALITY_CHECK_METADATA['title.quality'].label,
              detail:
                'The title repeats the day or time. The listing already shows this on its own, and a copy here goes stale as soon as the real field changes.',
            },
            {
              key: 'images.insufficient',
              label: EVENT_QUALITY_CHECK_METADATA['images.insufficient'].label,
              detail: EVENT_QUALITY_CHECK_METADATA['images.insufficient'].description,
            },
          ],
          done: [
            {
              key: 'description.missing',
              label: EVENT_QUALITY_CHECK_METADATA['description.missing'].passedLabel,
            },
            {
              key: 'description.quality',
              label: EVENT_QUALITY_CHECK_METADATA['description.quality'].passedLabel,
            },
          ],
          resolved: 2,
          total: 4,
        },
      }

  const secret = process.env.PAYLOAD_SECRET || 'preview-secret'

  const { transport, messageUrl } = createCaptureTransport()

  // Illustrative timing: a shared unpublish date in the future, "today"
  // once expired, and a sample "last verified" age and event-manager
  // contact card.
  const futureDeadline = formatLongDate(
    new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
  )
  const today = formatLongDate(new Date().toISOString())
  const sinceLastVerified = '3 months'
  const eventManager = {
    name: sample.managerName,
    contacts: [
      { label: 'Email', value: sample.managerEmail },
      { label: 'WhatsApp', value: '+91 98765 43210' },
    ],
  }
  const regionManager = {
    name: 'Rohan Patil',
    email: 'rohan.patil@example.com',
    region: 'Maharashtra',
  }

  // The event manager gets all four levels. Region managers get looped
  // in from escalated onward, with a different framing and the
  // manager's contacts. The manager combination carrying no
  // `regionManager` is the chain with nobody above the event, which
  // renders as the reminder did before #1193.
  const combos: {
    level: ReminderLevel
    audience: ReminderAudience
    regionManager?: typeof regionManager
  }[] = [
    { level: 'due', audience: 'manager', regionManager },
    { level: 'escalated', audience: 'manager', regionManager },
    { level: 'urgent', audience: 'manager', regionManager },
    { level: 'expired', audience: 'manager', regionManager },
    { level: 'due', audience: 'manager' },
    { level: 'escalated', audience: 'region' },
    { level: 'urgent', audience: 'region' },
    { level: 'expired', audience: 'region' },
  ]

  const previews: { label: string; url: string | false }[] = []
  for (const { level, audience, regionManager: replyTo } of combos) {
    // The same links ExpireEvents mints, per audience. Published events link to
    // the map; expired, unpublished ones do not.
    const links = await reminderLinks({
      event: { id: sample.eventId, title: sample.eventTitle },
      eventUrl:
        level === 'expired' ? null : `https://wemeditate.com/map#/!/events/${sample.eventId}`,
      managerId: sample.managerId,
      now: new Date(),
      role: audience,
      secret,
    })
    const body = await renderEmail(
      createElement(EventVerificationEmail, {
        name: audience === 'region' ? 'Rohan Patil' : sample.managerName,
        eventTitle: sample.eventTitle,
        ...links,
        level,
        audience,
        details: sample.details,
        // Passed for every combination. The template shows them only to
        // the event manager, since a region manager cannot act on the
        // listing.
        listingProgress: sample.listingProgress,
        deadline: level === 'expired' ? today : futureDeadline,
        sinceLastVerified,
        regionName: audience === 'region' ? 'Maharashtra' : undefined,
        eventManager: audience === 'region' ? eventManager : undefined,
        regionManager: replyTo,
      }),
    )
    const info = await transport.sendMail({
      from: 'Sahaj Atlas <dev@wemeditate.com>',
      to: audience === 'region' ? regionManager.email : sample.managerEmail,
      // The header the template's reply line promises — the whole point of
      // reviewing these in a real client rather than in a render test.
      ...(replyTo && { replyTo: [{ name: replyTo.name, address: replyTo.email }] }),
      subject: `[${audience}/${level}] ${subjectFor(level, audience, sample.eventTitle)}`,
      ...body,
    })
    previews.push({
      // Only the manager audience has two forms to tell apart: a region
      // manager is the contact, so their own copy never carries one.
      label: `${audience} · ${level}${audience === 'manager' && !replyTo ? ' · no region mgr' : ''}`,
      url: messageUrl(info),
    })
  }

  console.log('\n━━━ Event verification reminder previews ━━━\n')
  console.log(`Event:    "${sample.eventTitle}"`)
  console.log(`Manager:  ${sample.managerName} <${sample.managerEmail}>`)
  if (sample.adminUrl) console.log(`Admin:    ${sample.adminUrl}`)
  if (sample.regionLine) console.log(`Region:   ${sample.regionLine}`)
  if (!process.env.PERSIST_EVENT)
    console.log('(render-only — no database written; set PERSIST_EVENT=1 to seed the event)')
  console.log(
    `
Mailpit inbox (all messages): ${process.env.MAILPIT_URL ?? '(set MAILPIT_URL)'}`,
  )
  console.log('  credentials: MAILPIT_UI_AUTH in .env.claude.local — messages kept 7 days')
  console.log(`\nDirect preview links:`)
  for (const { label, url } of previews) console.log(`  ${label.padEnd(20)} ${url}`)
  console.log('')

  process.exit(0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
