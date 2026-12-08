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

import { handleEndpoints } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import widgetSchema from '@/globals/SahajAtlasTranslations/widget.schema.json' with { type: 'json' }
import {
  collectTranslationLeaves,
  type CatalogSchema,
  type TranslationLeaf,
} from '@/lib/translations/catalog'
import { machineFileFor } from '@/lib/translations/machineText'
import { reviewMark } from '@/lib/translations/review'

import { createRestClientAs, type RestClient } from '../utils/restRequest'
import { testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

const SLUG = 'sy-atlas-translations'
const LOCALE = 'de'
const API_KEY = 'translations-resolve-spec-key'
const OVERRIDE = 'Override from an editor'

type Doc = Record<string, unknown>

/** Two plain string keys of one JSON field with English and a German machine text, no limits. */
function pickKeys(): [
  TranslationLeaf & { english: string },
  TranslationLeaf & { english: string },
] {
  const machine = machineFileFor(SLUG, LOCALE)
  const usable = collectTranslationLeaves(widgetSchema as CatalogSchema).filter(
    (l): l is TranslationLeaf & { english: string } =>
      l.innerKey !== null &&
      !l.plural &&
      typeof l.english === 'string' &&
      l.maxLength === undefined &&
      typeof machine?.strings[l.path] === 'string' &&
      machine.strings[l.path] !== l.english,
  )
  for (const first of usable) {
    const second = usable.find(
      (l) => l !== first && l.groupField === first.groupField && l.fieldName === first.fieldName,
    )
    if (second) return [first, second]
  }
  throw new Error('no two sibling keys with machine text in the atlas schema')
}

const [A, B] = pickKeys()
const machineText = (l: TranslationLeaf) => machineFileFor(SLUG, LOCALE)!.strings[l.path] as string

/** `select[group][field]=true`, the shape a client declares the field it reads. */
const SELECT = A.groupField
  ? `select[${A.groupField}][${A.fieldName}]=true`
  : `select[${A.fieldName}]=true`

function valueIn(doc: Doc, l: TranslationLeaf): unknown {
  const parent = (l.groupField ? doc[l.groupField] : doc) as Doc | undefined
  return (parent?.[l.fieldName] as Doc | undefined)?.[l.innerKey as string]
}

function dataFor(l: TranslationLeaf, value: string): Doc {
  const blob = { [l.fieldName]: { [l.innerKey as string]: value } }
  return l.groupField ? { [l.groupField]: blob } : blob
}

describe('a translations global as its readers see it', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let config: Awaited<ReturnType<typeof createTestEnvironment>>['config']
  let managerRest: RestClient

  /** A real REST read, authenticated by the test client's API key. */
  async function clientRead(query: string): Promise<Doc> {
    const response = await handleEndpoints({
      config,
      request: new Request(`http://localhost:3000/api/globals/${SLUG}?depth=0&${query}`, {
        // Autologin would read the request as a manager, whatever key it carries.
        headers: { Authorization: `clients API-Key ${API_KEY}`, DisableAutologin: 'true' },
      }),
    })
    const text = await response.text()
    expect(response.status, text).toBe(200)
    return JSON.parse(text) as Doc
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
    config = env.config
    await testData.createClient(payload, env.adminUser.id, {
      label: 'Translations Resolve Client',
      roles: ['sahaj-atlas-client'],
      apiKey: API_KEY,
    })
    managerRest = await createRestClientAs(env, env.adminUser)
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
        data: { _status: 'published', ...dataFor(A, OVERRIDE) } as never,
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
    it('marks a typed override reviewed against its English', async () => {
      const doc = (await stored()) as { review?: Record<string, unknown> }
      expect(doc.review?.[A.path]).toEqual(reviewMark(A.english, OVERRIDE))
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
