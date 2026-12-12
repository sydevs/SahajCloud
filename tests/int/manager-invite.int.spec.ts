/**
 * The responsibility email, end to end (#839).
 *
 * The sibling of `manager-magic-link.int.spec.ts`, and the same discipline: the
 * link is read out of the captured EMAIL rather than rebuilt from the token this
 * file could sign itself, so a template that embedded no link at all would fail
 * here rather than pass.
 *
 * ⚠ **What is asserted is the SEND, not the template.** `manager-invite.spec.ts`
 * covers the composer and the grant summary without a bootstrap. What only a
 * booted Payload can show is the queue: that a create sends nothing, that an
 * assignment queues and the task sends it once the delay has passed, and that
 * following any link in it flips `_verified` and — through the sign-in page —
 * mints a session.
 *
 * The one property `manager-verification.int.spec.ts` held alone — an account
 * whose address is unconfirmed refused a session, and admitted after — is
 * asserted below against the real redeem route. Managers hold no password since
 * #840, so the refusal it reads is the JWT strategy's `_verified` gate rather
 * than a login error.
 */
import type { Payload } from 'payload'

import { decodeJwt } from 'jose'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { managersLogin, MANAGER_SIGNIN_PATH } from '@/collections/Managers/login'
import { escapeRegExp } from '@/lib/utilities/escapeRegExp'
import { getServerUrl } from '@/lib/utilities/serverUrl'
import type { Manager } from '@/payload-types'
import {
  createSession,
  INVITATION_DELAY_MS,
  INVITE_TOKEN_TTL_MS,
  signInviteToken,
  signLinkToken,
  signSigninToken,
} from '@/plugins/login'
import { sendInvitationsTask } from '@/plugins/login/invitations'
import { readFollowToken } from '@/plugins/login/token'

import { EmailTestAdapter } from '../utils/emailTestAdapter'
import {
  createAnonRestClient,
  createRestClientWithAuth,
  type RestClient,
} from '../utils/restRequest'
import { runTaskHandler } from '../utils/taskRunner'
import { testData } from '../utils/testData'
import { createTestEnvironmentWithEmail } from '../utils/testHelpers'

const REDEEM_PATH = '/api/managers/redeem'

const REQUEST_PATH = '/api/managers/request-magic-link'

/**
 * Every link an email carries to the sign-in page. Every kind arrives as
 * `?token=`, so a test tells them apart the way the page does: by audience.
 */
const PAGE_LINK = new RegExp(
  `${escapeRegExp(`${getServerUrl()}${MANAGER_SIGNIN_PATH}?token=`)}([\\w.%-]+)`,
  'g',
)
/** Every link an email carries to a public page, through the follow route. */
const FOLLOW_LINK = new RegExp(
  `${escapeRegExp(`${getServerUrl()}/api/managers/follow?link=`)}([\\w.%-]+)`,
  'g',
)
const INVITE_URL = 'manager-invite'
const SIGN_IN_URL = 'manager-signin'
const PAGE_LINK_URL = 'manager-link'

