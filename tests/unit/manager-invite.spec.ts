/**
 * The responsibility email: what it may claim, how it is branded, and what it
 * mints (#839).
 *
 * Reachable without a Payload bootstrap:
 *
 * - `summarizeGrants` — the roles and managed documents an email names, split
 *   by project, narrowed to what was newly assigned when the queue sends it,
 *   and the locale isolation that keeps its roles read from repointing a
 *   caller's request.
 * - `composeResponsibilityEmails` — the emails: one per project, each link's
 *   target, and the AUDIENCE of the token in it, asserted on the wire rather
 *   than the template.
 *
 * ⚠ The fake `payload` below emulates `createLocalReq`'s one load-bearing
 * behaviour: it assigns `locale` onto the request object it is handed. Without
 * that, the isolation test would pass against the defect it exists to catch.
 */
import type { Payload, PayloadRequest } from 'payload'

import { decodeJwt } from 'jose'
import { describe, expect, it } from 'vitest'

import { managersLogin, MANAGER_SIGNIN_PATH } from '@/collections/Managers/login'
import { readResponsibilityTags } from '@/plugins/email'
import { LINK_VALID_FOR, readLinkToken, summarizeGrants } from '@/plugins/login'
import { composeResponsibilityEmails } from '@/plugins/login/invite'
import { readFollowToken } from '@/plugins/login/token'

const SECRET = 'invite-spec-secret'

/** The one collection the summary can describe. Spread into every call below. */
const managers = { collection: 'managers', id: 1 }

type Where = { and?: { id?: { in?: number[] } }[] }
type FindArgs = {
  collection?: string
  locale?: string
  req?: { locale?: string; transactionID?: string }
  select?: Record<string, true>
  where?: Where
}

/** A managed document: its id, title, public page, and (for events) its stage. */
type Doc = {
  id: number
  title: string
  url?: string
  verificationStage?: string
  /** The stored vote tally, which is what says a class was adopted after a denial. */
  systemMeta?: { communityFeedback?: { confirmations: number; denials: number } }
  /** Any other stored field the case needs. */
  fields?: Record<string, unknown>
}
type Managed = Partial<Record<'events' | 'pages' | 'regions', Doc[]>>

/**
 * The three joins `Managers` declares and the target collections' config, as
 * far as the summary reads them. Regions nest, so they carry the
 * self-referential `parent` field document-level access inherits through.
 */
const collection = (plural: string, singular: string, titleField: string, nests = false) => ({
  config: {
    admin: { useAsTitle: titleField },
    labels: { plural, singular },
    fields: [],
    flattenedFields: nests ? [{ name: 'parent', type: 'relationship', relationTo: 'regions' }] : [],
  },
})

const COLLECTIONS = {
  managers: {
    config: {
      fields: [
        { name: 'roles', type: 'select', options: [] },
        { name: 'managedPages', type: 'join', collection: 'pages', on: 'managers' },
        { name: 'managedRegions', type: 'join', collection: 'regions', on: 'managers' },
        { name: 'managedEvents', type: 'join', collection: 'events', on: 'manager' },
      ],
    },
  },
  pages: collection('Pages', 'Page', 'title'),
  regions: collection('Regions', 'Region', 'name', true),
  events: collection('Events', 'Event', 'title'),
}

/** A `payload` answering the roles read, and a `find` per managed collection. */
function fakePayload(roles: unknown, managed: Managed = {}) {
  const reads: FindArgs[] = []

  const payload = {
    secret: SECRET,
    collections: COLLECTIONS,
    findByID: async (args: FindArgs) => {
      reads.push(args)
      // What `createLocalReq` does, and the whole reason `localeIsolatedReq`
      // exists: the locale is written onto the caller's own request object.
      if (args.req && args.locale) args.req.locale = args.locale
      return { roles }
    },
    find: async (args: FindArgs) => {
      reads.push(args)
      const only = args.where?.and?.[1]?.id?.in
      const titleField = args.collection === 'regions' ? 'name' : 'title'
      const docs = (managed[args.collection as keyof Managed] ?? [])
        .filter((doc) => !only || only.includes(doc.id))
        .map((doc) => ({
          id: doc.id,
          [titleField]: doc.title,
          webUrl: doc.url ?? null,
          verificationStage: doc.verificationStage,
          systemMeta: doc.systemMeta,
          ...doc.fields,
        }))
      return { docs }
    },
  } as unknown as Payload

  return { payload, reads }
}

