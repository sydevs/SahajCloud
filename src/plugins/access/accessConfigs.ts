/**
 * Access Configuration Factory
 *
 * This module provides functions for creating access configurations
 * for PayloadCMS collections, globals, and fields.
 *
 * Functions:
 * - createAccessConfig: Create access config for collections/globals
 * - createFieldAccessConfig: Create access config for field-level access
 */

import type { BypassPermissionFunction, ContentSlug, FieldAccessConfig } from './types'
import type {
  Access,
  AccessArgs,
  CollectionConfig,
  CollectionSlug,
  PayloadRequest,
  Where,
} from 'payload'

import { appendVersionToQueryKey, hasWhereAccessResult } from 'payload'

import { isLivePreviewRequest } from '@/lib/utilities/previewSecret'

import { isManager } from './adminOnly'
import { virtualRoles } from './config'
import {
  getDocManagerFields,
  hasDocManagerAccess,
  resolveManagedDocIds,
  userManagesDocument,
} from './documentManagers'
import { isLocaleScopedCollection, scopeLocaleWrite } from './localeScopedWrites'
import { roleScopeFromLocale } from './localizedRoles'
import { hasPermission } from './permissions'
import {
  isRegionSubtreeCollection,
  resolveOwnedRegionIds,
  scopeRegionSubtreeWrite,
} from './regionSubtreeAccess'
import { servicePagesClause } from './servicePages'

/**
 * True when the entity named by `slug` has drafts enabled — collection **or**
 * global. Read from the runtime config, not from a static list, so a new
 * draft-enabled entity is covered the day it is added.
 */
function entityHasDrafts(req: PayloadRequest, slug: string): boolean {
  const collection = req.payload.collections[slug as CollectionSlug]
  if (collection) return !!collection.config?.versions?.drafts

  // ⚠ **The globals branch is load-bearing.** A global is not in
  // `req.payload.collections`, so without it every global answered `false`, the
  // published-only clause never fired on one, and an ordinary client API key plus
  // `?draft=true` read unpublished copy (`globals-client-reads.int.spec.ts`).
  const global = req.payload.config.globals?.find((candidate) => candidate.slug === slug)
  return !!global?.versions?.drafts
}

/**
 * True when a global serves its client reads through a hook that releases only
 * published values, and must reach it for a locale nobody published: the
 * translations globals fill one from code (`src/lib/translations/read.ts`),
 * where the published-only clause would answer `{}` before any hook ran.
 */
function resolvesPublishState(req: PayloadRequest, slug: string): boolean {
  const global = req.payload.config.globals?.find((candidate) => candidate.slug === slug)
  return (
    (global?.custom as { resolvesPublishState?: unknown } | undefined)?.resolvesPublishState ===
    true
  )
}

/**
 * True when this collection carries a top-level `locale` column, which is the
 * document's own language, so a manager's write is scoped to it. Read off the
 * booted config rather than a list of slugs, so a collection that takes the
 * column is covered the day it does — see localeScopedWrites.ts.
 */
function scopesWritesByLocale(req: PayloadRequest, collection: ContentSlug): boolean {
  const fields = req.payload.collections?.[collection as CollectionSlug]?.config?.flattenedFields
  return !!fields && isLocaleScopedCollection(fields)
}

/**
 * Every column a proposal's responsible region can be named in — the target
 * event's own region, the listing's own, and the one intake routed it by.
 *
 * ⚠ **These are equivalent to `submissionRoutingRegionId`'s `??` chain, not a
 * loose superset.** An owned subtree is closed downwards, so matching any path
 * answers exactly what matching the first non-null one would.
 *
 * `routingRegion` is load-bearing, not a cache of `region`: a proposal for a city
 * the atlas does not hold yet has no `region` at all, and `deliverProposal` mails
 * its state or country manager — who could otherwise not read the row.
 */
export const PROPOSAL_REGION_PATHS = ['event.region', 'region', 'routingRegion'] as const

/**
 * What of `user-submissions` a manager may see: the grant says *whether*, this
 * says *which rows*. The role grant reaching this project-less collection is
 * collection-wide and the table holds four different things, so without the
 * narrowing a reviewer of proposals would also get every registrant's address.
 */
