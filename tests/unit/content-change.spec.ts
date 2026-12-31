import type { PayloadRequest } from 'payload'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { contentChangedAtField, stampContentChange } from '@/lib/atlas/contentChange'

/**
 * `contentChangedAt` (#1427): dated now by a change a visitor can see, read against the live row
 * where `originalDoc` is a pending draft, and otherwise left out of the write, so the stored date
 * stands. The database half is in `tests/int/atlas-sitemap.int.spec.ts`.
 */
const STORED = '2026-12-01T00:00:00.000Z'
const NOW = '2026-12-31T12:00:00.000Z'

const collection = (drafts: boolean) =>
  ({
    slug: 'events',
    versions: drafts ? { drafts: true } : false,
    flattenedFields: [
      { name: 'title', type: 'text', virtual: true },
      {
        name: 'titleTranslations',
        type: 'array',
        custom: { translationRowsOf: 'title' },
        flattenedFields: [],
      },
      { name: 'website', type: 'text' },
      { name: 'label', type: 'text' },
      { name: 'qualityOpenCount', type: 'number' },
      { name: 'publicStatus', type: 'select' },
      {
        name: 'schedule',
        type: 'group',
        flattenedFields: [
          { name: 'firstDate', type: 'date' },
          { name: 'upcomingDates', type: 'json', virtual: true },
        ],
      },
    ],
  }) as never

const WATCHED = {
  title: true,
  website: true,
  schedule: true,
  publicStatus: true,
  // Off, as the Regions mount leaves `name` to `nameRegion`.
  label: false,
}

const row = (extra: Record<string, unknown> = {}) => ({
  id: 7,
  _status: 'published',
  publicStatus: 'public',
  website: 'https://example.com',
  titleTranslations: [{ id: 'a', language: 'en', value: 'Evening' }],
  schedule: { firstDate: '2026-12-17T10:00:00.000Z' },
  contentChangedAt: STORED,
  ...extra,
})

/** One save, whose `data` is the stored document with the write laid over it, as Payload has it. */
const save = async (args: {
  data: Record<string, unknown>
  originalDoc?: Record<string, unknown>
  operation?: 'create' | 'update'
  drafts?: boolean
  live?: Record<string, unknown>
}) => {
  const findByID = vi.fn().mockResolvedValue(args.live)
  const req = { context: {}, user: { collection: 'managers' }, payload: { findByID } }
  const result = await stampContentChange(WATCHED)({
    collection: collection(args.drafts ?? true),
    data: args.data,
    operation: args.operation ?? 'update',
    originalDoc: args.originalDoc ?? {},
    req: req as unknown as PayloadRequest,
  } as never)
  return { date: (result as { contentChangedAt?: unknown }).contentChangedAt, findByID }
}

describe('contentChangedAtField', () => {
  it('is written by the hook alone: no API caller creates or updates it', async () => {
    const { access } = contentChangedAtField()
    expect(await access?.create?.({} as never)).toBe(false)
    expect(await access?.update?.({} as never)).toBe(false)
  })
})

describe('stampContentChange', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(NOW) })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each<[string, Record<string, unknown>, Record<string, unknown>?]>([
    ['a plain field', { website: 'https://example.com/new' }],
    ['a translation row', { titleTranslations: [{ language: 'en', value: 'Morning' }] }],
    ['a removed translation', { titleTranslations: [] }],
    ['a field in a group', { schedule: { firstDate: '2026-12-18T10:00:00.000Z' } }],
    ['its return to public view', { publicStatus: 'public' }, { publicStatus: 'trashed' }],
  ])('dates a page by a change to %s', async (_name, change, stored = {}) => {
    const originalDoc = row(stored)
    const { date, findByID } = await save({ originalDoc, data: { ...originalDoc, ...change } })
    expect(date).toBe(NOW)
    expect(findByID).not.toHaveBeenCalled()
  })

  it.each([
    ['a field its mount turns off', { label: 'b' }],
    ['a field no page shows', { qualityOpenCount: 2 }],
    ['a computed field', { title: 'Computed' }],
    [
      'a computed field in a group',
      { schedule: { ...row().schedule, upcomingDates: ['2026-12-27T10:00:00Z'] } },
    ],
    ['the same instant spelled another way', { schedule: { firstDate: '2026-12-17T10:00:00Z' } }],
    [
      // A manager's read pads an empty row per language offered.
      'regenerated row ids and a padded row',
      {
        titleTranslations: [
          { id: 'z', language: 'en', value: 'Evening' },
          { language: 'fr', value: null },
        ],
      },
    ],
  ])('leaves the stored date for %s', async (_name, change) => {
    const { date, findByID } = await save({ originalDoc: row(), data: row(change) })
    expect(date).toBeUndefined()
    expect(findByID).not.toHaveBeenCalled()
  })

  it('dates a page created published, and not a draft, whatever it changes', async () => {
    const created = await save({ data: row(), operation: 'create' })
    expect(created.date).toBe(NOW)
    const drafted = await save({ data: row({ _status: 'draft' }), operation: 'create' })
    expect(drafted.date).toBeUndefined()
    const saved = await save({
      originalDoc: row(),
      data: row({ _status: 'draft', website: 'https://example.com/draft' }),
    })
    expect(saved.date).toBeUndefined()
  })

  it('compares a publish with the live row, not the pending draft', async () => {
    // The publish names only its status, so `data` carries the draft's edits.
    const publish = (draft: Record<string, unknown>) =>
      save({ originalDoc: draft, data: { ...draft, _status: 'published' }, live: row() })

    const edited = await publish(row({ _status: 'draft', website: 'https://example.com/draft' }))
    expect(edited.date).toBe(NOW)
    expect(edited.findByID).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 7,
        draft: false,
        trash: true,
        req: expect.objectContaining({ user: null }),
      }),
    )
    const relabelled = await publish(row({ _status: 'draft', label: 'Internal' }))
    expect(relabelled.date).toBeUndefined()
  })

  it('takes a status a body names for no status where the collection has no drafts', async () => {
    // A region has no `_status`, but a body may carry one, and a draft would freeze its date.
    const originalDoc = { id: 7, website: 'a', contentChangedAt: STORED }
    const { date } = await save({
      drafts: false,
      originalDoc,
      data: { ...originalDoc, website: 'b', _status: 'draft' },
    })
    expect(date).toBe(NOW)
  })
})