const BERLIN: Doc = { id: 1, title: 'Berlin', url: 'https://atlas.test/berlin' }
const TUESDAY: Doc = { id: 7, title: 'Tuesday Evening Meditation', url: 'https://atlas.test/7' }
const DRAFT: Doc = { id: 8, title: 'Sunday Workshop' }
const FINISHED: Doc = { id: 9, title: 'Summer Retreat', verificationStage: 'finished' }
/** Adopted after the community voted it down — the tally is what survives the adoption. */
const FLAGGED: Doc = {
  id: 10,
  title: 'Thursday Morning',
  systemMeta: { communityFeedback: { confirmations: 0, denials: 6 } },
}
/** One dissenter among twenty: below the threshold, so it was never taken down. */
const DISPUTED: Doc = {
  id: 11,
  title: 'Friday Evening',
  systemMeta: { communityFeedback: { confirmations: 20, denials: 1 } },
}

describe('summarizeGrants', () => {
  const summarize = (roles: unknown, managed: Managed = {}, extra: Record<string, unknown> = {}) =>
    summarizeGrants({
      ...managers,
      payload: fakePayload(roles, managed).payload,
      type: 'manager',
      ...extra,
    })

  it('renders role LABELS per locale, most roles first', async () => {
    const [app] = await summarize({ en: ['meditations-editor'], fr: ['path-editor'] })

    // Path Editor and Meditations Editor are both We Meditate App roles.
    expect(app).toMatchObject({
      project: 'wemeditate-app',
      grants: [
        { locale: 'English', roles: ['Meditations Editor'] },
        { locale: 'French', roles: ['Path Editor'] },
      ],
    })
  })

  it('lists every document naming the manager, linked where it is public', async () => {
    // No stored role: on Sahaj Atlas the listings below ARE the role, so the
    // summary names them and has no grant to report.
    const { payload, reads } = fakePayload({}, { regions: [BERLIN], events: [TUESDAY, DRAFT] })

    const [atlas, ...rest] = await summarizeGrants({ ...managers, payload, type: 'manager' })

    expect(rest).toEqual([])
    expect(atlas).toEqual({
      project: 'sahaj-atlas',
      fullAccess: false,
      grants: [],
      responsibilities: [
        {
          collection: 'regions',
          label: 'Regions',
          singular: 'Region',
          items: [{ id: BERLIN.id, title: 'Berlin', url: BERLIN.url }],
        },
        {
          collection: 'events',
          label: 'Events',
          singular: 'Event',
          // No details: `describe` is off unless the caller renders them.
          items: [
            { id: TUESDAY.id, title: TUESDAY.title, url: TUESDAY.url },
            { id: DRAFT.id, title: DRAFT.title, url: null },
          ],
        },
      ],
    })
    // Each join asks its own collection for the documents naming this manager.
    expect(reads.find((read) => read.collection === 'events')?.where?.and?.[0]).toEqual({
      manager: { in: [1] },
    })
    expect(reads.find((read) => read.collection === 'regions')?.where?.and?.[0]).toEqual({
      managers: { in: [1] },
    })
  })

  it('marks a class the community had voted down, from the tally the adoption left', async () => {
    const { payload } = fakePayload({}, { events: [TUESDAY, FLAGGED, DISPUTED], regions: [BERLIN] })

    // ⚠ Only the email asks for details: the preview sign-in picker
    // summarises up to 25 accounts to print one line each, and would pay for a
    // region-manager walk per class it renders nothing from.
    const [atlas] = await summarizeGrants({
      ...managers,
      describe: true,
      payload,
      type: 'manager',
    })
    const items = atlas!.responsibilities.find((r) => r.collection === 'events')!.items
    const flagged = (doc: Doc) => {
      const details = items.find((item) => item.id === doc.id)!.details
      return details?.kind === 'event' && details.flagged
    }

    // The adoption already moved it to `verified`, so the stage cannot say this
    // and the stored denials are what do.
    expect(flagged(FLAGGED)).toBe(true)
    expect(flagged(TUESDAY)).toBe(false)

    // The email's flagged line says the class was taken off the map, so it has
    // to ask what took it off: one denial among twenty never reached the
    // threshold, and the listing stood throughout.
    expect(flagged(DISPUTED)).toBe(false)
  })

  it('says what a seeker can reach, and only what the listing shows them', async () => {
    const shown: Doc = {
      id: 12,
      title: 'Shown',
      fields: { allowContact: true, contactName: 'Ana', contactPhone: '+33 1' },
    }
    // The fields are filled, but the listing withholds them from seekers.
    const hidden: Doc = {
      id: 13,
      title: 'Hidden',
      fields: { allowContact: false, contactName: 'Ana', contactPhone: '+33 1' },
    }
    // A name alone reaches nobody.
    const nameOnly: Doc = {
      id: 14,
      title: 'Name only',
      fields: { allowContact: true, contactName: 'Ana' },
    }
    const { payload } = fakePayload({}, { events: [shown, hidden, nameOnly] })

    const [atlas] = await summarizeGrants({ ...managers, describe: true, payload, type: 'manager' })
    const seekers = atlas!.responsibilities[0]!.items.map((item) =>
      item.details?.kind === 'event' ? item.details.seekers : undefined,
    )

    expect(seekers).toEqual(['Ana · +33 1', null, null])
  })

  it('tells a class created with the reader from one handed over', async () => {
    const { payload } = fakePayload({}, { events: [TUESDAY, DRAFT] })

    const [atlas] = await summarizeGrants({
      ...managers,
      describe: true,
      only: { managed: { events: [TUESDAY.id, DRAFT.id] }, created: { events: [DRAFT.id] } },
      payload,
      type: 'manager',
    })
    const created = atlas!.responsibilities[0]!.items.map(
      (item) => item.details?.kind === 'event' && item.details.created,
    )

    expect(created).toEqual([false, true])
  })

  it('splits what it names by project — one invitation each', async () => {
    const parts = await summarize(
      { fr: ['web-translator'] },
      { events: [TUESDAY], pages: [{ id: 3, title: 'About' }] },
    )

    expect(parts.map((part) => part.project)).toEqual(['wemeditate-web', 'sahaj-atlas'])
    expect(parts[0]).toMatchObject({
      grants: [{ locale: 'French', roles: ['Web Translator'] }],
      responsibilities: [{ label: 'Pages' }],
    })
    expect(parts[1]).toMatchObject({
      grants: [],
      responsibilities: [{ label: 'Events' }],
    })
  })

  it('files pages under the We Meditate project the manager holds a role in', async () => {
    // Pages sit in both We Meditate projects. A Path Editor's go with the App.
    const [part] = await summarize(
      { en: ['path-editor'] },
      { pages: [{ id: 3, title: 'About' }] },
      {
        only: { managed: { pages: [3] } },
      },
    )

    expect(part?.project).toBe('wemeditate-app')
  })

  it('files pages under We Meditate Web when no role says otherwise', async () => {
    const [part] = await summarize({}, { pages: [{ id: 3, title: 'About' }] })

    expect(part?.project).toBe('wemeditate-web')
  })

  it('leaves out a finished event — there is nothing left to look after', async () => {
    const [part] = await summarize({}, { events: [TUESDAY, FINISHED] })

    expect(part?.responsibilities[0]?.items.map((item) => item.title)).toEqual([TUESDAY.title])
  })

  it('names only what was queued, and only while it is still held', async () => {
    const parts = await summarize(
      { en: ['web-translator'] },
      { regions: [BERLIN], events: [TUESDAY, DRAFT] },
      {
        only: {
          // `path-editor` was queued, then taken away before the send. The
          // held `web-translator` and Berlin were never queued, so neither is
          // named either.
          roles: { en: ['path-editor'] },
          managed: { events: [TUESDAY.id] },
        },
      },
    )

    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({
      project: 'sahaj-atlas',
      grants: [],
      responsibilities: [{ items: [{ title: TUESDAY.title, url: TUESDAY.url }] }],
    })
  })

  it('names full access for an admin and reads no roles — but still lists what they manage', async () => {
    const { payload, reads } = fakePayload({ en: ['meditations-editor'] }, { regions: [BERLIN] })

    const [part] = await summarizeGrants({ ...managers, payload, type: 'admin' })

    expect(part).toMatchObject({ project: 'sahaj-atlas', fullAccess: true, grants: [] })
    expect(part?.responsibilities[0]?.items[0]?.title).toBe('Berlin')
    expect(reads.some((read) => read.select?.roles)).toBe(false)
  })

  it('gives an admin with nothing to list one summary, under their own project', async () => {
    const parts = await summarizeGrants({
      ...managers,
      current: 'sahaj-atlas',
      payload: fakePayload({}).payload,
      type: 'admin',
    })

    expect(parts).toEqual([
      { project: 'sahaj-atlas', fullAccess: true, grants: [], responsibilities: [] },
    ])
  })

  it('describes nothing for a collection whose roles it cannot read', async () => {
    // `hydrateLocalizedRoles` reads `managers` by id. For any other served
    // collection that would be a stranger's roles — so it must not read at all.
    const { payload, reads } = fakePayload({ en: ['path-editor'] })

    const parts = await summarizeGrants({ collection: 'clients', id: 1, payload, type: 'manager' })

    expect(parts).toEqual([
      { project: undefined, fullAccess: false, grants: [], responsibilities: [] },
    ])
    expect(reads).toHaveLength(0)
  })

  it('leaves the caller’s own locale alone', async () => {
    const { payload, reads } = fakePayload({ en: ['path-editor'] })
    const req = { locale: 'de' } as PayloadRequest

    await summarizeGrants({ ...managers, payload, req, type: 'manager' })

    // The read asked for every locale...
    expect(reads.find((read) => read.select?.roles)?.locale).toBe('all')
    // ...on a COPY, so the operation that called us keeps its own (#609).
    expect(req.locale).toBe('de')
  })
})

