/**
 * Making the per-locale role record survive authentication.
 *
 * `hydrateLocalizedRoles` produces the record; this file is the four places it must
 * run again, so nothing later flattens it back. They live in the plugin rather than
 * in `Managers`, giving one wiring site no collection can forget.
 *
 * Four, because no extension point covers every moment Payload re-reads the manager
 * at, and a dropped one leaves a path where #665 is still live. Use `afterMe`,
 * `afterRefresh` and `afterLogin`, never `me` or `refresh` — those short-circuit
 * before token handling.
 */

import type { LocalizedRoles } from './localizedRoles'
import type {
  AuthStrategyFunctionArgs,
  AuthStrategyResult,
  CollectionConfig,
  CollectionSlug,
  Payload,
  PayloadRequest,
} from 'payload'

import { flattenTopLevelFields, JWTAuthentication } from 'payload'

import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'

import { hydrateLocalizedRoles } from './localizedRoles'

type AuthUser = NonNullable<AuthStrategyResult['user']>
type AuthUserShape = { collection?: string; id?: number | string; roles?: unknown }

const LOCALIZED_ROLES_STRATEGY = 'localized-roles'

/**
 * Attach the per-locale record to an authenticated user.
 *
 * The cast is unavoidable: Payload generates `Manager['roles']` as the flat array
 * a single-locale read returns, and no generated type can express what a
 * `locale: 'all'` read produces — `tests/utils/testData.ts` carries the same cast.
 */
function withRoles<T extends AuthUser>(user: T, roles: LocalizedRoles): T {
  return { ...user, roles } as unknown as T
}

// --- 1. THE AUTH STRATEGY: fixes `req.user` on every authenticated request ---

/**
 * `payload`, as `JWTAuthentication` needs to see it: `disableLocalStrategy` on
 * `collections[slug]` reads `false`. Scoped to one call rather than the config,
 * because `login` and `forgotPassword` refuse a password on that same flag;
 * methods bind to the real instance, so only the verifier sees the override.
 */
