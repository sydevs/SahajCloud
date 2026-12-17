/**
 * Filter available locales in admin UI based on user permissions
 *
 * This function is used by PayloadCMS to filter which locales are shown
 * in the locale selector based on the authenticated user's roles.
 *
 * Generic Implementation: Works with any auth collection.
 */

import type { TypedAuthUser } from './types'
import type { Locale, PayloadRequest } from 'payload'

import { normalizeLocalizedRoles, rankLocalesByRoleCount } from './localizedRoles'

type FilterAvailableLocalesArgs = {
  locales: Locale[]
  req: PayloadRequest
}

/**
 * Filter available locales based on user permissions
 *
 * - Unauthenticated requests: Return only English (for login page)
 * - Admin managers: See all locales
 * - API clients: Not filtered (return all locales)
 * - Regular managers: exactly the locales they hold a role in, most roles first
 * - Managers with roles in no locale: English only
 * - Inactive managers: Return only English
 *
 * @param args - Arguments containing locales array and request
 * @returns Filtered array of locales
 */
export const filterAvailableLocales = ({ locales, req }: FilterAvailableLocalesArgs): Locale[] => {
  const englishLocale = locales.find((l) => l.code === 'en')!

  // Unauthenticated - return only English (for login page)
  if (!req.user) return [englishLocale]

  const authUser = req.user as TypedAuthUser

  // API clients - not filtered (return all locales)
  // filterAvailableLocales only applies to admin UI, which API clients don't use
  if (authUser.collection === 'clients') return locales

  // The rest of the logic is manager-specific

  // Inactive managers - return only English
  if (authUser.type === 'inactive') return [englishLocale]

  // Admin managers - return all locales
  if (authUser.type === 'admin') return locales

  // Regular managers — exactly the locales they hold a role in, best first.
  //
  // English is NOT force-added: it claimed access the manager did not have, and
  // pinned their landing locale, `localeCodes[0]`. Dropping it activates
  // `@payloadcms/next`'s own redirect there for a manager it grants nothing.
  const ranked = rankLocalesByRoleCount(normalizeLocalizedRoles(authUser.roles))

  const offered = ranked
    .map((code) => locales.find((l) => l.code === code))
    .filter((l): l is Locale => Boolean(l))

  // ⚠ A derived Atlas role is deliberately NOT widened to every locale here,
  // though it is held in every one: neither Atlas role grants a localized field,
  // and a `page-editor` page assignment carries no language either (#1068). So a
  // manager whose only role is derived lands on English, below.

  // ⚠ Never return an empty array. `views/Root` sends a manager whose `req.locale`
  // is not in this list to `localeCodes[0]`; `undefined` there makes `qs.stringify`
  // drop the key and the route redirect to itself — an infinite loop. English also
  // keeps the "No Projects Available" banner reachable, the right answer with no roles.
  if (offered.length === 0) return [englishLocale]

  // Ordered by the ranking, not by the config's locale order: the first entry is
  // both the first dropdown item and the locale Payload lands them on.
  return offered
}
