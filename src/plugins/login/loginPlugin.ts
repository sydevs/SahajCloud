import type { LoginCollectionConfig } from './types'
import type {
  CollectionBeforeOperationHook,
  CollectionConfig,
  Config,
  Field,
  Plugin,
} from 'payload'

import { selfOrAdminFieldAccess } from '@/plugins/access'

import { follow } from './endpoints/follow'
import { redeem } from './endpoints/redeem'
import { requestMagicLink } from './endpoints/requestMagicLink'
import { managerJoins, MANAGERS_COLLECTION } from './grantSummary'
import { startImpersonation, stopImpersonation } from './impersonation/endpoints'
import {
  endImpersonationOnLogout,
  overlayImpersonation,
  refreshImpersonatorToken,
  refuseOwnRowWrites,
} from './impersonation/hooks'
import { impersonationStrategy } from './impersonation/strategy'
import { refuseSupportAddress } from './impersonation/supportAddress'
import {
  INVITATIONS_CRON,
  INVITATIONS_QUEUE,
  invitationFields,
  queueOnManagerField,
  queueOnRoles,
  sendInvitationsTask,
} from './invitations'

/**
 * When the outstanding sign-in link was minted.
 *
 * Three jobs in one timestamp: `issueMagicLink`'s throttle window, the claim the sign-in
 * redeem route matches exactly (so a link works once), and — cleared — what a fresh
 * request does to the outstanding link.
 */
const magicLinkIssuedAt: Field = {
  name: 'magicLinkIssuedAt',
  type: 'date',
  admin: {
    hidden: true,
  },
  access: {
    // ⚠ The `read` lock is its own: the plugin appends it after `Managers/access.ts`
    // has run (#908).
    read: selfOrAdminFieldAccess,
    // ⚠ **This is what keeps both endpoints its only writers.** Self-access grants an
    // account holder update on their own document, so without it they could burn their own
    // outstanding link, or stamp it in the future and throttle their sends forever. Both
    // endpoints write it through `overrideAccess: true`.
    update: () => false,
  },
}

/**
 * When this account last signed in, stamped by `createSession` (#908). Nothing else
 * records it: `sessions` drops rows on sign-out and expiry, and `updatedAt` moves on write.
 *
 * ⚠ `update: () => false`, or self-access would let a manager read as active forever.
 * ⚠ The `read` lock is its own, as on `magicLinkIssuedAt`.
 */
const lastLoginAt: Field = {
  name: 'lastLoginAt',
  type: 'date',
  label: 'Last signed in',
  admin: {
    readOnly: true,
    position: 'sidebar',
    date: { pickerAppearance: 'dayAndTime' },
  },
  access: {
    read: selfOrAdminFieldAccess,
    update: () => false,
  },
}

export interface LoginPluginOptions {
  /**
   * The auth collections to wire, one entry each. An empty list wires nothing.
   *
   * ⚠ A slug that names no collection is **silently ignored**, because plugins
   * fold before `sanitizeConfig` and throwing here would take the whole config
   * down on a typo. `tests/unit/login-plugin.spec.ts` pins that.
   */
  collections?: LoginCollectionConfig[]
  enabled?: boolean
  /**
   * Whether assignments queue invitations: an import would otherwise mail every manager it
   * wrote onto hundreds of regions and events from production's next run. Off for an
   * in-process seed script (`seeds/` in argv); an `/api/seed` import runs inside the server,
   * so `context.seed` covers it instead. The fields and the task are wired either way.
   */
  invitations?: boolean
}

/**
 * Payload's create sends its own "verify your email" whenever `auth.verify` is configured.
 * An account here is invited when it is assigned something (`invitations.ts`), so the create
 * sends nothing and `auth.verify` stays for the `_verified` column alone. `beforeOperation`:
 * Payload reads `disableVerificationEmail` from the args after these hooks (`collections/operations/create.js`).
 */
const suppressCreateMail: CollectionBeforeOperationHook = ({ args, operation }) =>
  operation === 'create' ? { ...args, disableVerificationEmail: true } : args

/**
 * Drop a `password` sent on an update to a passwordless collection (#840).
 *
 * `beforeOperation` because `collections/operations/utilities/update.js` reads
 * `data.password` after these hooks run.
 */
const dropPassword: CollectionBeforeOperationHook = ({ args, operation }) => {
  // ⚠ **`create` ignores one under `disableLocalStrategy`; `update` does not.** The update
  // utility hashes and stores a `password` whenever `enableFields` is set — the object form
  // `withoutPasswords` uses — putting back the hash the `null_manager_password_hashes`
  // migration removed, and self-access lets any manager send one for their own row.
  if (operation !== 'update' || !args.data || !('password' in args.data)) return args
  const { password: _dropped, ...data } = args.data as Record<string, unknown>
  return { ...args, data }
}