describe('responsibility email', () => {
  let payload: Payload
  let env: Awaited<ReturnType<typeof createTestEnvironmentWithEmail>>
  let emailAdapter: EmailTestAdapter
  let anon: RestClient
  let cleanup: () => Promise<void>
  /** The admin whose saves assign things — named in the emails they cause. */
  let admin: Manager

  /** Spend a link the way the sign-in page's button does. */
  const open = (token: string) =>
    anon(`${REDEEM_PATH}?token=${encodeURIComponent(token)}`, { method: 'POST' })

  const verifiedFlag = async (id: number | string) =>
    (await payload.findByID({ collection: 'managers', id, depth: 0 }))._verified

  /** Every sign-in-page link of this audience in the email. */
  const tokensIn = (html: string | undefined, audience: string): string[] =>
    [...(html ?? '').matchAll(PAGE_LINK)]
      .map((match) => decodeURIComponent(match[1]!))
      .filter((token) => decodeJwt(token).aud === audience)

  /** The first link of this audience in the email, or `null`. */
  const tokenIn = (html: string | undefined, audience: string): null | string =>
    tokensIn(html, audience)[0] ?? null

  /** The page link landing on `to`, or `null`. */
  const linkTo = (html: string | undefined, to: string): null | string =>
    tokensIn(html, PAGE_LINK_URL).find((token) => decodeJwt(token).to === to) ?? null

  /**
   * Run the queue's task as though `after` had passed since now — by default,
   * just past the delay, so everything queued so far is due.
   */
  const runQueue = (after = INVITATION_DELAY_MS + 60_000) =>
    runTaskHandler(sendInvitationsTask(managersLogin), {
      payload,
      context: { now: new Date(Date.now() + after) },
    })

  const mailTo = (email: string) =>
    emailAdapter.getCapturedEmails().filter((sent) => JSON.stringify(sent.to).includes(email))

  const queueOf = async (id: number | string) => {
    const manager = await payload.findByID({ collection: 'managers', id, depth: 0 })
    return { due: manager.invitationDueAt, pending: manager.pendingInvitation }
  }

  /** Empty a manager's queue, as a send would — what came before is not under test. */
  const clearQueue = (id: number | string) =>
    payload.db.updateOne({
      collection: 'managers',
      id,
      data: { pendingInvitation: null, invitationDueAt: null },
      returning: false,
    })

  /**
   * A manager given a role, emailed the way a real one is: the create queues
   * the role, and the queue sends once the delay has passed. `link` is the
   * email's first page link — "Open SahajCloud".
   */
  const invite = async (overrides: Record<string, unknown> = {}) => {
    emailAdapter.clearCapturedEmails()
    const manager = await testData.createManager(payload, {
      type: 'manager',
      roles: { en: ['path-editor'] },
      ...overrides,
    })
    expect(mailTo(manager.email), 'a create sent mail').toHaveLength(0)

    await runQueue()
    const sent = emailAdapter.findEmailByTo(manager.email)
    expect(sent, `no email captured for ${manager.email}`).toBeDefined()

    const link = tokenIn(sent!.html, PAGE_LINK_URL)
    expect(link, `no page link in the body:\n${sent!.html?.slice(0, 400)}`).not.toBeNull()

    return { manager, sent: sent!, link: link! }
  }

  /** A manager with nothing assigned, so nothing is queued for them. */
  const bare = (overrides: Record<string, unknown> = {}) =>
    testData.createManager(payload, { type: 'manager', roles: [], ...overrides })

  /** Signed in, on the admin page the link names. */
  const expectSignedIn = (answer: { headers: Headers; status: number }, to = '/admin') => {
    expect(answer.status).toBe(302)
    expect(answer.headers.get('Location')).toBe(`${getServerUrl()}${to}`)
    expect(answer.headers.get('Set-Cookie')).toBeTruthy()
  }

  const expectRefused = (
    answer: { headers: Headers; status: number },
    reason: 'invalid' | 'invite-expired',
  ) => {
    expect(answer.status).toBe(302)
    expect(answer.headers.get('Location')).toBe(
      `${getServerUrl()}${MANAGER_SIGNIN_PATH}?error=${reason}`,
    )
    expect(answer.headers.get('Set-Cookie')).toBeNull()
  }

  beforeAll(async () => {
    env = await createTestEnvironmentWithEmail()
    payload = env.payload
    emailAdapter = env.emailAdapter
    cleanup = env.cleanup
    anon = createAnonRestClient(env)
    admin = await testData.createManager(payload, { name: 'Anna Schmidt', type: 'admin' })
  })

  afterAll(async () => {
    await cleanup()
  })

  describe('the queue', () => {
    it('sends nothing on create, and emails once the last assignment has settled', async () => {
      emailAdapter.clearCapturedEmails()
      const manager = await testData.createManager(payload, {
        type: 'manager',
        roles: { en: ['web-translator'] },
      })

      // The create queued the role and sent nothing.
      expect(mailTo(manager.email)).toHaveLength(0)
      const { due, pending } = await queueOf(manager.id)
      expect(pending).toMatchObject({ roles: { en: ['web-translator'] } })
      expect(due).toBeTruthy()

      // Not yet due: the window is still open for more.
      await runQueue(0)
      expect(mailTo(manager.email)).toHaveLength(0)

      await runQueue()
      const sent = mailTo(manager.email)
      expect(sent).toHaveLength(1)
      // The same page links an account that has signed in before would get.
      expect(tokenIn(sent[0]!.html, PAGE_LINK_URL)).not.toBeNull()
      expect(tokenIn(sent[0]!.html, INVITE_URL)).toBeNull()
      expect(await queueOf(manager.id)).toEqual({ due: null, pending: null })
    })

    it('names the region a manager was put on, sent as whoever put them there', async () => {
      const manager = await bare()
      emailAdapter.clearCapturedEmails()

      // Saved as the admin, so the email can say who asked.
      const region = await testData.createRegion(payload)
      await payload.update({
        collection: 'regions',
        id: region.id,
        data: { managers: [manager.id] },
        user: admin,
      })

      await runQueue()
      const [sent] = mailTo(manager.email)
      expect(sent!.subject).toContain(region.name)
      expect(sent!.from).toMatch(/^"?Anna Schmidt via Sahaj Atlas"? </)
      expect(sent!.html).toContain(region.name)
      expect(linkTo(sent!.html, `/admin/collections/regions/${region.id}`)).not.toBeNull()
    })

    it('emails a manager listed on an atlas service, as Sahaj Atlas (#1055)', async () => {
      const manager = await bare()
      emailAdapter.clearCapturedEmails()

      // `clients` sits in no project, so the brand comes from the role the
      // listing derives, `atlas-service-manager`.
      const service = await testData.createClient(payload, admin.id, {
        label: 'Invite Atlas Site Two',
        roles: ['sahaj-atlas-client'],
      })
      await payload.update({
        collection: 'clients',
        id: service.id,
        data: { managers: [admin.id, manager.id] },
        user: admin,
      })

      await runQueue()
      const sent = mailTo(manager.email)
      expect(sent).toHaveLength(1)
      expect(sent[0]!.from).toMatch(/via Sahaj Atlas"? </)
      // Its install guide, which says whether the map is on the site yet.
      expect(
        linkTo(sent[0]!.html, `/admin/collections/clients/${service.id}/install`),
      ).not.toBeNull()
    })

    it("announces nothing for an app's key, which looks after no atlas", async () => {
      const manager = await bare()
      const app = await testData.createClient(payload, admin.id, {
        label: 'Invite App Key',
        roles: ['wemeditate-app-client'],
      })
      emailAdapter.clearCapturedEmails()
      await payload.update({
        collection: 'clients',
        id: app.id,
        data: { managers: [admin.id, manager.id] },
        user: admin,
      })

      await runQueue()
      expect(mailTo(manager.email)).toHaveLength(0)
    })

    it('collapses assignments made in quick succession into one email', async () => {
      const manager = await bare()
      emailAdapter.clearCapturedEmails()

      // The event sits elsewhere: one inside the region would already be theirs.
      const region = await testData.createRegion(payload, { managers: [manager.id] })
      const elsewhere = await testData.createRegion(payload)
      const event = await testData.createEvent(payload, {
        manager: manager.id,
        region: elsewhere.id,
      })

      await runQueue()
      const sent = mailTo(manager.email)
      expect(sent).toHaveLength(1)
      expect(sent[0]!.html).toContain(region.name)
      expect(sent[0]!.html).toContain(event.title)
    })

    it('announces nothing a region above already gave them', async () => {
      // Named on a country, emailed for it, and that window closed.
      const manager = await bare()
      const country = await testData.createRegionNode(payload, {
        prefix: `invite-${manager.id}`,
        slug: 'country',
        level: 'country',
      })
      await payload.update({
        collection: 'regions',
        id: country,
        data: { managers: [manager.id] },
        user: admin,
      })
      await clearQueue(manager.id)

      const city = await testData.createRegion(payload, { parent: country })
      await payload.update({
        collection: 'regions',
        id: city.id,
        data: { managers: [manager.id] },
        user: admin,
      })
      await testData.createEvent(payload, { manager: manager.id, region: city.id })

      expect((await queueOf(manager.id)).pending).toBeNull()
    })

    it('announces nothing for an assignment taken off and put back', async () => {
      const manager = await bare()
      const region = await testData.createRegion(payload, { managers: [manager.id] })
      await clearQueue(manager.id)
      emailAdapter.clearCapturedEmails()

      const assign = (managers: number[]) =>
        payload.update({ collection: 'regions', id: region.id, data: { managers }, user: admin })
      await assign([])
      await assign([manager.id])

      await runQueue()
      expect(mailTo(manager.email)).toHaveLength(0)
      expect(await queueOf(manager.id)).toEqual({ due: null, pending: null })

      // Once that window has been sent, a removal is forgotten: coming back is news.
      await assign([])
      await runQueue()
      await assign([manager.id])
      await runQueue()
      const sent = mailTo(manager.email)
      expect(sent).toHaveLength(1)
      expect(sent[0]!.subject).toContain(region.name)
    })

    it('names an admin the assignment, not the full access they already had', async () => {
      const manager = await bare({ type: 'admin' })
      emailAdapter.clearCapturedEmails()

      const region = await testData.createRegion(payload, { managers: [manager.id] })

      await runQueue()
      const sent = mailTo(manager.email)
      expect(sent).toHaveLength(1)
      expect(sent[0]!.subject).toContain(region.name)
      expect(sent[0]!.html).not.toContain('full access')
    })

    it('sends an admin nothing when every queued entry cancelled', async () => {
      const manager = await bare({ type: 'admin' })
      const region = await testData.createRegion(payload, { managers: [manager.id] })
      await clearQueue(manager.id)
      emailAdapter.clearCapturedEmails()

      const assign = (managers: number[]) =>
        payload.update({ collection: 'regions', id: region.id, data: { managers }, user: admin })
      await assign([])
      await assign([manager.id])

      await runQueue()
      expect(mailTo(manager.email)).toHaveLength(0)
    })

    it('sends one email per project, and each one’s links work after the other’s', async () => {
      const manager = await bare()
      emailAdapter.clearCapturedEmails()

      const region = await testData.createRegion(payload, { managers: [manager.id] })
      const page = await testData.createPage(payload, { managers: [manager.id] })

      await runQueue()
      const sent = mailTo(manager.email)
      expect(sent).toHaveLength(2)
      const atlas = sent.find((email) => email.subject.includes(region.name!))
      const web = sent.find((email) => email.subject.includes(page.title))
      expect(atlas?.from).toMatch(/Sahaj Atlas"? </)
      expect(web?.from).toMatch(/WeMeditate Web"? </)

      // Nothing is single-use any more: whichever is clicked second still lands.
      const regionLink = linkTo(atlas?.html, `/admin/collections/regions/${region.id}`)
      const pageLink = linkTo(web?.html, `/admin/collections/pages/${page.id}`)
      expectSignedIn(await open(regionLink!), `/admin/collections/regions/${region.id}`)
      expectSignedIn(await open(pageLink!), `/admin/collections/pages/${page.id}`)
    })

    it('queues nothing for a change the manager made themselves', async () => {
      // A region of their own to file it under — a manager may only place an
      // event in their subtree. Its assignment is someone else's, so clear it.
      const manager = await bare()
      const region = await testData.createRegion(payload, { managers: [manager.id] })
      await clearQueue(manager.id)

      // Creating an event they manage is not news to them.
      await payload.create({
        collection: 'events',
        data: {
          title: `Own Event ${manager.id}`,
          languages: ['en'],
          manager: manager.id,
          region: region.id,
          verificationStage: 'verified',
          inactive: true,
          allowContact: true,
          contactPhone: '+1-555-0100',
          contactName: 'Test Contact',
        } as never,
        user: manager,
      })

      expect((await queueOf(manager.id)).pending).toBeNull()
    })

    it('records a class created with the manager on it apart from one handed over', async () => {
      const manager = await bare()
      const region = await testData.createRegion(payload)
      const handedOver = await testData.createEvent(payload, { region: region.id })
      await clearQueue(manager.id)

      const created = await testData.createEvent(payload, {
        manager: manager.id,
        region: region.id,
      })
      await payload.update({
        collection: 'events',
        id: handedOver.id,
        data: { manager: manager.id },
        user: admin,
      })

      // "has added a class and listed you" needs to know which one was new.
      expect((await queueOf(manager.id)).pending).toMatchObject({
        managed: { events: [created.id, handedOver.id] },
        created: { events: [created.id] },
      })
    })

    it('queues nothing for a seed import', async () => {
      const manager = await bare()
      const region = await testData.createRegion(payload)

      // What every `BaseImporter` write carries: `/api/seed` imports in the server.
      await payload.update({
        collection: 'regions',
        id: region.id,
        data: { managers: [manager.id] },
        context: { seed: true },
      })

      expect((await queueOf(manager.id)).pending).toBeNull()
    })

    it('does not announce an assignment undone before the send', async () => {
      const manager = await bare()
      emailAdapter.clearCapturedEmails()

      const region = await testData.createRegion(payload, { managers: [manager.id] })
      await payload.update({ collection: 'regions', id: region.id, data: { managers: [] } })

      await runQueue()
      expect(mailTo(manager.email)).toHaveLength(0)
      // Removing a manager queued nothing of its own, and the send cleared the rest.
      expect(await queueOf(manager.id)).toEqual({ due: null, pending: null })
    })

    it('respects a manager who turned these emails off', async () => {
      const manager = await bare({
        notificationPreferences: { invitation: { frequency: 'Never', method: '' } },
      })
      emailAdapter.clearCapturedEmails()

      await testData.createRegion(payload, { managers: [manager.id] })

      await runQueue()
      expect(mailTo(manager.email)).toHaveLength(0)
      expect((await queueOf(manager.id)).pending).toBeNull()
    })

    it('names only what is new, and its footer opens the notification settings', async () => {
      const { manager, link } = await invite()
      expectSignedIn(await open(link), '/admin/collections/lessons')
      emailAdapter.clearCapturedEmails()

      const region = await testData.createRegion(payload, { managers: [manager.id] })

      await runQueue()
      const [sent] = mailTo(manager.email)
      expect(sent!.subject).toContain(region.name)
      // Only what is new — not the role the first email already named.
      expect(sent!.html).not.toContain('lessons of the Path')

      // The footer link signs them in on the way to their account page, and
      // opens it on the tab holding Notification Preferences — a tab Payload
      // offers no URL for, so the link writes the tab Payload remembers instead.
      const settings = linkTo(sent!.html, '/admin/account')
      expect(settings, 'no settings link in the body').not.toBeNull()
      expectSignedIn(await open(settings!), '/admin/account')

      const { docs } = await payload.find({
        collection: 'payload-preferences',
        where: { key: { equals: `collection-managers-${manager.id}` } },
        overrideAccess: true,
      })
      // The shape the admin itself writes when the Contact tab is clicked: the
      // tabs field's position among the top-level fields, and the tab's index.
      expect(docs[0]?.value).toEqual({ fields: { '_index-3': { tabIndex: 1 } } })
    })
  })

  describe('following a link from the email', () => {
    it('signs the manager in and confirms their address', async () => {
      const { manager, link } = await invite()
      expect(await verifiedFlag(manager.id)).toBeFalsy()

      const response = await open(link)
      expectSignedIn(response, '/admin/collections/lessons')

      const cookie = response.headers.get('Set-Cookie')!
      const asManager = createRestClientWithAuth(env, { Cookie: cookie.split(';')[0]! })
      const me = await asManager('/api/managers/me')
      expect((me.body.user as { id: number | string } | null)?.id).toBe(manager.id)

      expect(await verifiedFlag(manager.id)).toBe(true)
    })

    it('confirms the address from a public link, which signs nobody in', async () => {
      const manager = await bare()
      const region = await testData.createRegion(payload)
      await payload.update({
        collection: 'regions',
        id: region.id,
        data: { managers: [manager.id] },
        user: admin,
      })
      emailAdapter.clearCapturedEmails()
      await runQueue()
      const [sent] = mailTo(manager.email)

      const link = [...(sent!.html ?? '').matchAll(FOLLOW_LINK)][0]?.[1]
      expect(link, 'no public link in the body').toBeDefined()
      const read = await readFollowToken(decodeURIComponent(link!), payload.secret)
      expect(read.status).toBe('valid')

      const answer = await anon(`/api/managers/follow?link=${link}`)
      expect(answer.status).toBe(302)
      expect(answer.headers.get('Location')).toBe(read.status === 'valid' && read.claims.url)
      expect(answer.headers.get('Set-Cookie')).toBeNull()
      expect(await verifiedFlag(manager.id)).toBe(true)
    })

    it('refuses a public link it did not sign', async () => {
      const answer = await anon('/api/managers/follow?link=not-a-token')

      expect(answer.status).toBe(404)
      expect(answer.headers.get('Location')).toBeNull()
    })

    it('spends a sign-in token by the sign-in rules, never as a page link', async () => {
      const { manager } = await invite()

      // Same claims, valid signature — only the audience differs. The audience
      // picks the rules, and a sign-in link needs a stamp this account never got.
      const signin = await signSigninToken(
        { collection: 'managers', issuedAt: Date.now(), userId: manager.id },
        payload.secret,
      )

      expectRefused(await open(signin), 'invalid')
      expect(await verifiedFlag(manager.id)).toBeFalsy()
    })

    it('still opens an invitation mailed before page links replaced it', async () => {
      const manager = await bare()
      const legacy = await signInviteToken(
        { collection: 'managers', issuedAt: Date.now(), userId: manager.id },
        payload.secret,
      )

      // On the dashboard, and as often as it is clicked, until its 7 days run out.
      expectSignedIn(await open(legacy))
      expectSignedIn(await open(legacy))
      expect(await verifiedFlag(manager.id)).toBe(true)

      const past = new Date(Date.now() - INVITE_TOKEN_TTL_MS - 60_000)
      const aged = await signInviteToken(
        { collection: 'managers', issuedAt: past.getTime(), userId: manager.id },
        payload.secret,
        past,
      )
      expectRefused(await open(aged), 'invite-expired')
    })

    it('refuses a tampered link, and one carrying no token at all', async () => {
      const { link } = await invite()
      const [header, body, signature] = link.split('.')

      expectRefused(await open(`${header}.${body}.${signature!.slice(0, -2)}xx`), 'invalid')
      expectRefused(await anon(REDEEM_PATH, { method: 'POST' }), 'invalid')
    })

    it('refuses a session until the address is confirmed, then honours one', async () => {
      const { manager, link } = await invite()

      // ⚠ **The same session token both times**, so the only thing that changed
      // between the two reads is `_verified`. Minting a second one after the
      // click would pass even if the gate never existed (#840).
      const asManager = createRestClientWithAuth(env, {
        Authorization: `JWT ${await createSession(payload, 'managers', manager.id)}`,
      })

      const before = await asManager('/api/managers/me')
      expect(before.status).toBe(200)
      expect((before.body as { user: unknown }).user).toBeNull()

      expectSignedIn(await open(link), '/admin/collections/lessons')

      const after = await asManager('/api/managers/me')
      expect((after.body as { user?: { email?: string } }).user?.email).toBe(manager.email)
    })

    it('refuses a manager deactivated after the email was sent', async () => {
      const { manager, link } = await invite()

      await payload.update({
        collection: 'managers',
        id: manager.id,
        data: { type: 'inactive' },
      })

      expectRefused(await open(link), 'invalid')
      expect(await verifiedFlag(manager.id)).toBeFalsy()
    })
  })

  describe('following a page link', () => {
    const linkFor = (userId: number | string, to = '/admin/collections/events/1') =>
      signLinkToken(
        { collection: 'managers', issuedAt: Date.now(), label: 'An event', to, userId },
        payload.secret,
      )

    it('signs an unconfirmed manager in, confirms them, and lands on the page it names', async () => {
      // An imported manager's first email may be a verification reminder, and
      // its button is this link — so it must get them in on its own.
      const created = await payload.create({
        collection: 'managers',
        data: {
          name: 'Imported',
          email: `link_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`,
          type: 'manager',
        },
        disableVerificationEmail: true,
      })

      const answer = await open(await linkFor(created.id, '/admin/collections/events/42'))
      expectSignedIn(answer, '/admin/collections/events/42')
      expect(await verifiedFlag(created.id)).toBe(true)
    })

    it('works more than once — a reminder is clicked twice', async () => {
      const { manager } = await invite()
      const token = await linkFor(manager.id)

      expect((await open(token)).status).toBe(302)
      const again = await open(token)
      expect(again.headers.get('Location')).toBe(`${getServerUrl()}/admin/collections/events/1`)
    })

    it('refuses a manager deactivated since the link was sent', async () => {
      const { manager } = await invite()
      const token = await linkFor(manager.id)
      await payload.update({ collection: 'managers', id: manager.id, data: { type: 'inactive' } })

      expectRefused(await open(token), 'invalid')
    })
  })

  describe('asking for a link', () => {
    /** Ask for a link and hand back the message that arrives. */
    const request = async (email: string) => {
      emailAdapter.clearCapturedEmails()
      await anon(REQUEST_PATH, { method: 'POST', json: { email } })
      return emailAdapter.findEmailByTo(email)
    }

    it('sends a sign-in link whether or not an email has reached them before', async () => {
      // Nothing assigned and never confirmed: following the link is what
      // confirms the address, so there is no other email to send instead.
      const manager = await bare()

      const sent = await request(manager.email)
      expect(sent, 'nothing was sent to an unconfirmed manager').toBeDefined()
      expect(tokenIn(sent!.html, SIGN_IN_URL)).not.toBeNull()
      expect(tokenIn(sent!.html, INVITE_URL)).toBeNull()
    })

    it('carries an imported manager all the way in', async () => {
      // The importer's row, start to finish: it queues nothing (the seed runs
      // with emails off), `_verified` is false, and asking for a link is what
      // delivers the one that confirms it.
      const created = await bare()
      await testData.createRegion(payload, { managers: [created.id] })
      await clearQueue(created.id)

      const sent = await request(created.email)
      const token = tokenIn(sent?.html, SIGN_IN_URL)
      expect(token, 'an imported manager was sent no link').not.toBeNull()

      expectSignedIn(await open(token!))
      expect(await verifiedFlag(created.id)).toBe(true)
    })
  })
})
