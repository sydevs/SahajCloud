/**
 * Access Control for PayloadCMS
 *
 * The plugin's public surface: functions only, no exported constants — every
 * access question is asked by calling one, so no consumer holds a permission
 * table that can go stale against the plugin's own answer.
 */

// --- PLUGIN (main export) ---

export { accessPlugin, hasPermission, hasAnyPermission } from './accessPlugin'
export { holdsCollectionPermission } from './permissions'

// --- BYPASS FUNCTION (shared between accessPlugin and tests) ---

export { bypassPermissions } from './bypassPermissions'

// --- Utilities ---

export { filterAvailableLocales } from './filterAvailableLocales'
export { hydrateLocalizedRoles, rankLocalesByRoleCount } from './localizedRoles'

export { authenticateJWT, hydrateAuthUser } from './localizedRolesAuth'
export {
  adminOnlyCondition,
  adminOnlyFieldAccess,
  isAdminManager,
  isManager,
  isOwnRow,
  managersOnlyFieldAccess,
  selfOrAdminFieldAccess,
} from './adminOnly'
export { readLockOf } from './stripLockedFieldsOnSelfRead'
export { restrictUploadToAdmin } from './restrictUploadToAdmin'
export { restrictPayloadSystemEntities } from './systemEntities'
export {
  eventContactsFieldAccess,
  eventManagerFieldAccess,
  managesThroughAncestor,
  mayAssignManagers,
  mayReadManagerContacts,
  ownedRegionFilterOptions,
  regionManagersFieldAccess,
  resolveOwnedRegionIds,
} from './regionSubtreeAccess'

// --- HELPER FUNCTIONS (public API - consolidated from projects.ts and data.ts) ---

export {
  // Type generation helpers
  getProjectSlugs,
  getRoleSlugs,
  // UI/Branding functions (from config/projects.ts)
  getProjectEmailIcon,
  getProjectIcon,
  getProjectLabel,
  getProjectOptions,
  isValidProject,
  // Access control functions (from config/roles.ts)
  getJoinProject,
  getRoleProject,
  getProjectCollections,
  getAllProjectCollections,
  getRoleOptions,
  getRoleLabel,
  virtualRoles,
} from './config'

// --- TYPES (public API) ---

export type { PermissionCheckArgs } from './types'
