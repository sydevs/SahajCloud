import type { Payload } from 'payload'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { RefreshEventLabels } from '@/jobs/RefreshEventLabels/RefreshEventLabels'
import type { Event, Manager, Region } from '@/payload-types'

import { runTaskHandler } from '../utils/taskRunner'
import { testData, type FixtureOverrides } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

/**
 * Event copy stored once per offered language (`translatableFieldsPlugin` on
 * Events). The resolution rules themselves are unit-tested in
 * `translatable-fields-resolve.spec.ts`; this proves the wiring.
 */
describe('event copy per language', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let manager: Manager
  let region: Region

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup
    manager = await testData.createManager(payload)
    region = await testData.createRegion(payload, { name: 'Lyon' })
  })
  afterAll(async () => cleanup())

  const ONLINE: FixtureOverrides<Event> = {
    eventType: 'online',
    onlineUrl: 'https://meet.example.org/calm',
    _status: 'published',
  }

  const create = (overrides: FixtureOverrides<Event>) =>
    testData.createEvent(payload, {
      ...ONLINE,
      manager: manager.id,
      region: region.id,
      ...overrides,
    })

  const readIn = (id: number, locale: string, extra: Record<string, unknown> = {}) =>
    payload.findByID({ collection: 'events', id, locale: locale as never, depth: 0, ...extra })

  it('lands a plain write in its language, keeping every other', async () => {
    // Created in English, then written in German: two rows.
    const event = await create({ languages: ['de', 'en'], title: 'Evening Calm' })
    await payload.update({
      collection: 'events',
      id: event.id,
      locale: 'de',
      data: { title: 'Abendruhe' },
    })

    expect((await readIn(event.id, 'en')).title).toBe('Evening Calm')
    expect((await readIn(event.id, 'de')).title).toBe('Abendruhe')
    expect((await readIn(event.id, 'de')).label).toBe('Evening Calm')
  })

  it('reads the auto-title, never another language’s title, where the class is not offered', async () => {
    const event = await create({ languages: ['de'], title: 'Abendruhe' })

    const french = await readIn(event.id, 'fr')
    expect(french.title).not.toBe('Abendruhe')
    expect(french.title).toContain('Lyon')
    expect(french.translation).toMatchObject({ offered: false, languages: { title: 'fr' } })
    // Labelled by the English auto-title, the class having no English title.
    expect(french.label).toBe('Meditation at Lyon')
  })

  it('reads the original description where the class is offered but untranslated', async () => {
    const event = await create({ languages: ['de', 'en'], title: 'Ruhe' })
    await payload.update({
      collection: 'events',
      id: event.id,
      locale: 'de',
      data: { website: 'https://example.de' },
    })

    const english = await readIn(event.id, 'en')
    expect(english.website).toBe('https://example.de')
    expect(english.translation?.languages.website).toBe('de')
  })

  it('pads a manager’s read with a row per listed language, and withholds rows from API clients', async () => {
    const event = await create({ languages: ['en', 'it'], title: 'Calm' })
    const client = await testData.createClient(payload, manager.id)

    const asManager = await readIn(event.id, 'en', {
      user: { ...manager, collection: 'managers' },
      overrideAccess: true,
    })
    expect(asManager.titleTranslations?.map((row) => [row.language, row.value])).toEqual([
      ['en', 'Calm'],
      ['it', null],
    ])

    // Even naming the rows in its select.
    const asClient = await readIn(event.id, 'en', {
      user: client,
      overrideAccess: true,
      select: { title: true, titleTranslations: true },
    })
    expect(asClient.title).toBe('Calm')
    expect(asClient).not.toHaveProperty('titleTranslations')
  })

  it('resolves a live-preview populate from the unsaved rows it is posted', async () => {
    // Payload's live preview posts the admin's form state as `data`, which carries the rows
    // and no reader value; the widget renders whatever this read answers.
    const event = await create({ languages: ['de', 'en'], title: 'Saved' })
    const client = await testData.createClient(payload, manager.id)
    const stored = await readIn(event.id, 'en', {
      user: { ...manager, collection: 'managers' },
      overrideAccess: true,
    })

    const preview = await readIn(event.id, 'de', {
      user: client,
      overrideAccess: true,
      select: { title: true, translation: true },
      data: {
        ...stored,
        title: undefined,
        titleTranslations: [
          { language: 'de', value: 'Ungespeichert' },
          { language: 'en', value: 'Saved' },
        ],
      },
    })

    expect(preview.title).toBe('Ungespeichert')
    expect(preview.translation?.languages.title).toBe('de')
    expect(preview).not.toHaveProperty('titleTranslations')
  })

  it('answers a select naming the computed title alone', async () => {
    const event = await create({ languages: ['en'], title: 'Selected' })
    const doc = await readIn(event.id, 'en', { select: { title: true } })
    expect(doc.title).toBe('Selected')
  })

  it('restamps a label naming its region when the region is renamed', async () => {
    const town = await testData.createRegion(payload, { name: 'Lille' })
    const event = await create({ languages: ['fr'], region: town.id, title: 'Calme' })
    expect((await readIn(event.id, 'en')).label).toBe('Meditation at Lille')

    await payload.update({ collection: 'regions', id: town.id, data: { name: 'Lille-Centre' } })
    const { refreshed } = await runTaskHandler(RefreshEventLabels, {
      payload,
      input: { regionId: town.id },
    })

    expect(refreshed).toBe(1)
    expect((await readIn(event.id, 'en')).label).toBe('Meditation at Lille-Centre')
  })
})