/**
 * Close every password route on a served collection (#840), for an entry that asks
 * (`LoginCollectionConfig.passwordless`). `login`, `forgotPassword`, `resetPassword`,
 * `verifyEmail`, `unlock` and `registerFirstUser` each throw `Forbidden` once this is set,
 * verified against `payload@3.87.1`; `tests/int/manager-passwordless.int.spec.ts` pins it.
 */
function withoutPasswords(auth: CollectionConfig['auth']): CollectionConfig['auth'] {
  // ⚠ **`maxLoginAttempts: 0` is not redundant.** Payload defaults it to 5
  // (`collections/config/defaults.js`), and `getAuthFields` keys the `loginAttempts` and
  // `lockUntil` columns on that number being above zero — unset, the collection keeps a
  // lock nothing can set and nothing can clear, since `unlock` is `Forbidden` too.
  const base = typeof auth === 'object' ? auth : {}
  // ⚠ **The object form, never the bare `true` `Clients` uses**: `getAuthFields.js` gates
  // `email`, the verification columns, the lock columns and `sessions` on `enableFields`,
  // and this collection needs every one. ⚠ `refresh.js` tests `!disableLocalStrategy`, so
  // an object skips its session branch; `logout.js` tests `!== true`, so a logout is final.
  return { ...base, disableLocalStrategy: { enableFields: true }, maxLoginAttempts: 0 }
}

/**
 * Give the collection the support-impersonation strategy.
 *
 * ⚠ **Prepended.** `accessPlugin` appends `localized-roles`, so this runs
 * first whichever plugin is registered first — which it must, since it stands
 * the impersonated manager in for the support account the JWT names.
 */
function withSupportImpersonation(auth: CollectionConfig['auth']): CollectionConfig['auth'] {
  const base = typeof auth === 'object' ? auth : {}
  return { ...base, strategies: [impersonationStrategy, ...(base.strategies ?? [])] }
}

/**
 * Refuse giving any manager the support address, on the collection's own
 * `email` field: moving it onto one's own account is the one way another admin
 * could take the support role.
 */
function withSupportAddressLock(fields: Field[]): Field[] {
  return fields.map((field) =>
    'name' in field && field.name === 'email' && field.type === 'email'
      ? { ...field, validate: refuseSupportAddress }
      : field,
  )
}

/**
 * Where the admin panel's sign-in view lives. A barrel whose default export is
 * the view, as Payload's import map requires.
 */
const SIGN_IN_VIEW = '@/components/admin/SignIn'

/**
 * Replace Payload's admin login view with the sign-in view (#840).
 *
 * ⚠ **It is the only way in there now.** `disableLocalStrategy` makes Payload's own view
 * skip `LoginForm` (`@payloadcms/next/dist/views/Login/index.js`), which leaves a logo and
 * nothing else — drop this and `/admin/login` offers nobody a way to sign in.
 */
function adminWithSignInView(
  admin: Config['admin'],
  byslug: Map<string, LoginCollectionConfig>,
): Config['admin'] {
  const entry = admin?.user ? byslug.get(admin.user) : undefined
  // Only the collection the admin panel authenticates, and only when it is `passwordless`:
  // the view has no password field, so on a collection that still has passwords it would
  // hide the form that uses them.
  if (!entry?.passwordless) return admin

  // ⚠ **Every key of `admin`, `admin.components` and `views` is spread, never replaced.**
  // `src/payload.config.ts` declares `providers`, `beforeNavLinks`, `Nav`, `graphics` and
  // three custom `views` there, and a fresh object would delete them all — the dashboard
  // included — with nothing failing until someone opened the admin panel.
  return {
    ...admin,
    components: {
      ...admin?.components,
      views: {
        ...admin?.components?.views,
        // The key Payload's route resolver looks up before falling back to the built-in
        // view; the route stays public whatever renders there
        // (`views/Root/getRouteData.js`, `isPublicAdminRoute`).
        login: { Component: SIGN_IN_VIEW },
      },
    },
  }
}

/**
 * The red bar and its Exit, on every admin page while support acts as a
 * manager — in the header rather than a view, so no view can forget it.
 */
function adminWithImpersonationBanner(admin: Config['admin']): Config['admin'] {
  return {
    ...admin,
    components: {
      ...admin?.components,
      header: [...(admin?.components?.header ?? []), '@/components/admin/ImpersonationBanner'],
    },
  }
}

