/**
 * Operator script: send every manager email the login plugin composes — the
 * responsibility email in each shape, the sign-in link, and the bounce notice —
 * to a Mailpit capture inbox, for visual review. Prints a direct preview link
 * per scenario.
 *
 * Usage:
 *   DATABASE_URL=<a database holding the preview fixture> \
 *     pnpm tsx scripts/preview-manager-emails.ts
 *
 * Any local dev database holds the fixture (`src/fixture`, loaded at boot), as
 * does a Railway PR preview's.
 *
 * ⚠ **It drives the real composition against the fixture, inside one
 * transaction it rolls back.** A responsibility email reads a lot — the
 * nearest region manager, a region's class count, the site a class is on,
 * whether a website shows the map — and a stub answering all of it drifted the
 * day it was written. So each scenario creates its reader, names them on
 * fixture rows, and calls `composeResponsibilityEmails` as the queue does;
 * nothing it writes survives the run. It refuses a database without the
 * fixture, so it cannot be pointed at production by mistake.
 *
 * The bounce notice renders its template directly: `recordEmailBounce` reads
 * outside any transaction, so it could not see a reader this script made.
 */

import type { Payload, PayloadRequest } from 'payload'
import { createElement } from 'react'

import { CLIENT_IDS } from '@/fixture/clients'
import { PAGE } from '@/fixture/content-ids'
import { EVENT_IDS } from '@/fixture/events'
import { ID } from '@/fixture/ids'
import { REGION_IDS } from '@/fixture/regions'
import { primaryPageUrl } from '@/lib/clients/site'
import { loadEnvFiles } from '@/lib/utilities/loadEnvFiles'

import { exitAfterFlush, loadPayloadWithoutSchemaChanges } from './lib/payloadBoot'
import { createCaptureTransport } from './mailpit-transport'

// Shell env wins, then .env.local, then .env (see seeds/env.ts).
loadEnvFiles()

/** Who assigns everything below. */
const ASSIGNER = { id: ID.managers.admin, name: 'Anna Schmidt', email: 'anna.schmidt@example.org' }

type Collection = 'clients' | 'events' | 'pages' | 'regions'

interface Scenario {
  label: string
  note: string
  /** Named on these, as the queue records it. */
  managed?: Partial<Record<Collection, number[]>>
  /** Of `managed.events`, the classes created with the reader already on them. */
  created?: number[]
  /** Roles added, per locale. */
  roles?: Record<string, string[]>
}

const SCENARIOS: Scenario[] = [
  {
    label: 'class · added with them on it',
    note: 'an assigner creates a class and names the reader its contact person',
    managed: { events: [EVENT_IDS.thursday] },
    created: [EVENT_IDS.thursday],
  },
  {
    label: 'class · handed over, no public contact',
    note: 'an existing online class passed to the reader; seekers see no phone or email',
    managed: { events: [EVENT_IDS.onlineDaily] },
  },
  {
    label: 'classes · three, one flagged, one not on the map',
    note: 'each class gets its own card',
    managed: { events: [EVENT_IDS.thursday, EVENT_IDS.garden, EVENT_IDS.draft] },
  },
  {
    label: 'classes · five',
    note: 'every class keeps its own card, however many there are',
    managed: {
      events: [
        EVENT_IDS.thursday,
        EVENT_IDS.onlineDaily,
        EVENT_IDS.garden,
        EVENT_IDS.reminded,
        EVENT_IDS.escalated,
      ],
    },
  },
  {
    label: 'region',
    note: 'made region manager of a city',
    managed: { regions: [ID.regions.city] },
  },
  {
    label: 'website · map installed',
    note: 'asked to look after a site that already shows the map',
    managed: { clients: [ID.clients.first] },
  },
  {
    label: 'website · map not installed yet',
    note: 'asked to look after a site that has not put the map up',
    managed: { clients: [ID.clients.second] },
  },
  {
    label: 'website · live, two things to fix',
    note: 'the map is too small to browse, and a search check fails: the Status row lists both',
    managed: { clients: [CLIENT_IDS.tooSmall] },
  },
  {
    label: 'app · map works',
    note: 'asked to look after a mobile app that shows the map',
    managed: { clients: [CLIENT_IDS.atlasApp] },
  },
  {
    label: 'app · nobody opened the map for a long while',
    note: 'asked to look after a mobile app whose map went quiet',
    managed: { clients: [CLIENT_IDS.quietApp] },
  },
  {
    label: 'atlas · region, website and classes together',
    note: 'several kinds in one save: one email, a heading per kind',
    managed: {
      regions: [ID.regions.city],
      clients: [ID.clients.second],
      events: [EVENT_IDS.thursday, EVENT_IDS.garden],
    },
  },
  {
    label: 'we meditate · page',
    note: 'asked to look after a page on the We Meditate website',
    managed: { pages: [PAGE.welcome] },
  },
  {
    label: 'we meditate · role',
    note: 'given a role and nothing to look after',
    roles: { fr: ['web-translator'] },
  },
  {
    label: 'two projects at once',
    note: 'a class and a role in one save: one email per project',
    managed: { events: [EVENT_IDS.thursday] },
    roles: { fr: ['web-translator'] },
  },
]