async function managerSubmissionScope(req: PayloadRequest): Promise<Where> {
  const user = req.user!
  // The same predicate the caller gated on, repeated so the narrowing reaches
  // the joins: a `Client` shares none of their keys.
  const roles = isManager(user) ? virtualRoles(user) : []

  // **contact** rows, only where the form names them as its recipient. The
  // recipient lives on the form rather than the submission (one author's
  // decision, not four hundred rows'), so the clause reaches through the
  // relationship.
  const or: Where[] = [
    { and: [{ type: { equals: 'contact' } }, { 'form.recipient': { equals: user.id } }] },
  ]

  // **proposal** rows they are the reviewer of, which is the job. The two derived
  // roles differ over reviewing, so each contributes its own clause and someone
  // who is both reads the union: an event assignee the update proposals on their
  // own events, a region manager the proposals landing in their subtree.
  if (roles.includes('atlas-event-manager')) {
    or.push({ and: [{ type: { equals: 'proposal' } }, { 'event.manager': { equals: user.id } }] })
  }

  if (roles.includes('atlas-region-manager')) {
    const ownedRegionIds = await resolveOwnedRegionIds(req, Number(user.id))
    if (ownedRegionIds.length) {
      or.push({
        and: [
          { type: { equals: 'proposal' } },
          // ⚠ **An indexed relationship column, because this clause queries it.**
          // These facts once lived in JSON (#1068), where `createJSONQuery` inlines
          // one OR'd sibling per value — ~3,000 unindexable predicates for a country
          // manager, a seq scan. Never route this clause back through a JSON path.
          { or: PROPOSAL_REGION_PATHS.map((path) => ({ [path]: { in: ownedRegionIds } })) },
        ],
      })
    }
  }

  // `registration` and `subscribe` rows appear for nobody but an admin: consent
  // and attendance records no manager task reads.
  return { or }
}

/**
 * Create unified access config for collections and globals
 *
 * @param collection - Collection slug
 * @param operations - Operations to create access handlers for
 * @param bypassFn - Optional bypass function
 * @returns Access config object with specified operations
 */
export function createAccessConfig(
  collection: ContentSlug,
  operations: Array<'read' | 'create' | 'update' | 'delete'>,
  bypassFn?: BypassPermissionFunction,
): CollectionConfig['access'] {
  const accessConfig: CollectionConfig['access'] = {}

  for (const operation of operations) {
    accessConfig[operation] = async ({ req, id, data }: AccessArgs): Promise<boolean | Where> => {
      const args = {
        user: req.user,
        collection,
        operation,
        locale: roleScopeFromLocale(req.locale),
        ...(id && { docId: id }),
      }

      const hasAccess = hasPermission(args, bypassFn)

      if (hasAccess) {
        if (
          operation === 'read' &&
          req.user?.collection === 'clients' &&
          !isLivePreviewRequest(req)
        ) {
          // Every narrowing a client's read carries, ANDed. Both are exempt
          // from live preview: the panel frames a draft, and frames it on the
          // website whichever service the page is placed in.
          const clauses: Where[] = []

          // ⚠ On `pages` and `app-cards` this clause is **per locale**:
          // `versions.drafts.localizeStatus` moved `_status` into their `_locales`
          // tables, and Drizzle scopes the same `Where` to the requested locale —
          // without it `?locale=de` returns text the editor unpublished (#718).
          if (entityHasDrafts(req, collection) && !resolvesPublishState(req, collection)) {
            // A page published in English alone therefore returns nothing at
            // `?locale=de`, which is the point rather than a regression.
            clauses.push({ _status: { equals: 'published' } })
          }

          const servicePages = await servicePagesClause(req, collection)
          if (servicePages) clauses.push(servicePages)

          if (clauses.length === 1) return clauses[0]
          if (clauses.length > 1) return { and: clauses }
        }

        // The Atlas roles grant create/update/delete on regions/events, but
        // only within the region subtree a region manager owns, or on the
        // events an assignee is named on — narrow the collection-wide grant to
        // a scoped Where (or boolean). See regionSubtreeAccess.ts.
        if (operation !== 'read' && isManager(req.user) && isRegionSubtreeCollection(collection)) {
          return scopeRegionSubtreeWrite({ req, collection, operation, id, data })
        }

        // Narrow a manager's write to the language their role was read in, on
        // a collection carrying a top-level `locale` — the document's own
        // language. See localeScopedWrites.ts.
        if (operation !== 'read' && scopesWritesByLocale(req, collection) && isManager(req.user)) {
          return scopeLocaleWrite(operation, args.locale, data)
        }

        // A manager's `user-submissions` grant is collection-wide, but the
        // collection holds four different things — so narrow it to the rows
        // their job actually needs. See `managerSubmissionScope`.
        if (collection === 'user-submissions' && isManager(req.user)) {
          return managerSubmissionScope(req)
        }

        return true
      }

      // Role-based access denied. An active non-admin manager may still reach
      // read/update on documents that list them (or an ancestor) via a manager
      // field — see documentManagers.ts. This DB-touching path runs only after
      // the query-free permission check has already failed.
      if ((operation === 'read' || operation === 'update') && isManager(req.user)) {
        const fields = getDocManagerFields(req.payload, collection)
        if (hasDocManagerAccess(fields)) {
          const userId = req.user!.id
          // Single-document update → boolean; read or bulk update → constrain
          // the query to the managed set (or deny outright when it's empty).
          if (operation === 'update' && id !== undefined) {
            return userManagesDocument(req, collection, userId, id, fields)
          }
          const ids = await resolveManagedDocIds(req, collection, userId, fields)
          return ids.length ? { id: { in: ids } } : false
        }
      }

      return false
    }
  }

  return accessConfig
}