/**
 * Passwordless sign-in: one hidden timestamp field plus the endpoints that trade an emailed
 * link for a session (#837). `./mail.ts` addresses the message for every served collection,
 * and `src/collections/Managers/login.ts` is the one entry in use; `impersonation/` rides on
 * that same entry (see `impersonation/AGENTS.md`).
 *
 * ⚠ Register it **before** `accessPlugin`, which must stay last: `accessPlugin` re-maps
 * `collection.fields` only for a translatable collection (`managers` is not one), and the
 * impersonation strategy prepended here must run ahead of its `localized-roles` strategy.
 *
 * Deliberately `onInit`-free: `src/payload.config.ts` owns the single `config.onInit`.
 */
export function loginPlugin(options: LoginPluginOptions = {}): Plugin {
  const { collections = [], enabled, invitations = true } = options
  if (enabled === false || collections.length === 0) return (config) => config

  const byslug = new Map(collections.map((entry) => [entry.slug as string, entry]))

  return (config) => {
    // Two features serve `managers` alone, and neither can serve a second
    // collection: invitations need its per-locale roles and manager joins
    // (`grantSummary.ts`), and support impersonation reads its `type` column
    // (`impersonation/gate.ts`).
    const managersEntry = byslug.get(MANAGERS_COLLECTION)
    const joins = managersEntry
      ? managerJoins(config.collections?.find((c) => c.slug === MANAGERS_COLLECTION)?.fields ?? [])
      : []

    return {
      ...config,
      admin: managersEntry
        ? adminWithImpersonationBanner(adminWithSignInView(config.admin, byslug))
        : adminWithSignInView(config.admin, byslug),
      collections: config.collections?.map((collection) => {
        const entry = byslug.get(collection.slug)
        const namesManagers = joins.filter((join) => join.collection === collection.slug)

        const withQueue =
          invitations && namesManagers.length > 0
            ? {
                ...collection,
                hooks: {
                  ...collection.hooks,
                  afterChange: [
                    ...(collection.hooks?.afterChange ?? []),
                    ...namesManagers.map((join) => queueOnManagerField(join.collection, join.on)),
                  ],
                },
              }
            : collection
        if (!entry) return withQueue

        const servesManagers = entry === managersEntry
        let auth = withQueue.auth
        if (entry.passwordless) auth = withoutPasswords(auth)
        if (servesManagers) auth = withSupportImpersonation(auth)

        return {
          ...withQueue,
          ...(auth === withQueue.auth ? {} : { auth }),
          fields: [
            ...(servesManagers ? withSupportAddressLock(withQueue.fields) : withQueue.fields),
            magicLinkIssuedAt,
            lastLoginAt,
            ...(servesManagers ? invitationFields : []),
            // "Sign in as this manager", shown to the support account alone.
            ...(servesManagers
              ? [
                  {
                    name: 'impersonate',
                    type: 'ui' as const,
                    admin: {
                      position: 'sidebar' as const,
                      components: { Field: '@/components/admin/ImpersonateButton' },
                    },
                  },
                ]
              : []),
          ],
          hooks: {
            ...withQueue.hooks,
            beforeOperation: [
              ...(withQueue.hooks?.beforeOperation ?? []),
              suppressCreateMail,
              ...(entry.passwordless ? [dropPassword] : []),
              ...(servesManagers ? [refuseOwnRowWrites] : []),
            ],
            afterChange: [
              ...(withQueue.hooks?.afterChange ?? []),
              ...(servesManagers && invitations ? [queueOnRoles] : []),
            ],
            ...(servesManagers
              ? {
                  afterLogout: [...(withQueue.hooks?.afterLogout ?? []), endImpersonationOnLogout],
                  afterRead: [...(withQueue.hooks?.afterRead ?? []), overlayImpersonation],
                  // Ahead of anything else: Payload's own refresh would re-sign
                  // a token for the impersonated manager, who holds no session.
                  refresh: [refreshImpersonatorToken, ...(withQueue.hooks?.refresh ?? [])],
                }
              : {}),
          },
          // ⚠ Plugins are folded left to right, **before `sanitizeConfig`**, so
          // `collection.endpoints` may still be `undefined`. Spread onto, never replaced:
          // `Managers` already declares `endpoints: [setProject]`, and replacing it would
          // delete the project switcher.
          endpoints: [
            ...(collection.endpoints || []),
            requestMagicLink(entry),
            redeem(entry),
            follow(entry),
            ...(servesManagers ? [startImpersonation, stopImpersonation] : []),
          ],
        }
      }),
      jobs: managersEntry
        ? {
            ...config.jobs,
            tasks: [...(config.jobs?.tasks ?? []), sendInvitationsTask(managersEntry)],
            // A schedule only enqueues; an `autoRun` entry is what runs the queue.
            autoRun: Array.isArray(config.jobs?.autoRun)
              ? [...config.jobs.autoRun, { cron: INVITATIONS_CRON, queue: INVITATIONS_QUEUE }]
              : config.jobs?.autoRun,
          }
        : config.jobs,
    }
  }
}
