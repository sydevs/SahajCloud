import { describe, expect, it } from 'vitest'

import {
  emailFromSearch,
  inviteEmailOf,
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

  it('leaves the options alone for an ordinary search', () => {
    expect(withInviteOption([{ options: [anna] }], 'Ann', 'managers')).toEqual([anna])
  })
})