function withLocalStrategyView(payload: Payload, slug: string): Payload {
  const entity = payload.collections[slug as CollectionSlug]
  if (!entity) return payload

  const collections = {
    ...payload.collections,
    [slug]: {
      ...entity,
      config: { ...entity.config, auth: { ...entity.config.auth, disableLocalStrategy: false } },
    },
  }

  return new Proxy(payload, {
    get(target, key) {
      if (key === 'collections') return collections
      const value = Reflect.get(target, key, target) as unknown
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

/**
 * The JWT's own user for one collection, before any role is resolved. Exported so
 * the support impersonation strategy shares this path instead of copying it.
 *
 * It wraps Payload's strategy rather than reimplementing it: the collection inherits
 * `useSessions: true`, so a copy owes the session check, the `_verified` gate and
 * the autoLogin fallbacks, each failing closed until someone cannot log in.
 *
 * ⚠ **The app's only JWT path** — Payload registers `local-jwt` only where
 * `disableLocalStrategy` is falsy (`payload/dist/index.js:434,441`), and `managers`
 * and `clients` both set it (#840; `tests/int/manager-passwordless.int.spec.ts`).
 */
export async function authenticateJWT(
  args: AuthStrategyFunctionArgs,
  slug: string,
): Promise<AuthStrategyResult> {
  const result = await JWTAuthentication({
    ...args,
    // ⚠ Payload's verifier refuses this collection unless told otherwise: since
    // 3.90 `JWTAuthentication` throws, and so yields no user, wherever
    // `disableLocalStrategy` is truthy (`auth/strategies/jwt.js`). That guard is
    // about its own password sessions, which `createSession` mints without.
    payload: withLocalStrategyView(args.payload, slug),
  })

  // `authStrategies` is one flat global array, so this sees other collections' JWTs
  // too, and hydrating one against the wrong collection would silently restore #665.
  // `clients` authenticates by API key, so nothing authenticates them here.
  if (!result.user || result.user.collection !== slug) return { user: null }
  return result
}

/**
 * `user` with the per-locale record in place of its flat `roles`. Shared by the
 * strategy and the support impersonation one, which stands a different manager in
 * for the authenticated one.
 *
 * ⚠ **A failed hydration returns an empty record rather than throwing.**
 * `executeAuthStrategies` SWALLOWS a thrown error and moves to the next strategy,
 * leaving the request unauthenticated with no diagnosis. An empty record shows the
 * "No Projects Available" banner — visible, where default-locale roles in every
 * locale is #665 again.
 */
export async function hydrateAuthUser<T extends AuthUser>(payload: Payload, user: T): Promise<T> {
  try {
    // No `req` here: this runs inside `executeAuthStrategies`, before any
    // operation. There is no transaction to join, and no caller locale to protect.
    const roles = await hydrateLocalizedRoles(payload, user.id)
    return withRoles(user, roles)
  } catch (err) {
    payload.logger.error(
      { err, userId: user.id },
      `[${LOCALIZED_ROLES_STRATEGY}] could not resolve localized roles; ` +
        'denying all role-based access for this request',
    )
    return withRoles(user, {})
  }
}

function createLocalizedRolesStrategy(slug: string) {
  return {
    name: LOCALIZED_ROLES_STRATEGY,
    authenticate: async (args: AuthStrategyFunctionArgs): Promise<AuthStrategyResult> => {
      const result = await authenticateJWT(args, slug)
      return result.user
        ? { ...result, user: await hydrateAuthUser(args.payload, result.user) }
        : result
    },
  }
}

// --- 2. THE AUTH RESPONSES: fix the user each one re-reads and returns ---

/**
 * Replace `roles` on an auth-response user with the per-locale record.
 *
 * It never throws: a 500 from an auth response locks the user out of the admin
 * entirely, which is worse than the flat roles it would have fixed.
 */
async function withLocalizedRoles<T extends AuthUserShape>(
  user: null | T | undefined,
  req: PayloadRequest,
): Promise<null | T | undefined> {
  if (!user?.id) return user

  try {
    // ⚠ `localeIsolatedReq(req)`, never `req` alone and never nothing. All three
    // hooks run inside an open transaction, so the read must join it instead of
    // taking a second pool connection; the caller's own `req` would join it but
    // repoint their `locale` to `'all'` for the rest of the operation (#609).
    const roles = await hydrateLocalizedRoles(req.payload, user.id, localeIsolatedReq(req))
    return { ...user, roles }
  } catch (err) {
    req.payload.logger.error(
      { err, userId: user.id },
      '[localized-roles] could not resolve localized roles for an auth response',
    )
    return user
  }
}

/**
 * `/me`: the admin client calls this on mount, so it decides what the
 * dashboard settles on. This is the load-bearing hook of the three.
 */
const afterMeLocalizedRoles: NonNullable<
  NonNullable<CollectionConfig['hooks']>['afterMe']
>[number] = async ({ req, response }) => {
  const result = response as { user?: AuthUserShape | null } | null
  if (!result?.user) return response

  return { ...result, user: await withLocalizedRoles(result.user, req) }
}

/**
 * `/refresh-token`: fires on the refresh timer. Without this, a user who
 * left a tab open would revert to the flat shape mid-session.
 */
const afterRefreshLocalizedRoles: NonNullable<
  NonNullable<CollectionConfig['hooks']>['afterRefresh']
>[number] = async ({ req, ...rest }) => {
  const result = rest as unknown as { user?: AuthUserShape | null }
  if (!result?.user) return undefined

  return { ...result, user: await withLocalizedRoles(result.user, req) }
}

/**
 * The login response: the very first user the admin holds.
 *
 * ⚠ `afterLogin` runs BEFORE `login.js`'s field-level `afterRead` pass, which may
 * flatten the record straight back, so `/me` on mount is what the outcome relies
 * on. The hook stays for the one frame of wrong state it removes.
 */
const afterLoginLocalizedRoles: NonNullable<
  NonNullable<CollectionConfig['hooks']>['afterLogin']
>[number] = async ({ req, user }) => {
  return await withLocalizedRoles(user as AuthUserShape, req)
}

// --- 3. the one wiring site ---

/**
 * Does this collection actually have the problem?
 *
 * The bug needs an AUTH collection whose `roles` is LOCALIZED. Detecting that pair
 * beats naming `managers`: a second auth collection that later localizes its roles
 * would break unannounced, and `Clients`' flat `roles` is skipped for a stated reason.
 */
function hasLocalizedRoles(collection: CollectionConfig): boolean {
  if (!collection.auth) return false
  // ⚠ `flattenTopLevelFields`, not `collection.fields.some`. `Managers.roles` sits
  // inside a presentational `tabs` whose data path is still `manager.roles`, so a
  // top-level scan found nothing and the mechanism went inert unannounced. It
  // flattens tabs, rows and collapsibles, never `group` or `array` — another path.
  return flattenTopLevelFields(collection.fields ?? []).some(
    (field) =>
      'name' in field && field.name === 'roles' && 'localized' in field && field.localized === true,
  )
}

/**
 * Give a collection the strategy and the three hooks, if it needs them.
 *
 * This appends to existing strategies and hooks, rather than replacing
 * them, so a collection keeps whatever it already configured.
 */
export function withLocalizedRoleAuth(collection: CollectionConfig): CollectionConfig {
  if (!hasLocalizedRoles(collection)) return collection

  const auth = typeof collection.auth === 'object' ? collection.auth : {}

  return {
    ...collection,
    auth: {
      ...auth,
      strategies: [...(auth.strategies ?? []), createLocalizedRolesStrategy(collection.slug)],
    },
    hooks: {
      ...collection.hooks,
      afterLogin: [...(collection.hooks?.afterLogin ?? []), afterLoginLocalizedRoles],
      afterMe: [...(collection.hooks?.afterMe ?? []), afterMeLocalizedRoles],
      afterRefresh: [...(collection.hooks?.afterRefresh ?? []), afterRefreshLocalizedRoles],
    },
  }
}
