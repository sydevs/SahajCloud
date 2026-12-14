/**
 * Access Control for PayloadCMS
 *
 * This module provides:
 * - accessPlugin: Main plugin for unified RBAC and project visibility
 * - hasPermission: Static permission checking function
 * - bypassPermissions: Shared bypass function for accessPlugin and tests
 * - filterAvailableLocales: Locale filtering for admin UI
 * - Helper functions for projects, roles, and permissions (consolidated from projects.ts and data.ts)
 * - Utility types and functions
 *
 * Simplified Architecture:
 * - Static functions (no factory pattern)
 * - No exported constants (all access via functions)
 * - Bypass logic via shared bypassPermissions function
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
  // Unified visibility helper
} from './config'

// --- TYPES (public API) ---

export type { PermissionCheckArgs } from './types'
