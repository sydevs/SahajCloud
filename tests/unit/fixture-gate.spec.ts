import { ValidationError } from 'payload'
import { beforeEach, describe, expect, it } from 'vitest'

import { at } from '@/fixture/at'
import {
  bootForFixture,
  fixtureGate,
  fixtureRefusals,
  fixtureStatus,
  refusalLine,
  type FixtureGateInput,
  type FixtureRefusal,
  type FixtureStatus,
} from '@/fixture/gate'
import { entryHash } from '@/fixture/load'
import type { FixtureEntry } from '@/fixture/types'

/** A Railway preview's Next server: the one place the fixture always loads. */
const PREVIEW: FixtureGateInput = {
  isProduction: false,
  nextRuntime: 'nodejs',
  nextPhase: undefined,
  nodeEnv: 'production',
  e2e: false,
}

describe('fixtureGate', () => {
  it('loads in a preview’s or a laptop’s Next server', () => {
    expect(fixtureGate(PREVIEW)).toBe(true)
    expect(fixtureGate({ ...PREVIEW, nodeEnv: 'development' })).toBe(true)
  })

  it.each<[string, Partial<FixtureGateInput>]>([
    ['production', { isProduction: true }],
    ['a script, a seed or a test, outside the Next server', { nextRuntime: undefined }],
    ['the build', { nextPhase: 'phase-production-build' }],
    ['the test lanes', { nodeEnv: 'test' }],
    ['an E2E run', { e2e: true }],
  ])('never loads in %s', (_name, patch) => {
    expect(fixtureGate({ ...PREVIEW, ...patch })).toBe(false)
  })
})

describe('bootForFixture', () => {
  // The gate's own state, which `onInit` is the other writer of. A spec seeds it
  // to stand in for a boot that got that far.
  const state = globalThis as {
    __sahajFixture?: { status?: FixtureStatus; refused: FixtureRefusal[] }
  }

  beforeEach(() => {
    delete state.__sahajFixture
  })

  // Before this, the route swallowed the boot error and answered `loading` with
  // nothing beside it, for as long as the preview lived (#1434).
  it('publishes what a boot threw, so /api/health says why it is still loading', async () => {
    await bootForFixture(() => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.1:5432')))

    expect(fixtureRefusals()).toEqual([
      { slug: 'payload-boot', id: null, message: 'connect ECONNREFUSED 10.0.0.1:5432' },
    ])
  })

  // `startFixtureLoad` returns early on any status, and Payload drops a failed
  // init's cache entry — so a `failed` written here would pin the preview
  // dataless, where the next poll re-boots and can still reach `loaded`.
  it('writes no status, so a later boot still starts the load', async () => {
    await bootForFixture(() => Promise.reject(new Error('boot refused')))

    expect(fixtureStatus()).toBeUndefined()
  })

  // `init` runs `onInit` partway through and can throw after it, where wiping
  // the status would let the next poll start a second load beside the first.
  it('never clears a status the load already set', async () => {
    state.__sahajFixture = { status: 'loading', refused: [] }

    await bootForFixture(() => Promise.reject(new Error('cron setup refused')))

    expect(fixtureStatus()).toBe('loading')
    expect(fixtureRefusals()).toEqual([])
  })

  it('records nothing when the boot succeeds, leaving the loader the only writer', async () => {
    state.__sahajFixture = { status: 'loading', refused: [] }

    await bootForFixture(() => Promise.resolve('booted'))

    expect(fixtureStatus()).toBe('loading')
    expect(fixtureRefusals()).toEqual([])
  })
})

describe('refusalLine', () => {
  // Both shapes as a local load published them; the annotation shows the first
  // 200 characters, and neither error puts its diagnosis at the front of
  // `message` (#1368).
  it('leads with the constraint a refused insert broke, not its statement', () => {
    const refused = Object.assign(
      new Error('Failed query: insert into "app_cards" ("id", "label") values ($1, $2)'),
      {
        cause: new Error(
          'insert or update on table "app_cards" violates foreign key constraint ' +
            '"app_cards_default_lecture_id_lectures_id_fk"',
        ),
      },
    )
    expect(refusalLine(refused)).toMatch(/^insert or update on table "app_cards" violates/)
    expect(refusalLine(refused)).toContain('Failed query: insert into "app_cards"')
  })

  // A real `ValidationError`, because the narrowing asks `instanceof`: a
  // look-alike carrying the same `data` reaches the plain-message path instead.
  it('adds each field’s own reason to the names Payload already listed', () => {
    const refused = new ValidationError({
      collection: 'narrators',
      errors: [
        { label: 'Name', message: 'This field is required.', path: 'name' },
        { label: 'Gender', message: 'This field is required.', path: 'gender' },
      ],
    })
    expect(refusalLine(refused)).toBe(
      'The following fields are invalid: Name, Gender — Name: This field is required. — ' +
        'Gender: This field is required.',
    )
  })

  // Most of this repo's own refusals name no label (`requireRegion`,
  // `stateMachine/guard`), and Payload's message then carries the path.
  it('falls back to the validator’s message where the field has no label', () => {
    const refused = new ValidationError({
      errors: [{ message: 'A class needs a region.', path: 'region' }],
    })
    expect(refusalLine(refused)).toBe(
      'The following field is invalid: region — A class needs a region.',
    )
  })

  it('describes something thrown that is not an error', () => {
    expect(refusalLine('refused')).toBe('refused')
    expect(refusalLine(new Error('plain'))).toBe('plain')
  })
})

describe('entryHash', () => {
  const now = new Date('2026-11-16T10:00:00Z')
  const entry: FixtureEntry<'narrators'> = {
    id: 1_906_001,
    data: { name: 'Fixture Asha', gender: 'female' },
  }

  it('moves with the content and never with the id', () => {
    expect(entryHash(entry, null, now)).toBe(entryHash({ ...entry, id: 1_906_002 }, null, now))
    expect(entryHash(entry, null, now)).not.toBe(
      entryHash<'narrators'>({ ...entry, data: { ...entry.data, name: 'Fixture Bea' } }, null, now),
    )
  })

  it('moves an upload’s hash weekly, so the 7-day preview sweep never strands its file', () => {
    const file = Buffer.from('bytes')
    const nextWeek = new Date('2026-11-23T10:00:00Z')
    expect(entryHash(entry, file, now)).toBe(entryHash(entry, file, new Date('2026-11-17T09:00Z')))
    expect(entryHash(entry, file, now)).not.toBe(entryHash(entry, file, nextWeek))
    expect(entryHash(entry, null, now)).toBe(entryHash(entry, null, nextWeek))
  })
})

describe('at', () => {
  it('resolves to the day and time asked, in UTC, whatever the hour now', () => {
    expect(at({ days: -3, hour: 18 }, new Date('2026-11-16T23:59:00Z'))).toBe(
      '2026-11-13T18:00:00.000Z',
    )
    expect(at({ days: -3, hour: 18 }, new Date('2026-11-16T00:01:00Z'))).toBe(
      '2026-11-13T18:00:00.000Z',
    )
  })
})