describe('composeResponsibilityEmails', () => {
  const doc = (overrides: Record<string, unknown> = {}) => ({
    id: 7,
    email: 'jo@example.com',
    name: 'Jo',
    type: 'manager',
    currentProject: null,
    _verified: false,
    ...overrides,
  })

  const compose = (
    roles: unknown,
    managed: Managed,
    overrides?: Record<string, unknown>,
    extra: Partial<Parameters<typeof composeResponsibilityEmails>[0]> = {},
  ) =>
    composeResponsibilityEmails({
      config: managersLogin,
      doc: doc(overrides),
      payload: fakePayload(roles, managed).payload,
      ...extra,
    })

  /** Every page link in a body, decoded and verified. */
  const pageLinks = async (html = '') =>
    Promise.all(
      [...html.matchAll(new RegExp(`${MANAGER_SIGNIN_PATH}\\?token=([\\w.%-]+)`, 'g'))].map(
        async ([, token]) => {
          const raw = decodeURIComponent(token!)
          const result = await readLinkToken(raw, SECRET)
          return { aud: decodeJwt(raw).aud, ...(result.status === 'valid' ? result.claims : {}) }
        },
      ),
    )

  it('signs every admin link in as a reusable page link, never an invitation', async () => {
    const [mail] = await compose({}, { events: [TUESDAY] })
    const links = await pageLinks(mail?.html)

    expect(mail?.html).not.toContain('/admin/managers/verify/')
    expect(links.length).toBeGreaterThan(0)
    expect(new Set(links.map((link) => link.aud))).toEqual(new Set(['manager-link']))
    expect(links.map((link) => link.to)).toContain('/admin/collections/events/7')
    // The footer's settings link opens the tab holding Notification Preferences.
    expect(links).toContainEqual(
      expect.objectContaining({ to: '/admin/account', tab: 'Contact', userId: 7 }),
    )
  })

  it('sends a public page through the follow route, which records the click', async () => {
    const [mail] = await compose({}, { events: [TUESDAY] })

    const token = mail?.html.match(/\/api\/managers\/follow\?link=([\w.%-]+)/)?.[1]
    expect(token, 'no follow link in the body').toBeDefined()
    const result = await readFollowToken(decodeURIComponent(token!), SECRET)
    expect(result.status === 'valid' && result.claims).toMatchObject({
      url: TUESDAY.url,
      userId: 7,
    })
    // The public address itself never appears bare, or a click would go unrecorded.
    expect(mail?.html).not.toContain(`href="${TUESDAY.url}"`)
  })

  it('links the same pages whether or not an email has reached the reader before', async () => {
    const targets = async (verified: boolean) => {
      const [mail] = await compose({}, { regions: [BERLIN] }, { _verified: verified })
      return (await pageLinks(mail?.html)).map((link) => link.to)
    }

    // Any click confirms the address, so there is no confirmation step to swap in.
    expect(await targets(false)).toEqual(await targets(true))
  })

  it('sends one email per project, each branded and naming only its own part', async () => {
    const mails = await compose(
      { fr: ['web-translator'] },
      { events: [TUESDAY], pages: [{ id: 3, title: 'About' }] },
      // A current project matching neither half changes nothing.
      { currentProject: 'wemeditate-app' },
    )

    expect(mails).toHaveLength(2)
    expect(mails[0]?.from).toMatch(/^WeMeditate Web </)
    expect(mails[1]?.from).toMatch(/^Sahaj Atlas </)
    expect(mails[0]?.subject).toContain('About')
    expect(mails[0]?.html).toContain('French')
    expect(mails[0]?.html).not.toContain(TUESDAY.title)
    expect(mails[1]?.html).not.toContain('French')
  })

  it('sends as the assigner, with replies to them, and never back to the reader', async () => {
    const anna = { id: 3, name: 'Anna Schmidt', email: 'anna@example.com' }
    const [byAnna] = await compose({}, { regions: [BERLIN] }, {}, { assigner: anna })
    const [bySelf] = await compose(
      {},
      { regions: [BERLIN] },
      {},
      { assigner: { id: 7, name: 'Jo', email: 'jo@example.com' } },
    )

    expect(byAnna?.from).toMatch(/^Anna Schmidt via Sahaj Atlas </)
    expect(byAnna?.replyTo).toBe(anna.email)
    expect(bySelf?.replyTo).toBeUndefined()
  })

  it('tags each email with its reader, its assigner and what it named, for a bounce', async () => {
    const [mail] = await compose(
      {},
      { regions: [BERLIN], events: [TUESDAY] },
      {},
      { assigner: { id: 3, name: 'Anna' } },
    )
    const tags = Object.fromEntries(mail!.tags.map((tag) => [tag.name, tag.value]))

    expect(readResponsibilityTags(tags)).toEqual({
      assigner: 3,
      documents: { events: [TUESDAY.id], regions: [BERLIN.id] },
      manager: 7,
      project: 'sahaj-atlas',
    })
  })

  it('composes nothing when there is nothing to name', async () => {
    expect(await compose({}, { events: [FINISHED] })).toEqual([])
  })
})

describe('LINK_VALID_FOR', () => {
  it('is derived from the TTL, so the copy cannot outlive the token', () => {
    expect(LINK_VALID_FOR).toBe('30 days')
  })
})
