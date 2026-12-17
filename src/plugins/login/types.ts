import type { CollectionSlug } from 'payload'

import type { ProjectSlug } from '@/payload-types'

/**
 * A document the login endpoints work on, narrowed to what they read.
 *
 * ⚠ **Deliberately structural, not `Pick<Manager, …>`.** The endpoints are
 * keyed on a configured slug now, so a shape tied to one collection's generated
 * type would make every second collection a cast. `isEligible` and `project`
 * read their own fields off the index signature, which is why
 * {@link LoginCollectionConfig} carries `select` beside them.
 *
 * Distinct from `session.ts`'s `SessionDocument`: this is what the endpoints select,
 * that is what `createSession` needs off its own `findByID`. Neither is a subset.
 */
export interface LoginDocument {
  [field: string]: unknown
  email?: null | string
  id: number | string
  magicLinkIssuedAt?: null | string
  name?: null | string
}

/** What the two mail generators are handed. */
export interface LoginMailArgs {
  doc: LoginDocument
  /** Branding, resolved by {@link LoginCollectionConfig.project}. */
  project: ProjectSlug | undefined
  /** The absolute URL that spends the link. */
  signInUrl: string
  /** The link's lifetime, already rendered — "15 minutes". Derived from the TTL. */
  validFor: string
}

/**
 * One auth collection the login plugin serves.
 *
 * The plugin renders and sends the mail itself (`mail.ts`), so a collection
 * supplies only what is genuinely its own — which of its documents may sign
 * in, which project brands the message, and the page its links open.
 */
export interface LoginCollectionConfig {
  /** The auth collection. It must be able to hold a session — see `createSession`. */
  slug: CollectionSlug
  /**
   * Take passwords away from this collection: `auth.disableLocalStrategy` in the object
   * form, and `maxLoginAttempts: 0` (#840).
   *
   * ⚠ **Per collection, because it is a schema change.** Plugin-wide, the next slug
   * added to `collections` would silently gain `email`, `_verified` and `sessions`.
   */
  passwordless?: boolean
  /**
   * This environment signs its accounts in on request, with no mail and no token —
   * **any** account of this collection, not one named address.
   *
   * ⚠ **An anonymous enumeration surface**, so it is set per collection and only by
   * `src/plugins/previewAdmin`: a Railway preview behind Cloudflare Access, never production.
   */
  previewAutoSignIn?: boolean
  /**
   * Refuse a link for a document this rejects — a deactivated account, say.
   * Runs on both endpoints, so a document that stops qualifying cannot spend a
   * link already delivered. Defaults to accepting every document.
   *
   * ⚠ It reads the document, never `req.user`: both endpoints are anonymous.
   */
  isEligible?: (doc: LoginDocument) => boolean
  /**
   * The tab of the account page that holds the collection's notification
   * preferences, by label. A responsibility email's footer links there
   * ("Choose which emails you get"); without one it lands on the default tab.
   */
  notificationsTab?: string
  /**
   * Which project brands the mail. Defaults to `wemeditate-web` when this is
   * absent or returns nothing.
   */
  project?: (doc: LoginDocument) => null | ProjectSlug | undefined
  /**
   * The sign-in page this collection's links resolve against, as a site-absolute path.
   *
   * ⚠ **Required, because it is the address in the mail**: the link is
   * `<requestPagePath>?token=…` and every refusal redirects to `<requestPagePath>?error=…`.
   * For the admin panel's collection it is `/admin/login`, which `adminWithSignInView` installs.
   */
  requestPagePath: string
  /**
   * Extra fields to select, for `isEligible` and `project` to read. Both
   * endpoints select a bounded field list, so a callback reading an unlisted
   * field sees `undefined` rather than the stored value.
   */
  select?: Record<string, true>
}
