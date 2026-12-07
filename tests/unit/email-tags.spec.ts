/**
 * Resend tags on a responsibility email: the writer and the reader agree, and
 * a value Resend would refuse never leaves (`src/plugins/email/tags.ts`).
 */
import { describe, expect, it } from 'vitest'

import { readResponsibilityTags, responsibilityTags } from '@/plugins/email'

const asRecord = (tags: { name: string; value: string }[]) =>
  Object.fromEntries(tags.map((tag) => [tag.name, tag.value]))

describe('responsibility tags', () => {
  it('round-trips the reader, the assigner and the project', () => {
    const tags = responsibilityTags({ assigner: 3, manager: 42, project: 'sahaj-atlas' })

    expect(readResponsibilityTags(asRecord(tags))).toEqual({
      assigner: 3,
      manager: 42,
      project: 'sahaj-atlas',
    })
  })

  it('writes only characters Resend accepts', () => {
    for (const { name, value } of responsibilityTags({ manager: 'a b', project: 'sahaj-atlas' })) {
      expect(`${name}=${value}`).toMatch(/^[A-Za-z0-9_-]+=[A-Za-z0-9_-]+$/)
    }
  })

  it('reads nothing from another kind of email, or one naming no reader', () => {
    expect(readResponsibilityTags({ kind: 'signin', manager: '7' })).toBeNull()
    expect(readResponsibilityTags({ kind: 'responsibility' })).toBeNull()
    expect(readResponsibilityTags(undefined)).toBeNull()
  })
})
