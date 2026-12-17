/**
 * Permission Checking Functions
 *
 * This module provides static functions for checking user permissions.
 * Extracted from accessPlugin.ts for better separation of concerns.
 *
 * Functions:
 * - hasPermission: Check if user has a specific permission
 * - hasAnyPermission: Check if user has any of multiple permissions (OR logic)
 * - holdsCollectionPermission: hasPermission over a request, locale scope applied
 */

import type {
  BypassPermissionFunction,
  PermissionCheckArgs,
  PermissionLevel,
  RoleScope,
  TypedAuthUser,
} from './types'
import type { Operation, PayloadRequest } from 'payload'

import type { LocaleCode } from '@/lib/locales'
import type { RoleSlug } from '@/payload-types'

import { bypassPermissions } from './bypassPermissions'
import { getPermissionsForRole, getRoleProject, isImplicitlyReadable, virtualRoles } from './config'
import { rolesForAllLocales, roleScopeFromLocale } from './localizedRoles'

/**
 * Check if a user has permission for an operation
 *
 * Flow: a null user denies; the bypass answers allow/deny/continue (admin allow,
 * inactive deny, self-access last); roles are extracted for the scope — flat for
 * clients, per-locale for managers, plus the derived ones; then one loop per role
 * asks implicit read (the collections its project names), the role's explicit
 * grants, and `translate`, which reaches localized fields only. Anything else
 * denies.
 *
 * @param args - Permission check arguments
 * @param bypassFn - Optional bypass function
 * @returns true if permission granted, false otherwise
 */
export function hasPermission(
  args: PermissionCheckArgs,
  bypassFn?: BypassPermissionFunction,
): boolean {
  const { user, collection, operation, locale, docId, field } = args

  // 1. Null user check
  if (!user) return false

  // 2. Bypass checks (if provided)
  if (bypassFn) {
    const bypassResult = bypassFn(user as TypedAuthUser, {
      collection,
      operation,
      docId,
    })
    if (bypassResult === 'allow') return true
    if (bypassResult === 'deny') return false
    // 'continue' - proceed with normal checks
  }

  // 3. Extract roles ONCE (handles flat array for clients, localized object for managers)
  const roles = extractRoles(user as TypedAuthUser, locale)
  // A manager whose roles could not be resolved for this scope has no grants here.
  // That is the tightening in #665: it used to fall back to the default locale.
  if (!roles.length) return false

  // 4. UNIFIED PERMISSION CHECK (single loop for efficiency)
  // Checks both implicit read and explicit permissions in one pass per role
  for (const role of roles) {
    // 4a. IMPLICIT READ ACCESS — managers and API clients alike read what
    // their role's project names, and nothing else: a collection in no project
    // fails closed (`isImplicitlyReadable`). A client reading its own row was
    // already answered by step 2's self-access.
    if (operation === 'read' && isImplicitlyReadable(collection, getRoleProject(role))) return true

    // 4b. EXPLICIT PERMISSIONS (via role configuration)
    const rolePermissions = getPermissionsForRole(role)
    const permissions = rolePermissions?.[collection]

    if (permissions) {
      // Direct operation match (includes 'update' permission granting full update access)
      if (permissions.includes(operation)) return true

      // Translate permission grants update access ONLY for localized fields
      // - Collection-level checks (field undefined) → allowed (no specific field restriction)
      // - Localized fields (field.localized === true) → allowed
      // - Non-localized fields (field.localized is false or undefined) → blocked
      if (operation === 'update' && permissions.includes('translate')) {
        if (!field) return true // Collection-level check
        if (field.localized === true) return true // Explicitly localized field
        // Non-localized field (localized is false or undefined) → fall through to deny
      }
    }
  }

  return false
}

/**
 * Every role this user holds for the scope — the stored ones, plus the roles their
 * page, region and event listings derive (`virtualRoles`).
 *
 * ⚠ `Clients.roles` is deliberately NOT localized, so a client's roles are a flat
 * array and `scope` never applies; everything here concerns managers.
 *
 * @param user - The authenticated user
 * @param scope - Which locale's roles to evaluate, or `'union'`, or nothing
 * @returns Array of role slugs
 */
function extractRoles(user: TypedAuthUser, scope?: RoleScope): RoleSlug[] {
  const stored = storedRoles(user.roles, scope)
  // ⚠ `undefined` denies rather than falling back to a locale: a locale-less check
  // used to resolve the DEFAULT locale's roles and grant them everywhere (#665).
  // ⚠ Derived roles reach a `managers` caller only, spelled as an allowlist —
  // `virtualRoles` reads a shape, not a collection, and a published key must not.
  if (!scope || user.collection !== 'managers') return stored
  // ⚠ A derived role is held in every CONFIGURED locale and in no other scope: the
  // listing is not localized, so it is granted wherever the scope resolves, while
  // `?locale=all` and any locale outside `LOCALES` resolve nothing — hence appended
  // after that test (#665). `'union'` does resolve, being admin-UI nav visibility.
  return [...stored, ...virtualRoles(user)]
}

/** The roles written on the document, for the scope. */
function storedRoles(
  roles: RoleSlug[] | Record<LocaleCode, RoleSlug[]> | undefined,
  scope?: RoleScope,
): RoleSlug[] {
  if (!roles) return []
  if (Array.isArray(roles)) return roles
  if (!scope) return []
  if (scope === 'union') return rolesForAllLocales(roles)
  return roles[scope] || []
}

/**
 * Check if user has ANY of the specified permissions (OR logic)
 *
 * @param args - Permission check arguments without operation
 * @param bypassFn - Optional bypass function
 * @returns true if user has at least one of the operations
 */
export function hasAnyPermission(
  args: Omit<PermissionCheckArgs, 'operation'> & { operations: PermissionLevel[] },
  bypassFn?: BypassPermissionFunction,
): boolean {
  const { operations, ...rest } = args
  return operations.some((operation) =>
    hasPermission({ ...rest, operation: operation as Operation }, bypassFn),
  )
}

/**
 * Whether this request's user holds one collection operation **by their roles**, in
 * the locale the request names — the boolean behind `requireCollectionPermission`
 * (`@/lib/endpoints`), for a caller with no 403 envelope. Both take the locale scope
 * from one owner, `roleScopeFromLocale`, which also refuses `all` (#701, #665).
 *
 * ⚠ **Role grants only.** When they deny, `createAccessConfig` falls back to
 * document-level manager access, so a manager merely *named* on a row holds
 * `update` with no grant at all (`accessConfigs.ts`) — right for editing that row,
 * wrong for a privileged decision taken through it.
 */
export function holdsCollectionPermission(args: {
  req: PayloadRequest
  collection: PermissionCheckArgs['collection']
  operation: PermissionCheckArgs['operation']
}): boolean {
  const { req, collection, operation } = args

  return hasPermission(
    { user: req.user, collection, operation, locale: roleScopeFromLocale(req.locale) },
    bypassPermissions,
  )
}
