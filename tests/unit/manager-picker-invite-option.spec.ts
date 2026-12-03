import { wordBoundariesRegex } from 'payload/shared'
import { describe, expect, it } from 'vitest'

import {
  HINT_UNDER_MATCHES,
  emailFromSearch,
  inviteEmailOf,
  isHintValue,
  withInviteOption,
} from '@/components/admin/ManagerPicker/inviteOption'

const anna = { allowEdit: true, label: 'Anna Novak', relationTo: 'managers', value: 7 }

describe('the manager picker invite option', () => {
  it('offers itself only for a search that reads as an address', () => {
    expect(emailFromSearch('Anna')).toBeNull()
    expect(emailFromSearch('anna@')).toBeNull()
    expect(emailFromSearch('anna@example')).toBeNull()
    expect(emailFromSearch(' Anna@Example.org ')).toBe('anna@example.org')
  })

  it('flattens the groups and appends the option, carrying the address', () => {
    const options = withInviteOption([{ options: [anna] }], 'Anna@Example.org', 'managers')
    expect(options[0]).toBe(anna)
    const invite = options[1]!
    expect(inviteEmailOf(invite.value)).toBe('anna@example.org')
    expect(inviteEmailOf(anna.value)).toBeNull()
  })

  it('labels the option with the address, which Payload filters options by', () => {
    const [invite] = withInviteOption([{ options: [] }], ' Anna@Example.org ', 'managers')
    // Case is the display's own choice: `wordBoundariesRegex` ends `'i'`.
    expect(invite!.label.toLowerCase()).toContain('anna@example.org')
  })

  it('ends a short list of matches with a hint nobody can pick', () => {
    const options = withInviteOption([{ options: [anna] }], 'Ann Nov', 'managers')
    expect(options[0]).toBe(anna)
    const hint = options[1]!
    expect(hint.isDisabled).toBe(true)
    expect(isHintValue(hint.value)).toBe(true)
    expect(inviteEmailOf(hint.value)).toBeNull()
    // Payload's own filter, so the hint survives the search that asked for it.
    expect(wordBoundariesRegex('Ann Nov').test(hint.label)).toBe(true)
    expect(
      wordBoundariesRegex('ann@ex').test(withInviteOption([], 'ann@ex', 'managers')[0]!.label),
    ).toBe(true)
  })

  it('counts the matches, not every option loaded', () => {
    const many = Array.from({ length: HINT_UNDER_MATCHES + 1 }, (_, value) => ({ ...anna, value }))
    expect(withInviteOption([{ options: many }], 'Ann', 'managers')).toEqual(many)
    expect(withInviteOption([{ options: many }], 'zzq', 'managers')).toHaveLength(many.length + 1)
  })

  it('leaves an empty search alone', () => {
    expect(withInviteOption([{ options: [anna] }], '  ', 'managers')).toEqual([anna])
  })
})