async function main() {
  const payload = await loadPayloadWithoutSchemaChanges()
  // After the boot, like the config: these reach `serverEnv`, which reads the
  // environment once, on import.
  const { createLocalReq, initTransaction, killTransaction } = await import('payload')
  const { managersLogin } = await import('@/collections/Managers/login')
  const { composeResponsibilityEmails, SIGNIN_VALID_FOR } = await import('@/plugins/login')
  const { generateEmail, SIGNIN_SUBJECT } = await import('@/plugins/login/mail')
  const { BounceNoticeEmail, bounceNoticeSubject } = await import('@/emails/BounceNoticeEmail')
  const { renderEmail } = await import('@/plugins/email')

  await refuseWithoutFixture(payload)

  const { capture, report } = createCaptureTransport()
  /** Every scenario is read by one person, so only the sender varies. */
  const send = (
    scenario: { label: string; note: string },
    mail: { from?: string; html: string; replyTo?: string; subject: string; text: string },
  ) =>
    capture(scenario, {
      ...mail,
      from: mail.from ?? 'SahajCloud preview <dev@wemeditate.com>',
      to: 'Maria Rossi <maria.rossi@example.org>',
    })

  const req = await createLocalReq({}, payload)
  await initTransaction(req)
  try {
    await dressFixture(payload, req)
    for (const [index, scenario] of SCENARIOS.entries()) {
      // A request of its own in the same transaction: reads memoize on the
      // request, and a memo from before a write would print the old row.
      const scenarioReq = await createLocalReq({}, payload)
      scenarioReq.transactionID = req.transactionID
      const reader = await createReader(payload, scenarioReq, index)
      await assign(payload, scenarioReq, reader.id, scenario)
      const mails = await composeResponsibilityEmails({
        assigner: ASSIGNER,
        config: managersLogin,
        doc: reader,
        only: {
          managed: scenario.managed,
          created: scenario.created ? { events: scenario.created } : undefined,
          roles: scenario.roles,
          by: ASSIGNER.id,
        },
        payload,
        req: scenarioReq,
      })
      if (mails.length === 0) throw new Error(`${scenario.label}: the email named nothing`)
      for (const mail of mails) {
        // One email per project: name the product when there are several.
        const product = mail.from.match(/ via (.*?) </)?.[1]
        const label = mails.length > 1 ? `${scenario.label} (${product})` : scenario.label
        await send({ label, note: scenario.note }, mail)
      }
    }
  } finally {
    await killTransaction(req)
  }

  const signInArgs = {
    doc: { id: 42, email: 'maria.rossi@example.org', name: 'Maria Rossi' },
    project: 'sahaj-atlas' as const,
    signInUrl: `${process.env.SAHAJCLOUD_URL ?? ''}${managersLogin.requestPagePath}?token=PREVIEW`,
    validFor: SIGNIN_VALID_FOR,
  }
  await send(
    { label: 'sign-in link', note: 'what anyone who asks for a link gets' },
    { subject: SIGNIN_SUBJECT, ...(await generateEmail(signInArgs)) },
  )

  const server = process.env.SAHAJCLOUD_URL ?? 'http://localhost:3000'
  const bounced = { email: 'maria.rosi@exmaple.org', name: 'Maria Rossi' }
  const bounceNotices = [
    {
      label: 'bounce · to the region manager',
      note: 'a class email bounced; the nearest region manager is told',
      props: {
        name: 'Jean Moreau',
        project: 'sahaj-atlas' as const,
        bounced: { ...bounced, url: null },
        items: [{ kind: 'class' as const, title: 'Thursday Evening Meditation', url: server }],
        region: 'Lyon',
        supportEmail: 'contact@sydevelopers.com',
      },
    },
    {
      label: 'bounce · a page, to support',
      note: 'a page has no region manager above it, so support is told',
      props: {
        name: 'SahajCloud support',
        project: 'wemeditate-web' as const,
        bounced: { ...bounced, url: server },
        items: [{ kind: 'page' as const, title: 'Welcome to meditation', url: server }],
        region: null,
        supportEmail: 'contact@sydevelopers.com',
      },
    },
    {
      label: 'bounce · to support',
      note: 'nobody nearer could be told; support gets the account link too',
      props: {
        name: 'SahajCloud support',
        project: 'sahaj-atlas' as const,
        bounced: { ...bounced, url: server },
        items: [{ kind: 'website or app' as const, title: 'Sahaja Yoga Lyon', url: server }],
        region: null,
        supportEmail: 'contact@sydevelopers.com',
      },
    },
  ]
  for (const { label, note, props } of bounceNotices) {
    await send(
      { label, note },
      {
        subject: bounceNoticeSubject(props),
        ...(await renderEmail(createElement(BounceNoticeEmail, props))),
      },
    )
  }

  report('Manager email previews', [`\nIcons and links resolve against: ${server}`])
  exitAfterFlush(0)
}

