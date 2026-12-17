import type { FieldAccess } from 'payload'

import { isAdminManager } from '@/plugins/access'

/**
 * A mobile app's record: it opens the atlas in a WebView, so it has no page, region links or list.
 * For the admin's untyped `data` alone — a caller holding a `Client` compares `type` itself.
 */
export const isAppClient = (data: { type?: unknown }): boolean => data?.type === 'app'

/** The Atlas-only settings, shown to a client holding the Atlas role. */
export const isAtlasClient = (data: { roles?: unknown }): boolean =>
  Array.isArray(data?.roles) && data.roles.includes('sahaj-atlas-client')

/**
 * The Atlas tab's lock: an admin, or the row's own atlas role (`roles` is admin-locked).
 *
 * ⚠ **A route writing an Atlas-tab field owes the same answer.** `payload.update`
 * applies it either way and silently strips what it refuses, so a door that gated
 * on less would report success having stored nothing. `secretFieldEndpoints` reads
 * it off the sanitized field, where `lockTabs` stamped it.
 */
export const atlasWrites: FieldAccess = ({ req, doc, data }) =>
  isAdminManager(req.user) || isAtlasClient(doc ?? data ?? {})
