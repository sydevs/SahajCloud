/**
 * Access Plugin for PayloadCMS
 *
 * Main plugin orchestration that applies role-based access control
 * and project visibility to all collections and globals.
 *
 * This module imports from focused sub-modules:
 * - permissions.ts: hasPermission, hasAnyPermission
 * - accessConfigs.ts: createAccessConfig
 * - fieldAccess.ts: applyFieldAccessForTranslatableCollections
 * - visibility.ts: createHidden
 */

import type { BypassPermissionFunction, ContentSlug } from './types'
import type { CollectionSlug, Config } from 'payload'

import { createAccessConfig, withDerivedGrants } from './accessConfigs'
import { getProjectSlugs, getRoleSlugs, isTranslatableCollection } from './config'
import { applyFieldAccessForTranslatableCollections } from './fieldAccess'
import { restrictCreateToRequestLocale } from './localeScopedWrites'
import { withLocalizedRoleAuth } from './localizedRolesAuth'
import { isRegionSubtreeCollection, managedListFilter } from './regionSubtreeAccess'
import { stripLockedFieldsOnSelfRead } from './stripLockedFieldsOnSelfRead'
import { createHidden } from './visibility'

// Re-export permission functions for public API
export { hasPermission, hasAnyPermission } from './permissions'

// --- Plugin options ---

export interface AccessPluginOptions {
  /** Whether to enable the plugin */
  enabled?: boolean
  /** Bypass function for custom access logic (inactive users, admins, etc.) */
  bypassPermissions?: BypassPermissionFunction
}

// --- Main plugin export ---

/**
 * Access Plugin for PayloadCMS
 *
 * Applies role-based access control and project visibility to all collections and globals.
 *
 * @param options - Plugin configuration
 * @returns PayloadCMS plugin
 *
 * @example
 * ```typescript
 * plugins: [
 *   accessPlugin({
 *     enabled: true,
 *     bypassPermissions: (user, context) => {
 *       if (user.collection === 'managers') {
 *         if (user.type === 'inactive') return 'deny'
 *         if (user.type === 'admin') return 'allow'
 *       }
 *       return 'continue'
 *     },
 *   }),
 * ]
 * ```
 */
export function accessPlugin(options: AccessPluginOptions = {}): (config: Config) => Config {
  const { enabled = true, bypassPermissions } = options

  // If disabled, return no-op
  if (!enabled) {
    return (config: Config) => config
  }

  return (config: Config): Config => {
    return {
      ...config,

      // Apply to collections
      collections: config.collections?.map((original) => {
        const slug = original.slug as CollectionSlug
        // An auth collection whose `roles` field is localized needs its roles
        // re-read at every locale during authentication, or the per-locale model
        // below is evaluating a flat, default-locale array (#665).
        const collection = withLocalizedRoleAuth(original)
        return {
          ...collection,
          hooks: {
            ...collection.hooks,
            // A caller reading its own auth collection may be on a path that
            // skips field access entirely, so the `read` locks are re-applied
            // after the read — see stripLockedFieldsOnSelfRead.ts (#822).
            ...(collection.auth && {
              afterRead: [...(collection.hooks?.afterRead ?? []), stripLockedFieldsOnSelfRead],
            }),
            // `access.create` runs before the field pass, so a create that
            // states no language is only answerable here — appended last, so
            // it reads whatever the collection's own hooks settled on. It
            // attaches everywhere and answers for its own collections, off the
            // `flattenedFields` a write decision reads: a verdict taken here
            // instead would have to walk the raw `fields`, reproducing
            // Payload's flattening rule a second time. See
            // localeScopedWrites.ts (#980).
            beforeValidate: [
              ...(collection.hooks?.beforeValidate ?? []),
              restrictCreateToRequestLocale,
            ],
          },
          // Apply role-based access control (preserve existing overrides).
          // `readVersions` and `unlock` are derived from the MERGED `update` by
          // one table-driven pass, so an override carries into version history
          // and into the login-lockout reset too — see accessConfigs.ts
          // (#719, #748).
          access: withDerivedGrants(
            {
              ...createAccessConfig(
                slug,
                ['read', 'create', 'update', 'delete'],
                bypassPermissions,
              ),
              ...collection.access,
            },
            ['readVersions', 'unlock'],
          ),
          // ⚠ A duplicate runs create access with EMPTY data, so it cannot see
          // the copied `region` or `parent` — and reads are project-wide, so a
          // region manager could copy any class or region into an area they do
          // not own. Set here because being region-scoped is what forces it: a
          // slug added to `REGION_SUBTREE_COLLECTIONS` needs no second edit.
          // ⚠ **A conditional spread, because this key may only ever be written
          // `true`.** `sanitizeConfig` runs after every plugin and gives an auth
          // collection `disableDuplicate ?? true`, so writing `false` here would
          // register `POST /api/managers/:id/duplicate` and the `clients` one.
          ...(isRegionSubtreeCollection(slug) && { disableDuplicate: true }),
          admin: {
            ...collection.admin,
            ...(isRegionSubtreeCollection(slug) && { baseFilter: managedListFilter(slug) }),
            // Respect existing hidden config, otherwise apply project-based visibility
            hidden:
              collection.admin?.hidden === true
                ? true
                : typeof collection.admin?.hidden === 'function'
                  ? (args) => {
                      // If original hidden returns true, respect it
                      if (
                        typeof collection.admin?.hidden === 'function' &&
                        collection.admin!.hidden!(args)
                      )
                        return true

                      // Otherwise, apply project-based visibility
                      return createHidden(slug, bypassPermissions)(args)
                    }
                  : createHidden(slug, bypassPermissions),
          },
          // Only apply field-level access if collection has translate permissions
          fields: isTranslatableCollection(slug)
            ? applyFieldAccessForTranslatableCollections(
                collection.fields || [],
                slug,
                bypassPermissions,
              )
            : collection.fields || [],
        }
      }),

      // Apply to globals
      globals: config.globals?.map((global) => {
        const slug = global.slug as ContentSlug
        return {
          ...global,
          // Apply role-based access control (preserve existing overrides).
          // Globals go through the same derivation: the three translations
          // globals carry drafts, and their version history is edit authority
          // like every collection's (#719, see accessConfigs.ts).
          access: withDerivedGrants(
            {
              ...createAccessConfig(slug, ['read', 'update'], bypassPermissions),
              ...global.access,
            },
            // A global has no `unlock` — its access keys are read, update and
            // readVersions, and only the last is derived.
            ['readVersions'],
          ),
          admin: {
            ...global.admin,
            // Apply project-based visibility
            hidden: createHidden(slug, bypassPermissions),
          },
        }
      }),

      // Add TypeScript schema extension for ProjectSlug and RoleSlug types
      typescript: {
        ...config.typescript,
        schema: [
          ...(config.typescript?.schema || []),
          ({ jsonSchema }) => {
            if (!jsonSchema.definitions) {
              jsonSchema.definitions = {}
            }
            jsonSchema.definitions.ProjectSlug = {
              type: 'string',
              enum: getProjectSlugs(),
            }
            jsonSchema.definitions.RoleSlug = {
              type: 'string',
              enum: getRoleSlugs(),
            }
            return jsonSchema
          },
        ],
      },
    }
  }
}
