import type { Payload, PayloadRequest } from 'payload'

import { describe, it, beforeAll, afterAll, afterEach, expect, vi } from 'vitest'

import type { Page } from '@/payload-types'

import {
  createLexicalWithQuoteBlock,
  createLexicalWithRelationshipNode,
  createLexicalWithUploadNode,
} from '../utils/lexicalTestHelpers'
import { placePages } from '../utils/servicePages'
import { createData, testData, type LexicalContent } from '../utils/testData'
import { createTestEnvironment, idOnlySelect } from '../utils/testHelpers'

describe('Pages Collection', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let asManager: { user: PayloadRequest['user'] }

  // Page tags are now inline enum strings
  const wisdomTag = 'wisdom'
  const lifestyleTag = 'lifestyle'
  const creativityTag = 'creativity'
  const eventTag = 'event'

  beforeAll(async () => {
    const testEnv = await createTestEnvironment()
    payload = testEnv.payload
    cleanup = testEnv.cleanup
    asManager = { user: { ...testEnv.adminUser, collection: 'managers' } as PayloadRequest['user'] }
    // The website takes pages tagged `wisdom`; a case that names a page keeps it.
    await placePages(payload, 'web', { tags: ['wisdom'] })
  })

  afterAll(async () => {
    await cleanup()
  })

  describe('Basic Page Operations', () => {
    it('creates a page with auto-generated slug', async () => {
      const page = await testData.createPage(payload, {
        title: 'My First Page',
        tags: [wisdomTag, creativityTag],
      })

      expect(page).toBeDefined()
      expect(page.title).toBe('My First Page')
      expect(page.slug).toBe('my-first-page')
      expect(page.tags).toHaveLength(2)
      expect(page.tags).toContain(wisdomTag)
      expect(page.tags).toContain(creativityTag)
    })

    // What the admin Create view does before it redirects (#1038).
    const createUntitledDraft = () =>
      payload.create({ collection: 'pages', data: createData<'pages'>({}), draft: true })

    it('creates successive untitled drafts, each with a null slug', async () => {
      const first = await createUntitledDraft()
      const second = await createUntitledDraft()

      expect(first.slug).toBeNull()
      expect(second.slug).toBeNull()
    })

    it('generates the slug once an untitled draft is given a title', async () => {
      const draft = await createUntitledDraft()

      // Sends the slug back as the admin's form state does: Payload regenerates
      // only while the posted value still matches the stored one.
      const titled = await payload.update({
        collection: 'pages',
        id: draft.id,
        data: { title: 'Our Approach', slug: draft.slug },
        draft: true,
      })

      expect(titled.slug).toBe('our-approach')
    })

    it('refuses a slug another page holds, generated or brought by a draft', async () => {
      const refused = {
        status: 400,
        data: { errors: [{ path: 'slug', message: expect.stringContaining('already in use') }] },
      }
      const create = (title: string) =>
        payload.create({
          collection: 'pages',
          data: createData<'pages'>({ title, _status: 'published' }),
        })
      await create('Taken Address')
      await expect(create('Taken Address')).rejects.toMatchObject(refused)

      const other = await create('Other Address')
      const draft = (data: object) =>
        payload.update({ collection: 'pages', id: other.id, draft: true, data })
      await expect(draft({ slug: 'taken-address' })).rejects.toMatchObject(refused)
      await expect(draft({ title: 'Renamed' })).resolves.toMatchObject({ slug: 'other-address' })
    })

    it('refuses a language code as the slug, on a draft save too', async () => {
      const refused = {
        status: 400,
        data: { errors: [{ path: 'slug', message: expect.stringContaining('is reserved') }] },
      }
      // Generated from the title. A draft save skips validation, so the refusal is a hook.
      await expect(
        payload.create({
          collection: 'pages',
          data: createData<'pages'>({ title: 'UK' }),
          draft: true,
        }),
      ).rejects.toMatchObject(refused)
      await expect(
        payload.create({
          collection: 'pages',
          data: createData<'pages'>({ title: 'IT', _status: 'published' }),
        }),
      ).rejects.toMatchObject(refused)

      // Typed as a draft in another language of a live page. Saved, it would reach the live
      // page on that language's next write: the slug is one value for every language.
      const live = await payload.create({
        collection: 'pages',
        data: createData<'pages'>({ title: 'Weekend Retreat', _status: 'published' }),
      })
      await expect(
        payload.update({
          collection: 'pages',
          id: live.id,
          locale: 'de',
          draft: true,
          data: { slug: 'it' },
        }),
      ).rejects.toMatchObject(refused)
    })
  })

  describe('Categories and Tags', () => {
    it('allows multiple tags selection', async () => {
      const page = await testData.createPage(payload, {
        title: 'Multi-tagged Page',
        tags: [wisdomTag, lifestyleTag, creativityTag, eventTag],
      })

      expect(page.tags).toHaveLength(4)
      expect(page.tags).toContain(wisdomTag)
      expect(page.tags).toContain(lifestyleTag)
      expect(page.tags).toContain(creativityTag)
      expect(page.tags).toContain(eventTag)
    })
  })

  /**
   * `webPath`, `webUrl` and `appUrl` are computed on read, and an include-mode `select` strips
   * `slug` and the publish gate's `_status` before the afterRead field hooks run. An API client
   * must send a `select` (`docs/rules/api-clients.md`), so without the `beforeOperation`
   * declaration `?select[webUrl]=true` answered null for every published page (#1084).
   */
  describe('the deep links survive a select', () => {
    it('answers the same webPath as a read selecting nothing', async () => {
      const page = await testData.createPage(payload, {
        title: 'Selected Deep Link Page',
        // Placed on the website by tag, so the select must keep `tags` too.
        tags: ['wisdom'],
        _status: 'published',
      })

      const [whole, selected] = await Promise.all([
        payload.findByID({ collection: 'pages', id: page.id }),
        payload.findByID({
          collection: 'pages',
          id: page.id,
          select: { webPath: true, webUrl: true },
        }),
      ])

      // Pinned against the unselected read and against a non-null literal:
      // both null would otherwise agree, which is the defect itself.
      expect(selected.webPath).toBe(whole.webPath)
      expect(selected.webPath).toBe('selected-deep-link-page')
      expect(selected.webUrl).toBe(whole.webUrl)
    })
  })

  describe('QuoteBlock Structure', () => {
    it('returns structured QuoteBlock with separate text, credit, and caption fields', async () => {
      const content = createLexicalWithQuoteBlock({
        text: 'The truth is to be experienced.',
        credit: 'Shri Mataji',
        caption: 'Founder of Sahaja Yoga meditation',
      })

      const page = await testData.createPage(payload, {
        title: 'Page with Quote',
        content,
      })

      // Fetch the page and verify the block structure
      const fetched = await payload.findByID({
        collection: 'pages',
        id: page.id,
        depth: 0,
      })

      const root = fetched.content?.root as { children: Array<Record<string, unknown>> }
      expect(root.children).toHaveLength(1)

      const blockNode = root.children[0]
      expect(blockNode.type).toBe('block')

      const fields = blockNode.fields as Record<string, unknown>
      expect(fields.blockType).toBe('quote')
      expect(fields.text).toBe('The truth is to be experienced.')
      expect(fields.credit).toBe('Shri Mataji')
      expect(fields.caption).toBe('Founder of Sahaja Yoga meditation')
    })

    it('returns QuoteBlock with only text when credit and caption are omitted', async () => {
      const content = createLexicalWithQuoteBlock({
        text: 'A simple quote without attribution.',
      })

      const page = await testData.createPage(payload, {
        title: 'Page with Simple Quote',
        content,
      })

      const fetched = await payload.findByID({
        collection: 'pages',
        id: page.id,
        depth: 0,
      })

      const root = fetched.content?.root as { children: Array<Record<string, unknown>> }
      const fields = root.children[0].fields as Record<string, unknown>
      expect(fields.blockType).toBe('quote')
      expect(fields.text).toBe('A simple quote without attribution.')
      expect(fields.credit).toBeUndefined()
      expect(fields.caption).toBeUndefined()
    })
  })

  describe('Lexical Upload Node', () => {
    it('saves an upload node without an explicit align value (defaults to "center")', async () => {
      const image = await testData.createMediaImage(payload, { alt: 'Inline upload' })
      const content = createLexicalWithUploadNode(image.id)

      const page = await testData.createPage(payload, {
        title: 'Page with Upload (no align)',
        content,
      })

      const fetched = await payload.findByID({
        collection: 'pages',
        id: page.id,
        depth: 0,
      })

      const root = fetched.content?.root as { children: Array<Record<string, unknown>> }
      const uploadNode = root.children[0]
      expect(uploadNode.type).toBe('upload')
      expect(uploadNode.relationTo).toBe('images')

      const fields = uploadNode.fields as Record<string, unknown>
      expect(fields.align).toBe('center')
    })

    it('preserves an explicitly-set align value', async () => {
      const image = await testData.createMediaImage(payload, { alt: 'Inline upload' })
      const content = createLexicalWithUploadNode(image.id, {
        align: 'left',
        caption: 'A caption',
      })

      const page = await testData.createPage(payload, {
        title: 'Page with Upload (explicit align)',
        content,
      })

      const fetched = await payload.findByID({
        collection: 'pages',
        id: page.id,
        depth: 0,
      })

      const root = fetched.content?.root as { children: Array<Record<string, unknown>> }
      const fields = root.children[0].fields as Record<string, unknown>
      expect(fields.align).toBe('left')
      expect(fields.caption).toBe('A caption')
    })
  })

  describe('content rich text', () => {
    it('strips stale relationship nodes for removed collections before rendering the editor', async () => {
      const staleContent = createLexicalWithRelationshipNode({
        relationTo: 'lecture-clips',
        value: 123,
      })

      const page = await testData.createPage(payload, {
        title: 'Page with stale content relationship',
      })
      // Planted past the hooks: Payload 3.90+ refuses a relationship to a
      // collection the editor doesn't enable at write time, so a stale node can
      // only be a row written before its collection was removed.
      await payload.db.updateOne({
        collection: 'pages',
        id: page.id,
        data: { content: { en: staleContent } },
      })
      const stored = await payload.db.findOne<{ id: number; content?: { en?: Page['content'] } }>({
        collection: 'pages',
        where: { id: { equals: page.id } },
      })
      expect((stored?.content?.en?.root as { children: unknown[] }).children).toHaveLength(1)

      const fetched = await payload.findByID({
        collection: 'pages',
        id: page.id,
        depth: 0,
      })

      const contentRoot = fetched.content?.root as { children: unknown[] }
      expect(contentRoot.children).toEqual([])
    })
  })

  describe('Lexical Relationship Population Depth', () => {
    it('populates nested relationships on app-card referenced via lexical relationship node', async () => {
      // Create an image and app-card (with image reference) to embed via relationship
      const image = await testData.createMediaImage(payload, { alt: 'App card cover' })
      const appCard = await testData.createAppCard(payload, {
        default: { title: 'Embedded App Card', image: image.id },
      })

      // Build a page with a Lexical relationship node pointing at the app-card
      const content = {
        root: {
          type: 'root',
          children: [
            {
              type: 'relationship',
              version: 2,
              format: '',
              relationTo: 'app-cards',
              value: appCard.id,
            },
          ],
          direction: null,
          format: '',
          indent: 0,
          version: 1,
        },
      } as unknown as LexicalContent

      const page = await testData.createPage(payload, {
        title: 'Page with App Card Relationship',
        content,
      })

      // Query with depth high enough to populate the app-card AND its image field
      const fetched = await payload.findByID({
        collection: 'pages',
        id: page.id,
        depth: 2,
      })

      const root = fetched.content?.root as { children: Array<Record<string, unknown>> }
      const relationshipNode = root.children[0]
      expect(relationshipNode.type).toBe('relationship')
      expect(relationshipNode.relationTo).toBe('app-cards')

      // The app-card document itself should be populated
      const populatedCard = relationshipNode.value as Record<string, unknown>
      expect(typeof populatedCard).toBe('object')
      expect(populatedCard.id).toBe(appCard.id)
      const populatedDefault = populatedCard.default as Record<string, unknown>
      expect(populatedDefault.title).toBe('Embedded App Card')

      // The app-card's own `default.image` relationship should ALSO be populated (not just an ID).
      // This verifies RelationshipFeature is not capping depth below the caller's request.
      const populatedImage = populatedDefault.image as Record<string, unknown> | number
      expect(typeof populatedImage).toBe('object')
      expect((populatedImage as Record<string, unknown>).id).toBe(image.id)
      expect((populatedImage as Record<string, unknown>).alt).toBe('App card cover')
    })

    it('populates app-card lexical relationships for wemeditate app clients', async () => {
      const admin = await testData.createManager(payload, {
        name: 'Admin for Page App Card Relationship Test',
        type: 'admin' as const,
      })
      const client = await testData.createClient(payload, admin.id, {
        label: 'Client for Page App Card Relationship Test',
        roles: ['wemeditate-app-client'],
        enabled: true,
      })

      const image = await testData.createMediaImage(payload, { alt: 'Client app card cover' })
      const appCard = await testData.createAppCard(payload, {
        _status: 'published',
        default: { title: 'Client Embedded App Card', image: image.id },
      })

      const content = {
        root: {
          type: 'root',
          children: [
            {
              type: 'relationship',
              version: 2,
              format: '',
              relationTo: 'app-cards',
              value: appCard.id,
            },
          ],
          direction: null,
          format: '',
          indent: 0,
          version: 1,
        },
      } as unknown as LexicalContent

      const page = await testData.createPage(payload, {
        title: 'Published Page with Client App Card Relationship',
        // The suite's website places it, and an app key reads the website's pages.
        tags: ['wisdom'],
        _status: 'published',
        content,
      })
      const trustedClientReq = {
        payload,
        user: client,
        headers: new Headers(),
        context: { skipClientQueryValidation: true },
      } as unknown as PayloadRequest

      const fetched = await payload.findByID({
        collection: 'pages',
        id: page.id,
        select: { content: true },
        depth: 2,
        req: trustedClientReq,
        user: client,
        overrideAccess: false,
      })

      const root = fetched.content?.root as { children: Array<Record<string, unknown>> }
      const relationshipNode = root.children[0]
      const populatedCard = relationshipNode.value as Record<string, unknown>
      const populatedDefault = populatedCard.default as Record<string, unknown>
      const populatedImage = populatedDefault.image as Record<string, unknown>

      expect(relationshipNode.type).toBe('relationship')
      expect(relationshipNode.relationTo).toBe('app-cards')
      expect(populatedCard.id).toBe(appCard.id)
      expect(populatedDefault.title).toBe('Client Embedded App Card')
      expect(populatedImage.id).toBe(image.id)

      const directRead = await payload.find({
        collection: 'app-cards',
        select: idOnlySelect(),
        depth: 0,
        user: client,
        overrideAccess: false,
      })
      expect(directRead.docs.map((doc) => doc.id)).toContain(appCard.id)
    })
  })

  describe('webUrl virtual field', () => {
    afterEach(() => {
      vi.unstubAllEnvs()
    })

    /**
     * ⚠ **A tag does not enter the path**, and used to. No site has ever served `/<tag>/<slug>`:
     * WeMeditateWeb routes a page at one segment and publishes that shape in its sitemap, and
     * the legacy Rails site puts articles at `/articles/<slug>`. A tagged page's `webUrl` 404'd
     * while an untagged one worked.
     */
    it('English page with a tag still returns base/slug — the tag is not a path segment', async () => {
      vi.stubEnv('WEMEDITATE_WEB_URL', 'https://wemeditate.com')
      const page = await testData.createPage(payload, {
        title: 'Shri Mataji Page',
        tags: ['wisdom'],
        _status: 'published',
      })
      const fetched = await payload.findByID({ collection: 'pages', id: page.id, locale: 'en' })
      expect(fetched.webUrl).toBe(`https://wemeditate.com/${page.slug}`)
    })

    it('English page the website names, untagged, returns base/slug', async () => {
      vi.stubEnv('WEMEDITATE_WEB_URL', 'https://wemeditate.com')
      const page = await testData.createPage(payload, {
        title: 'Untagged Page',
        _status: 'published',
      })
      await placePages(payload, 'web', { pages: [page.id], tags: ['wisdom'] })
      const fetched = await payload.findByID({ collection: 'pages', id: page.id, locale: 'en' })
      expect(fetched.webUrl).toBe(`https://wemeditate.com/${page.slug}`)
    })

    /**
     * ⚠ These two publish Czech explicitly. Since #718 `pages` carries a per-locale `_status`,
     * so creating a page `published` publishes the *default* locale alone and the gate in
     * `publicUrlFields` nulls the URL for every other locale. These cases are about the path
     * SHAPE for a non-English locale; the gate itself is the case below.
     */
    const publishLocale = (id: number | string, locale: 'cs', title: string) =>
      payload.update({
        collection: 'pages',
        id,
        locale,
        publishSpecificLocale: locale,
        // `title` is required and localized, so publishing a locale that has
        // no title of its own is refused — the fallback does not satisfy
        // validation.
        data: { title, _status: 'published' } as never,
      })

    it('Non-English page with a tag returns base/locale/slug', async () => {
      vi.stubEnv('WEMEDITATE_WEB_URL', 'https://wemeditate.com')
      const page = await testData.createPage(payload, {
        title: 'Czech Tagged Page',
        tags: ['wisdom'],
        _status: 'published',
      })
      await publishLocale(page.id, 'cs', 'Ceska stranka')
      const fetched = await payload.findByID({ collection: 'pages', id: page.id, locale: 'cs' })
      expect(fetched.webUrl).toBe(`https://wemeditate.com/cs/${page.slug}`)
    })

    it('Non-English page the website names, untagged, returns base/locale/slug', async () => {
      vi.stubEnv('WEMEDITATE_WEB_URL', 'https://wemeditate.com')
      const page = await testData.createPage(payload, {
        title: 'Czech Untagged Page',
        _status: 'published',
      })
      await placePages(payload, 'web', { pages: [page.id], tags: ['wisdom'] })
      await publishLocale(page.id, 'cs', 'Ceska stranka bez stitku')
      const fetched = await payload.findByID({ collection: 'pages', id: page.id, locale: 'cs' })
      expect(fetched.webUrl).toBe(`https://wemeditate.com/cs/${page.slug}`)
    })

    /**
     * The gate is per locale (#718). A page live in English alone advertises no Czech URL:
     * WeMeditateWeb builds its `hreflang` cluster from exactly this, and a URL here would
     * promise a crawler a Czech page that does not exist. Paired with the English assertion,
     * because the old bare `_status !== 'published'` check nulled the URL in EVERY locale.
     */
    it('exposes no URL for a locale the page is not published in', async () => {
      vi.stubEnv('WEMEDITATE_WEB_URL', 'https://wemeditate.com')
      const page = await testData.createPage(payload, {
        title: 'English Only Page',
        tags: ['wisdom'],
        _status: 'published',
      })

      const czech = await payload.findByID({ collection: 'pages', id: page.id, locale: 'cs' })
      expect(czech.webUrl).toBeNull()

      const english = await payload.findByID({ collection: 'pages', id: page.id, locale: 'en' })
      expect(english.webUrl).toBe(`https://wemeditate.com/${page.slug}`)
    })

    it('returns null when WEMEDITATE_WEB_URL is not set', async () => {
      vi.stubEnv('WEMEDITATE_WEB_URL', '')
      const page = await testData.createPage(payload, { title: 'No Env Page' })
      const fetched = await payload.findByID({ collection: 'pages', id: page.id })
      expect(fetched.webUrl).toBeNull()
    })

    it('stops exposing the URL once a published page is unpublished', async () => {
      vi.stubEnv('WEMEDITATE_WEB_URL', 'https://wemeditate.com')
      const page = await testData.createPage(payload, {
        title: 'Unpublish Page',
        tags: ['wisdom'],
        _status: 'published',
      })
      const published = await payload.findByID({ collection: 'pages', id: page.id })
      expect(published.webUrl).toBe(`https://wemeditate.com/${page.slug}`)

      await payload.update({ collection: 'pages', id: page.id, data: { _status: 'draft' } })
      const draft = await payload.findByID({ collection: 'pages', id: page.id, draft: true })
      expect(draft.webUrl).toBeNull()
    })
  })

  // #542: a bulk publish fans the appUrl afterRead across every doc. The once-per-request
  // configuration load is guarded deterministically in tests/unit/page-services.spec.ts — the
  // stampede reproduces only under production's connection-pool wait, not against a fast local
  // DB, so a black-box count here would pass on the buggy code too.
  describe('bulk publish (#542)', () => {
    it('publishes each doc and leaves one published latest version per doc', async () => {
      const drafts = await Promise.all(
        Array.from({ length: 3 }, () => testData.createPage(payload, { tags: ['wisdom'] })),
      )
      const ids = drafts.map((p) => p.id)

      const result = await payload.update({
        collection: 'pages',
        where: { id: { in: ids } },
        data: { _status: 'published' },
      })

      expect(result.docs).toHaveLength(ids.length)
      result.docs.forEach((doc) => {
        expect(doc._status).toBe('published')
        // Proves the appUrl afterRead — and thus loadServicePages — actually ran
        // through the real bulk path: webPath computes from the published gate,
        // the website's tag and the slug, and appUrl is gated off (the app
        // places no page by that tag).
        expect(doc.webPath).toBeTruthy()
        expect(doc.appUrl).toBeFalsy()
      })

      for (const id of ids) {
        const versions = await payload.findVersions({
          collection: 'pages',
          where: { parent: { equals: id } },
          limit: 100,
        })
        const latest = versions.docs.filter((v) => v.latest)
        expect(latest).toHaveLength(1)
        expect(latest[0]?.version._status).toBe('published')
      }
    })
  })

  /**
   * A page's place in each service is read off that service's configuration
   * (`src/lib/pageServices`): a page field naming it, or a listed tag. The pure
   * rules are `tests/unit/page-services.spec.ts`; these cases are the wiring.
   */
  describe("a page's place in each service", () => {
    afterEach(async () => {
      vi.unstubAllEnvs()
      await placePages(payload, 'web', { tags: ['wisdom'] })
      await placePages(payload, 'app', {})
    })

    it('gives a page the website does not place no website address', async () => {
      vi.stubEnv('WEMEDITATE_WEB_URL', 'https://wemeditate.com')
      const page = await testData.createPage(payload, {
        title: 'App Only Page',
        tags: ['technique'],
        _status: 'published',
      })

      const fetched = await payload.findByID({ collection: 'pages', id: page.id, ...asManager })
      expect(fetched.webPath).toBeNull()
      expect(fetched.webUrl).toBeNull()
    })

    it('gives a website address to a page a configuration field names', async () => {
      vi.stubEnv('WEMEDITATE_WEB_URL', 'https://wemeditate.com')
      const page = await testData.createPage(payload, {
        title: 'Named Page',
        _status: 'published',
      })
      await placePages(payload, 'web', { pages: [page.id], tags: ['wisdom'] })

      const fetched = await payload.findByID({ collection: 'pages', id: page.id, ...asManager })
      expect(fetched.webUrl).toBe(`https://wemeditate.com/${page.slug}`)
    })

    it('gives an app address to a page the app places by tag', async () => {
      const page = await testData.createPage(payload, {
        title: 'Technique Page',
        tags: ['technique'],
        _status: 'published',
      })
      await placePages(payload, 'app', { tags: ['technique'] })

      const fetched = await payload.findByID({ collection: 'pages', id: page.id, ...asManager })
      expect(fetched.appUrl).toBe(`wemeditate://${page.slug}`)
    })
  })
})
