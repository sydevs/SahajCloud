/**
 * Resend tags on a responsibility email: the writer and the reader agree, and
 * a value Resend would refuse never leaves (`src/plugins/email/tags.ts`).
 */
import { describe, expect, it } from 'vitest'

import { readResponsibilityTags, responsibilityTags } from '@/plugins/email'

const asRecord = (tags: { name: string; value: string }[]) =>
  Object.fromEntries(tags.map((tag) => [tag.name, tag.value]))

describe('responsibility tags', () => {
  it('round-trips the reader, the assigner and the documents named', () => {
    const tags = responsibilityTags({
      assigner: 3,
      documents: [
        { collection: 'events', ids: [7, 8] },
        { collection: 'regions', ids: [1] },
      ],
      manager: 42,
      project: 'sahaj-atlas',
    })

    expect(readResponsibilityTags(asRecord(tags))).toEqual({
      assigner: 3,
      documents: { events: [7, 8], regions: [1] },
      manager: 42,
      project: 'sahaj-atlas',
    })
  })

  it('writes only characters Resend accepts, and no value over 256 of them', () => {
    const tags = responsibilityTags({
      documents: [
        { collection: 'events', ids: Array.from({ length: 200 }, (_, i) => 10_000 + i) },
        // Not a collection a bounce notice can open, so it is not carried at all.
        { collection: 'managers', ids: [1] },
      ],
      manager: 'a b',
      project: 'sahaj-atlas',
    })

    for (const { name, value } of tags) {
      expect(`${name}=${value}`).toMatch(/^[A-Za-z0-9_-]+=[A-Za-z0-9_-]+$/)
      expect(value.length).toBeLessThanOrEqual(256)
    }
    const events = asRecord(tags).events!
    // Cut between ids, never through one.
    expect(events.split('-').every((id) => id.length === 5)).toBe(true)
    expect(asRecord(tags)).not.toHaveProperty('managers')
  })

  it('reads nothing from another kind of email, or one naming no reader', () => {
    expect(readResponsibilityTags({ kind: 'signin', manager: '7' })).toBeNull()
    expect(readResponsibilityTags({ kind: 'responsibility' })).toBeNull()
    expect(readResponsibilityTags(undefined)).toBeNull()
  })
})
