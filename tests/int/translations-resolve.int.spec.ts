/**
 * The read and save wiring of a translations global: what an API client, a
 * manager and a raw read each see, and what a save stores. The layer matrix is
 * `tests/unit/resolve.spec.ts` and the save matrix `translations-save.spec.ts`;
 * these cases prove the hooks reach a real REST request and a real database.
 *
 * Reads go through `handleEndpoints` with the client's own API key, since the
 * local API reaches neither the select gate nor the client-only `afterRead`.
 */
import type { Payload } from 'payload'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import widgetSchema from '@/globals/SahajAtlasTranslations/widget.schema.json' with { type: 'json' }
import { machineFileFor } from '@/lib/translations/availableLocales'
import { type TranslationsSchema, type Doc, type TranslationLeaf } from '@/lib/translations/catalog'
import { reviewMark } from '@/lib/translations/review'

import { createRestClientAs, createRestClientWithAuth, type RestClient } from '../utils/restRequest'
import { testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'
import { dataFor, siblingStringKeys, valueIn } from '../utils/translationLeaves'

const SLUG = 'sy-atlas-translations'
const LOCALE = 'de'
const API_KEY = 'translations-resolve-spec-key'
const OVERRIDE = 'Override from an editor'

const [A, B] = siblingStringKeys(widgetSchema as TranslationsSchema, (l) => {
  const machine = machineFileFor(SLUG, LOCALE)?.strings[l.path]
  return typeof machine === 'string' && machine !== l.english
})
const machineText = (l: TranslationLeaf) => machineFileFor(SLUG, LOCALE)!.strings[l.path] as string
/** The marks the admin sends with OVERRIDE: its editor typed it, so they reviewed it. */
const MARKED = { [A.path]: reviewMark(A.english, OVERRIDE) }

/** `select[group][field]=true`, the shape a client declares the field it reads. */
const SELECT = A.groupField
  ? `select[${A.groupField}][${A.fieldName}]=true`
  : `select[${A.fieldName}]=true`

describe('a translations global as its readers see it', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let managerRest: RestClient
  let clientRest: RestClient

  /** A real REST read, authenticated by the test client's API key. */
  async function clientRead(query: string): Promise<Doc> {
    const { status, body, raw } = await clientRest(`/api/globals/${SLUG}?depth=0&${query}`)
    expect(status, raw).toBe(200)
    return body
  }

  const stored = (locale = LOCALE) =>
    payload.findGlobal({
      slug: SLUG,
      locale: locale as never,
      fallbackLocale: false,
      depth: 0,
      overrideAccess: true,
    }) as unknown as Promise<Doc>

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup
    await testData.createClient(payload, env.adminUser.id, {
      label: 'Translations Resolve Client',
      roles: ['sahaj-atlas-client'],
      apiKey: API_KEY,
    })
    managerRest = await createRestClientAs(env, env.adminUser)
    // Autologin would read the request as a manager, whatever key it carries.
    clientRest = createRestClientWithAuth(env, {
      Authorization: `clients API-Key ${API_KEY}`,
      DisableAutologin: 'true',
    })
  })

  afterAll(async () => {
    await cleanup()
  })

  describe('an API client', () => {
    // Nothing is stored or published in any locale yet: the access layer's
    // published-only clause would answer `{}` here, before any hook ran.
    it('reads the machine text for a locale nobody has published', async () => {
      const doc = await clientRead(`locale=${LOCALE}&${SELECT}`)
      expect(valueIn(doc, A)).toBe(machineText(A))
      expect(valueIn(doc, B)).toBe(machineText(B))
    })

    it('reads English, the schema default, in `en`', async () => {
      const doc = await clientRead(`locale=en&${SELECT}`)
      expect(valueIn(doc, A)).toBe(A.english)
      expect(valueIn(doc, B)).toBe(B.english)
    })

    it('does not serve a draft override', async () => {
      await payload.updateGlobal({
        slug: SLUG,
        locale: LOCALE,
        draft: true,
        data: { _status: 'draft', ...dataFor(A, OVERRIDE) } as never,
        overrideAccess: true,
      })
      const doc = await clientRead(`locale=${LOCALE}&${SELECT}`)
      expect(valueIn(doc, A)).toBe(machineText(A))
    })

    it('reads the override for a stored, published key and the machine text beside it', async () => {
      await payload.updateGlobal({
        slug: SLUG,
        locale: LOCALE,
        publishSpecificLocale: LOCALE,
        data: { _status: 'published', ...dataFor(A, OVERRIDE) } as never,
        overrideAccess: true,
      })
      const doc = await clientRead(`locale=${LOCALE}&${SELECT}`)
      expect(valueIn(doc, A)).toBe(OVERRIDE)
      expect(valueIn(doc, B)).toBe(machineText(B))
    })

    it('reads the published overrides alone with ?merge=false', async () => {
      const doc = await clientRead(`locale=${LOCALE}&fallback-locale=none&merge=false&${SELECT}`)
      expect(valueIn(doc, A)).toBe(OVERRIDE)
      expect(valueIn(doc, B)).toBeUndefined()
    })

    it('never serves a draft, with ?draft=true or ?merge=false', async () => {
      await payload.updateGlobal({
        slug: SLUG,
        locale: LOCALE,
        draft: true,
        data: { _status: 'draft', ...dataFor(B, 'Unpublished draft') } as never,
        overrideAccess: true,
      })
      for (const query of [`draft=true&${SELECT}`, `draft=true&merge=false&${SELECT}`]) {
        const doc = await clientRead(`locale=${LOCALE}&${query}`)
        expect(valueIn(doc, B), query).not.toBe('Unpublished draft')
      }
      // A read naming no single locale has no reader's layers to resolve, so it gets no copy.
      for (const locale of ['all', '*']) {
        const doc = await clientRead(`locale=${locale}&draft=true&${SELECT}`)
        expect(doc[A.groupField ?? A.fieldName], locale).toBeUndefined()
      }
      await payload.updateGlobal({
        slug: SLUG,
        locale: LOCALE,
        publishSpecificLocale: LOCALE,
        data: { _status: 'published', ...dataFor(A, OVERRIDE) } as never,
        overrideAccess: true,
      })
    })

    it('serves machine text, not the stale override, once a locale is unpublished', async () => {
      await payload.updateGlobal({
        slug: SLUG,
        locale: 'fr',
        publishSpecificLocale: 'fr',
        data: { _status: 'published', ...dataFor(A, OVERRIDE), review: MARKED } as never,
        overrideAccess: true,
      })
      expect(valueIn(await clientRead(`locale=fr&${SELECT}`), A)).toBe(OVERRIDE)
      await payload.updateGlobal({
        slug: SLUG,
        locale: 'fr',
        data: { _status: 'draft' } as never,
        overrideAccess: true,
      })
      const doc = await clientRead(`locale=fr&${SELECT}`)
      expect(valueIn(doc, A)).toBe(machineFileFor(SLUG, 'fr')!.strings[A.path])
      // A write naming no translation field moves no review mark.
      const fr = (await stored('fr')) as { review?: Record<string, unknown> }
      expect(fr.review?.[A.path]).toEqual(reviewMark(A.english, OVERRIDE))
    })
  })

  describe('a manager', () => {
    it('reads storage raw, so the admin shows what an editor typed', async () => {
      const { status, body } = await managerRest(
        `/api/globals/${SLUG}?depth=0&locale=${LOCALE}&fallback-locale=none&${SELECT}`,
      )
      expect(status).toBe(200)
      expect(valueIn(body as Doc, A)).toBe(OVERRIDE)
      expect(valueIn(body as Doc, B)).toBeUndefined()
    })
  })

  describe('a save', () => {
    it('keeps the review marks it carries, for declared keys only', async () => {
      await payload.updateGlobal({
        slug: SLUG,
        locale: LOCALE,
        data: { review: { ...MARKED, 'gone.key': reviewMark('a', 'b') } } as never,
        overrideAccess: true,
      })
      expect((await stored()).review).toEqual(MARKED)
    })

    it('moves no mark when it carries none', async () => {
      await payload.updateGlobal({
        slug: SLUG,
        locale: LOCALE,
        data: dataFor(A, 'Reworded by a script') as never,
        overrideAccess: true,
      })
      expect((await stored()).review).toEqual(MARKED)
      await payload.updateGlobal({
        slug: SLUG,
        locale: LOCALE,
        data: dataFor(A, OVERRIDE) as never,
        overrideAccess: true,
      })
    })

    it('stores nothing for a value equal to the machine text', async () => {
      await payload.updateGlobal({
        slug: SLUG,
        locale: LOCALE,
        data: dataFor(B, machineText(B)) as never,
        overrideAccess: true,
      })
      const doc = await stored()
      expect(valueIn(doc, B)).toBeUndefined()
      expect((doc.review as Record<string, unknown> | undefined)?.[B.path]).toBeUndefined()
    })

    it('stores nothing for a value equal to the schema default in English', async () => {
      await payload.updateGlobal({
        slug: SLUG,
        locale: 'en',
        data: dataFor(B, B.english) as never,
        overrideAccess: true,
      })
      expect(valueIn(await stored('en'), B)).toBeUndefined()
    })
  })
})
