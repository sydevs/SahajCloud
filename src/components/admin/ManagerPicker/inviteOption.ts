import { wordBoundariesRegex } from 'payload/shared'

/**
 * The "Invite …" option the manager pickers add while the search box holds an
 * email address, and the hint pointing there while it holds anything else.
 * Pure, so the unit lane covers it without mounting the picker.
 */

/** Marks the option's value, which is never a manager id. */
const INVITE_PREFIX = 'invite:'
const HINT_PREFIX = 'hint:'

/** At or under this many matches, the menu ends with the hint. */
export const HINT_UNDER_MATCHES = 3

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

/** The hint is an option nobody can pick, so this only guards a stray one. */
export function isHintValue(value: unknown): boolean {
  return typeof value === 'string' && value.startsWith(HINT_PREFIX)
}

interface PickerOption {
  allowEdit: boolean
  isDisabled?: boolean
  label: string
  relationTo?: string
  value: number | string
}

/**
 * The picker's options, flattened as Payload flattens a single-collection
 * relationship's, plus one at the end: "Invite …" when the search is an
 * address, or a disabled hint saying to type one when the search matches
 * {@link HINT_UNDER_MATCHES} managers or fewer.
 *
 * ⚠ **Each added option's label has to carry the search text.** Payload's
 * `filterOption` keeps only options whose label holds every word typed, so a
 * label without it would hide the option from the search that asked for it.
 */
export function withInviteOption(
  groups: { options: PickerOption[] }[],
  search: string,
  relationTo: string,
): PickerOption[] {
  const options = groups.flatMap((group) => group.options)
  const typed = search.trim()
  if (!typed) return options
  const email = emailFromSearch(typed)
  if (email) {
    return [
      ...options,
      { allowEdit: false, label: `Invite ${typed}`, relationTo, value: `${INVITE_PREFIX}${email}` },
    ]
  }
  // The menu holds every option loaded so far; Payload filters them as it draws.
  const matches = wordBoundariesRegex(typed)
  if (options.filter((option) => matches.test(option.label)).length > HINT_UNDER_MATCHES) {
    return options
  }
  return [
    ...options,
    {
      allowEdit: false,
      isDisabled: true,
      label: typed.includes('@')
        ? `Finish typing “${typed}” to invite them`
        : `“${typed}” not listed? Type their email address to invite them`,
      relationTo,
      value: HINT_PREFIX,
    },
  ]
}