/** Stop unless the fixture's admin is there: the one proof this is not production. */
async function refuseWithoutFixture(payload: Payload) {
  const admin = await payload
    .findByID({ collection: 'managers', id: ID.managers.admin, depth: 0, overrideAccess: true })
    .catch(() => null)
  if (!admin?.email?.endsWith('@fixture.invalid')) {
    console.error('This database holds no preview fixture. Point DATABASE_URL at a dev database.')
    process.exit(1)
  }
}

/** Real-looking names for the rows the emails print, so the copy reads as it will. */
async function dressFixture(payload: Payload, req: PayloadRequest) {
  const write = (collection: Collection | 'managers', id: number, data: Record<string, unknown>) =>
    payload.db.updateOne({ collection, id, data, req, returning: false })

  await write('managers', ID.managers.regionManager, {
    name: 'Jean Moreau',
    email: 'jean.moreau@example.org',
  })
  await write('regions', ID.regions.country, { name: 'France' })
  await write('regions', REGION_IDS.region, { name: 'Auvergne-Rhône-Alpes' })
  await write('regions', ID.regions.city, { name: 'Lyon' })
  await write('regions', ID.regions.venue, { name: 'Maison des Associations' })
  await write('regions', REGION_IDS.citySecond, { name: 'Villeurbanne' })
  for (const [id, title, domain, page] of [
    [ID.clients.first, 'Sahaja Yoga France', 'sahajayoga.fr', '/cours-de-meditation'],
    [ID.clients.second, 'Sahaja Yoga Lyon', 'sahajayoga-lyon.fr', '/carte'],
  ] as const) {
    // Groups are written whole, or their other columns are cleared. A class's
    // site is read off the verified domain, so that one changes too.
    const { canonical, site } = await payload.findByID({
      collection: 'clients',
      id,
      depth: 0,
      overrideAccess: true,
      req,
      select: { canonical: true, site: true },
    })
    // One record per page, keyed by its address, so a new domain and page re-key the
    // atlas address's own record as well as re-stamping the host inside it.
    const pages = Object.fromEntries(
      Object.entries(canonical?.pages ?? {}).map(([key, record]) => {
        const setup = key === primaryPageUrl(site)
        if (!setup) return [key, record]
        return [
          `https://${domain}${page}`,
          record.verified
            ? { ...record, verified: { ...record.verified, domain, mount: page } }
            : record,
        ]
      }),
    )
    await write('clients', id, {
      title,
      label: title,
      site: { ...site, domain, page },
      canonical: { ...canonical, pages },
    })
  }

  // The narrow site's own install is otherwise sound, so one search failure gives it a second issue.
  const narrow = await payload.findByID({
    collection: 'clients',
    id: CLIENT_IDS.tooSmall,
    depth: 0,
    overrideAccess: true,
    req,
    select: { canonical: true, site: true },
  })
  const narrowKey = primaryPageUrl(narrow.site)
  const narrowPage = narrowKey ? narrow.canonical?.pages?.[narrowKey] : undefined
  const seo = narrowPage?.seo
  if (narrowKey && narrowPage && seo) {
    await write('clients', CLIENT_IDS.tooSmall, {
      canonical: {
        ...narrow.canonical,
        pages: {
          ...narrow.canonical?.pages,
          [narrowKey]: {
            ...narrowPage,
            seo: {
              ...seo,
              results: seo.results.map((result) =>
                result.check === 'title' ? { ...result, status: 'fail' as const } : result,
              ),
            },
          },
        },
      },
    })
  }

  const lyon = {
    country: 'FR',
    region: 'Auvergne-Rhône-Alpes',
    city: 'Lyon',
    postCode: '69004',
  }
  await write('events', EVENT_IDS.thursday, {
    title: 'Thursday Evening Meditation',
    contactName: 'Maria',
    contactPhone: '+33 6 12 34 56 78',
    contactEmail: 'maria.rossi@example.org',
    address: {
      ...lyon,
      venueName: 'Maison des Associations',
      street: '28 Rue Denfert-Rochereau',
      latitude: 45.7772,
      longitude: 4.8273,
    },
  })
  await write('events', EVENT_IDS.onlineDaily, { title: 'Morning Meditation Online' })
  await write('events', EVENT_IDS.garden, {
    title: 'Saturday Morning Meditation',
    address: {
      ...lyon,
      venueName: null,
      street: '12 Place Bellecour',
      latitude: 45.7578,
      longitude: 4.832,
    },
    // Visitors said it no longer meets, and the map took it down.
    systemMeta: { communityFeedback: { confirmations: 0, denials: 6 } },
  })
  await write('events', EVENT_IDS.draft, {
    title: 'Tuesday Lunchtime Meditation',
    address: {
      ...lyon,
      venueName: null,
      street: '5 Rue Mercière',
      latitude: 45.7625,
      longitude: 4.8317,
    },
  })
  await write('events', EVENT_IDS.reminded, { title: 'Monthly Introduction Evening' })
  await write('events', EVENT_IDS.escalated, { title: 'Sunday Family Meditation' })
}