/**
 * The access keys this plugin DERIVES from `update` rather than from the role
 * tables — version history (#719) and clearing a login lockout (#748).
 *
 * `admin` does NOT belong here: it gates the admin panel for `config.admin.user`
 * alone, so no client key reaches it. See `docs/rules/access.md`.
 */
type DerivedGrantKey = 'readVersions' | 'unlock'

type DerivedGrant = {
  /**
   * Rewrite a `Where` from `update` — which queries DOCUMENTS — onto the
   * collection this operation actually runs over. Absent means the operation
   * queries the same documents `update` already answers about.
   */
  translateWhere?: (where: Where) => Where
}

// Left unwritten, Payload answers each from a permissive default — `Boolean(user)`
// for `unlock`, the `defaultAccess` fallback in `executeAccess` for an unset
// `readVersions` — which a published client's API key satisfies. One derivation
// serves both, and what differs between them fits in this table.
const DERIVED_GRANTS: Record<DerivedGrantKey, DerivedGrant> = {
  // ⚠ A versions query runs over VERSION ROWS, where a document's fields sit
  // under `version.` and its id is `parent`. Skip the translation and
  // `{ id: { in: [7] } }` matches version rows by their own primary key — a
  // wrong answer that still returns documents.
  readVersions: { translateWhere: appendVersionToQueryKey },
  // `unlock` queries the auth collection itself, which is what `update`
  // already answers about. No translation.
  unlock: {},
}

/**
 * Derive each named grant from the config's own `update`, unless it is already
 * set. Whoever may edit an entity reads its version history and clears its
 * login lockout. Nobody else.
 *
 * Why `update` is the authority, and what each key exposed before:
 * `docs/rules/access.md`.
 *
 * ⚠ Wrap the MERGED access config, after any per-entity override. Deriving
 * inside `createAccessConfig` binds the grant to an `update` the override has
 * already replaced — which is the drift the delegation exists to prevent.
 */
export function withDerivedGrants<
  T extends Partial<Record<DerivedGrantKey, Access>> & { update?: Access },
>(access: T, keys: readonly DerivedGrantKey[]): T {
  const { update } = access
  const derived: Partial<Record<DerivedGrantKey, Access>> = {}

  for (const key of keys) {
    if (access[key]) continue
    const { translateWhere } = DERIVED_GRANTS[key]

    // ⚠ Fail CLOSED when there is no `update` to delegate to: leaving the key
    // unset lets Payload refill it with the permissive default this function
    // exists to remove. Unreachable today — `createAccessConfig` always assigns
    // `update` — but that silence is exactly how #719 and #748 shipped.
    derived[key] = update
      ? // ⚠ Drop the id: `findVersionByID` passes the VERSION ROW's primary key,
        // so an id-sensitive branch of `update` would answer about the wrong
        // document, and `unlock`'s self-access bypass (`user.id === docId`) would
        // hand an account its own unlock. `findVersionByID` re-ANDs the row id.
        async ({ id: _id, ...args }) => {
          const result = await update(args)
          return translateWhere && hasWhereAccessResult(result) ? translateWhere(result) : result
        }
      : () => false
  }

  return { ...access, ...derived }
}

/**
 * Create access config for field-level access control
 * Used for non-localized fields in translatable collections
 *
 * @param collection - Collection slug
 * @param operations - Operations to create access handlers for
 * @param bypassFn - Optional bypass function
 * @param fieldContext - Field context (e.g., { localized: false })
 * @returns Field access config object with specified operations
 */
export function createFieldAccessConfig(
  collection: ContentSlug,
  operations: Array<'read' | 'create' | 'update'>,
  bypassFn?: BypassPermissionFunction,
  fieldContext?: { localized: boolean },
): FieldAccessConfig {
  const accessConfig: FieldAccessConfig = {}

  for (const operation of operations) {
    accessConfig[operation] = ({ req }: { req: PayloadRequest }) => {
      const args = {
        user: req.user,
        collection,
        operation,
        locale: roleScopeFromLocale(req.locale),
        ...(fieldContext && { field: fieldContext }),
      }
      return hasPermission(args, bypassFn)
    }
  }

  return accessConfig
}
