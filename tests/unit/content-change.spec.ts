import type { PayloadRequest, SelectType } from 'payload'

import { describe, expect, it, vi } from 'vitest'

import { contentChangedAtField, stampContentChange } from '@/lib/atlas/contentChange'

/**
 * `contentChangedAt` (#1427): stamped only for a change a visitor can see, and read against the
 * published row where `originalDoc` is not it. The database half is in
 * `tests/int/atlas-sitemap.int.spec.ts`.
 */
const STORED = '2026-12-01T00:00:00.000Z'

const collection = (drafts: boolean) =>
  ({
    slug: 'events',
    versions: drafts ? { drafts: true } : false,
    flattenedFields: [
      { name: 'title', type: 'text', virtual: true },
      { name: 'titleTranslations', type: 'array', flattenedFields: [] },
      { name: 'website', type: 'text' },
      { name: 'label', type: 'text' },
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

const PAGE: SelectType = { title: true, website: true, schedule: true }

const row = (extra: Record<string, unknown> = {}) => ({
  id: 7,
  _status: 'published',
  website: 'https://example.com',
  titleTranslations: [{ id: 'a', language: 'en', value: 'Evening' }],
  schedule: { firstDate: '2026-12-17T10:00:00.000Z' },
  contentChangedAt: STORED,
  ...extra,
})

const run = async (args: {
  data: Record<string, unknown>
  originalDoc?: Record<string, unknown>
  operation?: 'create' | 'update'
  drafts?: boolean
  user?: { collection: string } | null
  published?: Record<string, unknown>
  context?: Record<string, unknown>
}) => {
  const findByID = vi.fn().mockResolvedValue(args.published)
  const req = {
    context: args.context ?? {},
    user: args.user ?? null,
    payload: { findByID },
  } as unknown as PayloadRequest
  const result = await stampContentChange(PAGE)({
    collection: collection(args.drafts ?? true),
    data: args.data,
    operation: args.operation ?? 'update',
    originalDoc: args.originalDoc,
    req,
  } as never)
  return { result: result as Record<string, unknown>, findByID }
}

describe('contentChangedAtField', () => {
  it('is written by the hook alone: no API caller creates or updates it', async () => {
    const { access } = contentChangedAtField()
    expect(await access?.create?.({} as never)).toBe(false)
    expect(await access?.update?.({} as never)).toBe(false)
  })
})

describe('stampContentChange', () => {
  it('stamps a page created published, and not a draft', async () => {
    const created = await run({ data: { _status: 'published' }, operation: 'create' })
    expect(created.result.contentChangedAt).toEqual(expect.any(String))
    const drafted = await run({ data: { _status: 'draft' }, operation: 'create' })
    expect(drafted.result.contentChangedAt).toBeNull()
  })

  it('keeps the stored date for a re-save that spells the same values another way', async () => {
    const { result, findByID } = await run({
      originalDoc: row(),
      data: row({
        schedule: { firstDate: '2026-12-17T10:00:00+00:00' },
        // A manager's read pads an empty row per language offered.
        titleTranslations: [
          { id: 'z', language: 'en', value: 'Evening' },
          { language: 'fr', value: null },
        ],
      }),
      user: { collection: 'managers' },
    })
    expect(result.contentChangedAt).toBe(STORED)
    expect(findByID).not.toHaveBeenCalled()
  })

  it('stamps a change to a field a page shows, in a row or in a group', async () => {
    for (const change of [
      { website: 'https://example.com/new' },
      { titleTranslations: [{ language: 'en', value: 'Morning' }] },
      { schedule: { firstDate: '2026-12-18T10:00:00.000Z' } },
    ]) {
      const { result } = await run({ originalDoc: row(), data: row(change) })
      expect(result.contentChangedAt).not.toBe(STORED)
    }
  })

  it('ignores a field no page shows, and a computed one', async () => {
    const { result } = await run({
      originalDoc: row({ label: 'a', title: 'x' }),
      data: row({ label: 'b', title: 'y' }),
    })
    expect(result.contentChangedAt).toBe(STORED)
  })

  it('ignores a computed field inside a group, as a whole-document save carries it stale', async () => {
    const { result } = await run({
      originalDoc: row({
        schedule: {
          firstDate: '2026-12-17T10:00:00.000Z',
          upcomingDates: ['2026-12-20T10:00:00Z'],
        },
      }),
      data: row({
        schedule: {
          firstDate: '2026-12-17T10:00:00.000Z',
          upcomingDates: ['2026-12-27T10:00:00Z'],
        },
      }),
    })
    expect(result.contentChangedAt).toBe(STORED)
  })

  it('stamps a page restored from the trash, and not a save that leaves it there', async () => {
    const gone = '2026-12-18T00:00:00.000Z'
    const restored = await run({
      originalDoc: row({ deletedAt: gone }),
      data: row({ deletedAt: null }),
    })
    expect(restored.result.contentChangedAt).not.toBe(STORED)
    const still = await run({
      originalDoc: row({ deletedAt: gone }),
      data: row({ deletedAt: gone }),
    })
    expect(still.result.contentChangedAt).toBe(STORED)
  })

  it('leaves a draft save alone, whatever it changes', async () => {
    const { result } = await run({
      originalDoc: row(),
      data: row({ _status: 'draft', website: 'https://example.com/draft' }),
    })
    expect(result.contentChangedAt).toBe(STORED)
  })

  it('compares a publish with the published row, not the pending draft', async () => {
    // The draft changed the website; the publish names only its status, so `data` carries the draft.
    const draft = row({ _status: 'draft', website: 'https://example.com/draft' })
    const changed = await run({
      originalDoc: draft,
      data: { ...draft, _status: 'published' },
      published: row(),
    })
    expect(changed.findByID).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 7,
        draft: false,
        trash: true,
        req: expect.objectContaining({ user: null }),
      }),
    )
    expect(changed.result.contentChangedAt).not.toBe(STORED)

    // A pending draft that changed nothing a visitor sees goes live without a new date.
    const quiet = row({ _status: 'draft', label: 'only a label' })
    const unchanged = await run({
      originalDoc: quiet,
      data: { ...quiet, _status: 'published' },
      published: row(),
    })
    expect(unchanged.result.contentChangedAt).toBe(STORED)
  })

  it('stamps the first publication of a page that was a draft', async () => {
    const draft = row({ _status: 'draft', contentChangedAt: null })
    const { result } = await run({
      originalDoc: draft,
      data: { ...draft, _status: 'published' },
      published: draft,
    })
    expect(result.contentChangedAt).toEqual(expect.any(String))
  })

  it('reads the published row for a client write naming rows, which its read withheld', async () => {
    const { result, findByID } = await run({
      originalDoc: row({ titleTranslations: undefined }),
      data: row(),
      user: { collection: 'clients' },
      published: row(),
    })
    expect(findByID).toHaveBeenCalledTimes(1)
    expect(result.contentChangedAt).toBe(STORED)
  })

  it('reads nothing for a client write that names no rows, which has none to misjudge', async () => {
    // Payload gives every field a key on `data`; a withheld row is one with no value.
    const withheld = row({ titleTranslations: undefined })
    const { result, findByID } = await run({
      originalDoc: withheld,
      data: { ...withheld, registrationsFull: true },
      user: { collection: 'clients' },
    })
    expect(findByID).not.toHaveBeenCalled()
    expect(result.contentChangedAt).toBe(STORED)
  })

  it('reads nothing extra for a job, which has every row', async () => {
    const { result, findByID } = await run({ originalDoc: row(), data: row(), user: null })
    expect(findByID).not.toHaveBeenCalled()
    expect(result.contentChangedAt).toBe(STORED)
  })

  it('keeps the date a fixture entry names, and dates a published one that names none', async () => {
    const named = await run({
      data: { _status: 'published', contentChangedAt: STORED },
      operation: 'create',
      context: { fixture: true },
    })
    expect(named.result).toEqual({ _status: 'published', contentChangedAt: STORED })
    const unnamed = await run({
      data: { _status: 'published' },
      operation: 'create',
      context: { fixture: true },
    })
    expect(unnamed.result.contentChangedAt).toEqual(expect.any(String))
    const draft = await run({
      data: { _status: 'draft' },
      operation: 'create',
      context: { fixture: true },
    })
    expect(draft.result.contentChangedAt).toBeNull()
  })

  it('dates a fixture update from the row, never from the clock', async () => {
    const { result } = await run({
      originalDoc: row({ contentChangedAt: null, createdAt: '2026-11-01T00:00:00.000Z' }),
      data: row({ contentChangedAt: null, website: 'https://example.com/new' }),
      context: { fixture: true },
    })
    expect(result.contentChangedAt).toBe('2026-11-01T00:00:00.000Z')
  })

  it('dates a published row with no date by its creation when a save changes nothing', async () => {
    const created = '2026-11-01T00:00:00.000Z'
    const { result } = await run({
      originalDoc: row({ contentChangedAt: null, createdAt: created }),
      data: row({ contentChangedAt: null }),
    })
    expect(result.contentChangedAt).toBe(created)
  })

  it('dates a published row with no date by its creation when a pending draft changes nothing', async () => {
    const created = '2026-11-01T00:00:00.000Z'
    const { result } = await run({
      originalDoc: row({ _status: 'draft', contentChangedAt: null, createdAt: created }),
      data: row({ _status: 'published', contentChangedAt: null }),
      published: row({ contentChangedAt: null }),
      user: { collection: 'managers' },
    })
    expect(result.contentChangedAt).toBe(created)
  })

  it('dates a collection without drafts by its first save and its changes', async () => {
    const created = await run({ data: {}, operation: 'create', drafts: false })
    expect(created.result.contentChangedAt).toEqual(expect.any(String))
    const resaved = await run({
      drafts: false,
      originalDoc: { id: 7, website: 'a', contentChangedAt: STORED },
      data: { website: 'a' },
    })
    expect(resaved.result.contentChangedAt).toBe(STORED)
  })

  it('takes a status a body names for no status where the collection has no drafts', async () => {
    // A region has no `_status`, but a body may carry one, and a draft would freeze its date.
    const { result } = await run({
      drafts: false,
      originalDoc: { id: 7, website: 'a', contentChangedAt: STORED },
      data: { website: 'b', _status: 'draft' },
    })
    expect(result.contentChangedAt).not.toBe(STORED)
  })
})