/** A new account, as an assigner's first save would leave it. */
async function createReader(payload: Payload, req: PayloadRequest, index: number) {
  const doc = await payload.db.create({
    collection: 'managers',
    data: {
      name: 'Maria Rossi',
      email: `maria.rossi.${index}@example.org`,
      type: 'manager',
      _verified: false,
    },
    req,
    returning: true,
  })
  return { ...doc, id: doc.id as number, email: doc.email as string, name: doc.name as string }
}

/** Name the reader on what the scenario lists, as the assigner's saves would. */
async function assign(payload: Payload, req: PayloadRequest, readerId: number, scenario: Scenario) {
  for (const [collection, ids] of Object.entries(scenario.managed ?? {}) as [
    Collection,
    number[],
  ][]) {
    for (const id of ids) {
      if (collection === 'events') {
        await payload.db.updateOne({
          collection,
          id,
          data: { manager: readerId },
          req,
          returning: false,
        })
        continue
      }
      // A region or a website keeps its other managers: the nearest one is who
      // a class email offers to write to.
      const current = (await payload.findByID({
        collection,
        id,
        depth: 0,
        overrideAccess: true,
        req,
        select: { managers: true },
      })) as { managers?: (number | { id: number })[] | null }
      const managers = (current.managers ?? []).map((each) =>
        typeof each === 'object' ? each.id : each,
      )
      await payload.db.updateOne({
        collection,
        id,
        data: { managers: [...managers, readerId] },
        req,
        returning: false,
      })
    }
  }
  // Through the Local API: the adapter's own write does not reach a localized
  // `hasMany` select. `context.seed` keeps the queue out of it.
  for (const [locale, roles] of Object.entries(scenario.roles ?? {})) {
    await payload.update({
      collection: 'managers',
      id: readerId,
      data: { roles: roles as never },
      locale: locale as never,
      overrideAccess: true,
      context: { seed: true },
      req,
    })
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
