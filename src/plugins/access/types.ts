/**
 * Type definitions for the Access Plugin
 *
 * This module defines core types for the accessPlugin including permission checking,
 * bypass functions, and user types.
 */

import type { CollectionSlug, FieldAccess, GlobalSlug, Operation, TypedUser } from 'payload'

import type { LocaleCode } from '@/lib/locales'
import type { Client, Manager, RoleSlug } from '@/payload-types'

// --- Permission Level Type ---

/**
 * Permission operations supported by the access system
 * - Standard CRUD operations from Payload
 * - 'translate' for localized field updates only
 */
export type PermissionLevel = Operation | 'translate'

/**
 * Union type for any Payload collection or global slug
 * Used throughout access control for unified permission checking
 */
export type ContentSlug = CollectionSlug | GlobalSlug

// --- Bypass Permission Function ---

/**
 * Unified bypass permission function type.
 * Combines result type, context, and function signature into a single cohesive type.
 *
 * @param user - The authenticated user (manager or client)
 * @param context - Permission check context (collection, operation, optional docId)
 * @returns 'allow' to grant access, 'deny' to block, 'continue' to proceed with normal checks
 */
export type BypassPermissionFunction = (
  user: TypedAuthUser,
  context: {
    collection: ContentSlug
    operation: PermissionLevel
    docId?: string | number
  },
) => 'allow' | 'deny' | 'continue'

// --- User Types ---

/**
 * What a derived role is read off — `req.user` on the server, `useAuth().user`
 * in the browser. Every join is declared on `Managers`, and Payload's JWT
 * strategy loads the authenticated manager with `findByID`, which resolves a
 * join by default, so every request carries them.
 */
export type VirtualRoleUser = Partial<
  Pick<Manager, 'managedClients' | 'managedEvents' | 'managedPages' | 'managedRegions'>
>

/**
 * Generic authenticated user type for access checking.
 * Works with any auth collection (managers, clients, or custom).
 */
export type TypedAuthUser = TypedUser &
  Partial<Pick<Manager, 'currentProject'>> &
  Partial<Pick<Client, 'enabled'>> &
  VirtualRoleUser & {
    /** Auth collection this user belongs to */
    collection: 'managers' | 'clients'
    /** ⚠ Each collection has a `type` of its own, so read `collection` before it. */
    type?: Client['type'] | Manager['type']
    /**
     * User's roles — a flat array for clients, a per-locale record for managers.
     *
     * The one member that cannot be a `Pick`: `roles` is `localized`, so Payload
     * generates the single-locale array (#665) and no generated type expresses what
     * `hydrateLocalizedRoles` produces. The derived roles are in neither shape.
     */
    roles?: RoleSlug[] | Record<LocaleCode, RoleSlug[]>
  }

// --- Permission Check Arguments ---

/**
 * Which of a manager's per-locale role sets a permission check evaluates.
 *
 * Roles are localized, so "which locale" is part of it — three distinct answers:
 *
 * - a `LocaleCode` — the roles assigned in that locale. The normal case.
 * - `'union'` — roles in ANY locale, for a check with no locale to offer, today
 *   admin-UI nav visibility alone (`createHidden`).
 * - `undefined` — nothing resolvable, so a manager gets nothing; a client's flat
 *   roles are unaffected.
 *
 * Before #665 an absent locale resolved to the DEFAULT locale's roles everywhere.
 */
export type RoleScope = LocaleCode | 'union'

/** Arguments for permission checking */
export interface PermissionCheckArgs {
  /** The authenticated user */
  user: TypedUser | null
  /** Collection or global slug being accessed */
  collection: ContentSlug
  /** Operation to check */
  operation: Operation
  /** Which locale's manager roles to evaluate — see {@link RoleScope} */
  locale?: RoleScope
  /** Document ID for document-level permissions */
  docId?: string | number
  /** Field metadata for field-level permissions (e.g., { localized: true }) */
  field?: { localized?: boolean }
}

// --- Field Access Config Type ---

/**
 * Field access configuration type for field-level access control
 * Used for non-localized fields in translatable collections
 */
export type FieldAccessConfig = {
  read?: FieldAccess
  create?: FieldAccess
  update?: FieldAccess
}
