import { describe, expect, it } from 'vitest'

import { at } from '@/fixture/at'
import { fixtureGate, refusalMessage, type FixtureGateInput } from '@/fixture/gate'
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

describe('refusalMessage', () => {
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
    expect(refusalMessage(refused)).toMatch(/^insert or update on table "app_cards" violates/)
    expect(refusalMessage(refused)).toContain('Failed query: insert into "app_cards"')
  })

  it('names every field a Payload validation error refused', () => {
    const refused = Object.assign(new Error('The following field is invalid: Name'), {
      data: {
        errors: [
          { path: 'name', message: 'This field is required.' },
          { path: 'gender', message: 'This field is required.' },
        ],
      },
    })
    expect(refusalMessage(refused)).toBe(
      'The following field is invalid: Name — name: This field is required. — ' +
        'gender: This field is required.',
    )
  })

  it('describes something thrown that is not an error', () => {
    expect(refusalMessage('refused')).toBe('refused')
    expect(refusalMessage(new Error('plain'))).toBe('plain')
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
