/**
 * The "Invite …" option the manager pickers add while the search box holds an
 * email address. Pure, so the unit lane covers it without mounting the picker.
 */

/** Marks the option's value, which is never a manager id. */
const INVITE_PREFIX = 'invite:'

/**
 * Loose on purpose: it only decides when to offer the option. `Managers`' own
 * validator decides whether an account can be opened for the address.
 */
const EMAIL_LIKE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** The address a search names, lowercased as Payload stores it, or `null`. */
export function emailFromSearch(search: string): string | null {
  const trimmed = search.trim()
  return EMAIL_LIKE.test(trimmed) ? trimmed.toLowerCase() : null
}

/** The address an option invites, or `null` for an ordinary manager option. */
export function inviteEmailOf(value: unknown): string | null {
  return typeof value === 'string' && value.startsWith(INVITE_PREFIX)
    ? value.slice(INVITE_PREFIX.length)
    : null
}

interface PickerOption {
  allowEdit: boolean
  label: string
  relationTo?: string
  value: number | string
}

/**
 * The picker's options, flattened as Payload flattens a single-collection
 * relationship's, plus the invite option when the search is an address.
 *
 * ⚠ **The label carries the search text verbatim.** Payload's `filterOption`
 * keeps only options whose label contains what was typed, so a label naming
 * the lowercased address alone would hide the option from `Anna@…`.
 */
export function withInviteOption(
  groups: { options: PickerOption[] }[],
  search: string,
  relationTo: string,
): PickerOption[] {
  const options = groups.flatMap((group) => group.options)
  const email = emailFromSearch(search)
  if (!email) return options
  return [
    ...options,
    {
      allowEdit: false,
      label: `Invite ${search.trim()}`,
      relationTo,
      value: `${INVITE_PREFIX}${email}`,
    },
  ]
}
