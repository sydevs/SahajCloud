/**
 * Localized manager roles — producing the per-locale record, and collapsing it
 *
 * `Managers.roles` is `localized`, so an ordinary read resolves ONE locale and a
 * manager's `roles` arrives flat and default-locale, never the per-locale `Record`
 * this plugin is written against — #665: English roles granted everywhere, a
 * manager holding none in English locked out (`docs/rules/access.md`).
 *
 * `hydrateLocalizedRoles` is the `locale: 'all'` read that produces the record,
 * run by the auth strategy and by all three auth responses — which re-read the
 * document themselves, so a strategy-only fix dies at the admin's first `/me`.
 */

import type { Payload, PayloadRequest } from 'payload'

import type { LocaleCode } from '@/lib/locales'
import { LOCALE_CODES } from '@/lib/locales'
import type { Manager, RoleSlug } from '@/payload-types'

/**
 * A manager's roles, keyed by the locale they were assigned in.
 *
 * Locales the manager holds no role in are absent rather than present-and-empty,
 * so `Object.keys` is directly the set of locales that grant them anything.
 *
 * The element type is taken from `payload-types.ts` rather than restated: only
 * the per-locale KEYING is ours, because Payload generates `Manager['roles']`
 * as the flat array a single-locale read returns and has no way to express what
 * a `locale: 'all'` read produces. Deriving it means a role added to the schema
 * arrives here with no edit.
 */
export type LocalizedRoles = Partial<Record<LocaleCode, NonNullable<Manager['roles']>>>

const LOCALE_ORDER: readonly string[] = LOCALE_CODES

/**
 * The one translation from a request's `locale` to the scope a permission check
 * evaluates. Written out per call site it drifts: of four copies, the fourth
 * answered `?locale=all` with `'union'` where the rest denied it. `'all'` names no
 * locale to evaluate roles in, so granting it is the #665 over-grant.
 *
 * ⚠ **Only a CONFIGURED locale gets a scope**, and the narrow `LocaleCode` return
 * keeps callers from writing an unreachable `'union'` branch: `req.locale` is
 * request-supplied and `RoleScope` has one non-locale member, so a cast would hand
 * `?locale=union` a manager's roles from every locale at once.
 */
export function roleScopeFromLocale(locale: string | undefined): LocaleCode | undefined {
  if (!locale || !LOCALE_ORDER.includes(locale)) return undefined
  return locale as LocaleCode
}

/**
 * Coerce whatever a `locale: 'all'` read returned into a clean per-locale record.
 *
 * Payload omits some locales, and returns `null` for others, depending on how the
 * document was written. Both mean "no roles here", so both are dropped — that is
 * what lets callers treat a present key as a real grant.
 */
export function normalizeLocalizedRoles(value: unknown): LocalizedRoles {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}

  const result: LocalizedRoles = {}
  for (const [locale, roles] of Object.entries(value as Record<string, unknown>)) {
    if (!LOCALE_ORDER.includes(locale)) continue
    if (!Array.isArray(roles) || roles.length === 0) continue
    result[locale as LocaleCode] = roles as NonNullable<Manager['roles']>
  }
  return result
}

/**
 * Re-read a manager's roles at every locale.
 *
 * `overrideAccess` stays at its default: this runs while the user is still being
 * authenticated, so there is no authenticated user to check against yet.
 *
 * Throws whatever the database throws, and a caller must not let that fall through
 * to Payload's own JWT strategy — see `localizedRolesAuth`.
 */
export async function hydrateLocalizedRoles(
  payload: Payload,
  managerId: number | string,
  req?: PayloadRequest,
): Promise<LocalizedRoles> {
  // ⚠ Pass `req` when the caller has one, through `localeIsolatedReq`: with none,
  // this takes a second pool connection while an auth-response hook's transaction
  // still holds the first, and with the caller's own, `createLocalReq` repoints
  // their `locale` to `'all'` for the rest of the operation (#609, `src/collections/AGENTS.md`).
  const doc = await payload.findByID({
    collection: 'managers',
    depth: 0,
    id: managerId,
    locale: 'all',
    select: { roles: true },
    ...(req ? { req } : {}),
  })

  return normalizeLocalizedRoles((doc as { roles?: unknown } | null)?.roles)
}

/**
 * Every role the manager holds in any locale, de-duplicated.
 *
 * This is what a check with no locale means. It exists for exactly one caller —
 * admin-UI nav visibility (`createHidden`), which Payload invokes with no locale
 * at all. Collapsing to "no roles" there would hide every collection and global
 * from every non-admin manager.
 *
 * It is emphatically NOT the answer for a permission check on a request that has
 * a locale: that is the over-grant this ticket exists to remove.
 */
export function rolesForAllLocales(
  roles: Partial<Record<LocaleCode, readonly RoleSlug[]>>,
): RoleSlug[] {
  return [...new Set(Object.values(roles).flat())]
}

/**
 * The locales this manager holds at least one role in, most roles first.
 *
 * Ties break on `LOCALES` order, which is already the admin locale dropdown's
 * display order — so the ranking needs no configuration of its own, and the
 * result is deterministic.
 *
 * The first entry is where Payload lands a manager whose current locale grants
 * them nothing (`@payloadcms/next` redirects to `localeCodes[0]` when the active
 * locale is not in the filtered set), so this ordering is the landing locale too.
 */
export function rankLocalesByRoleCount(roles: LocalizedRoles): LocaleCode[] {
  return (Object.keys(roles) as LocaleCode[]).sort((a, b) => {
    const byCount = (roles[b]?.length ?? 0) - (roles[a]?.length ?? 0)
    if (byCount !== 0) return byCount
    return LOCALE_ORDER.indexOf(a) - LOCALE_ORDER.indexOf(b)
  })
}
