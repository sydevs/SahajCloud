/**
 * `availableLocales` on all three config globals: English is always offered,
 * and another locale only once code translates it (a committed machine file).
 *
 * The pure halves are `tests/unit/available-locales.spec.ts` and
 * `tests/unit/machine-check.spec.ts`. Every non-English locale ships a machine
 * file for every global, so no locale is refused for coverage here; what these
 * cases hold is that the field mounts on each surface and reads over REST.
 */
import type { RestClient } from '../utils/restRequest'
import type { Payload } from 'payload'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createRestClient } from '../utils/restRequest'
import { createTestEnvironment } from '../utils/testHelpers'

/**
 * The `availableLocales` message out of a refused write.
 *
 * A `ValidationError`'s own message only names the invalid fields ("The
 * following field is invalid: Available languages") — the sentence the operator
 * reads is per-field, under `data.errors`. Asserting the top-level message
 * would pass for every rejection reason alike, including the ones these cases
 * exist to tell apart.
 */
async function localesErrorOrNull(write: () => Promise<unknown>): Promise<string | null> {
  try {
    await write()
    return null
  } catch (error) {
    const { data } = error as { data?: { errors?: { path?: string; message?: string }[] } }
    const entry = data?.errors?.find((e) => e.path === 'availableLocales')
    // A write can also fail on an unrelated required field — `wm-web-config`
    // has four. That is not this field refusing, so it reports null.
    return entry?.message ?? null
  }
}

async function localesError(write: () => Promise<unknown>): Promise<string> {
  const message = await localesErrorOrNull(write)
  if (message === null) throw new Error('Expected availableLocales to refuse the write')
  return message
}

describe('availableLocales', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let rest: RestClient

  beforeAll(async () => {
    const testEnv = await createTestEnvironment()
    payload = testEnv.payload
    cleanup = testEnv.cleanup
    rest = await createRestClient(testEnv)
  })

  afterAll(async () => {
    await cleanup()
  })

  const setLocales = (
    slug: 'sy-atlas-config' | 'wm-app-config' | 'wm-web-config',
    locales: string[],
  ) =>
    payload.updateGlobal({
      slug,
      data: { availableLocales: locales } as never,
      overrideAccess: true,
    })

  describe('the English invariant', () => {
    // Every other locale falls back to it, so a set without it describes a
    // site that cannot render at all.
    it('refuses a set that omits English', async () => {
      expect(await localesError(() => setLocales('sy-atlas-config', ['fr']))).toMatch(
        /English must always be available/,
      )
    })

    it('accepts English alone', async () => {
      await expect(setLocales('sy-atlas-config', ['en'])).resolves.toBeDefined()
    })

    // ...and a partial write that never mentions the field still validates it,
    // which is how the other int suites found out.
    it('lets an unrelated partial write through once the field has a value', async () => {
      await expect(
        payload.updateGlobal({
          slug: 'sy-atlas-config',
          data: { defaultZoomLevel: 8 } as never,
          overrideAccess: true,
        }),
      ).resolves.toBeDefined()
    })
  })

  describe('the machine-translation gate', () => {
    // Nothing is published here and nothing needs to be: publishing releases
    // an editor's overrides, not the language.
    it('accepts locales that have a machine file, with nothing published', async () => {
      await expect(setLocales('sy-atlas-config', ['en', 'fr', 'de'])).resolves.toBeDefined()
    })

    // Their other required fields still refuse a bare write, so the claim is
    // that `availableLocales` stops objecting.
    it('accepts the same on wm-web-config and wm-app-config', async () => {
      expect(await localesErrorOrNull(() => setLocales('wm-web-config', ['en', 'nl']))).toBeNull()
      expect(await localesErrorOrNull(() => setLocales('wm-app-config', ['en', 'it']))).toBeNull()
    })
  })

  /**
   * The one acceptance criterion the local API cannot answer: the
   * `languages` → `locales` collision this field replaced was a read-time
   * Drizzle failure, so these go through REST. The atlas case asserts the
   * stored set comes back, not merely a 200.
   */
  describe('over REST', () => {
    beforeAll(async () => {
      await setLocales('sy-atlas-config', ['en', 'de'])
    })

    it('returns 200 with the stored set for sy-atlas-config', async () => {
      const { status, body } = await rest('/api/globals/sy-atlas-config')
      expect(status).toBe(200)
      expect(body.availableLocales).toEqual(['en', 'de'])
    })

    // Unconfigured here, as in production on the deploy that ships the field:
    // the sub-table must not break the read.
    it.each(['wm-web-config', 'wm-app-config'])(
      'returns 200 for an unconfigured %s',
      async (slug) => {
        const { status, body } = await rest(`/api/globals/${slug}`)
        expect(status).toBe(200)
        expect(body.errors).toBeUndefined()
      },
    )
  })
})
