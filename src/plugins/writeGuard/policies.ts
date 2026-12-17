import type { CollectionSlug } from 'payload'

/**
 * Anti-spam checks to run for one operation on one collection. Absent knobs
 * mean "don't run that check".
 */
export interface WriteGuardOperationPolicy {
  /**
   * Require a valid Cloudflare Turnstile token in the `x-turnstile-token`
   * header. The token is transport metadata, not document data — a header
   * keeps it out of the doc shape on the built-in REST endpoints.
   */
  turnstile?: boolean
  /** Fields to run the format + disposable-domain email check on. */
  emailFields?: string[]
  /**
   * Fields whose free text must not contain URLs; a dedicated URL field is never listed.
   * ⚠ **Every string leaf under a listed path is scanned**: `beforeValidate` sees the raw body,
   * so a scalar read accepts `{ name: { nickname: <link> } }` (`tests/unit/write-guard-error-shape.spec.ts`).
   * ⚠ Omission is the mechanism, so a set tracking another collection's config uses `derivedScan` (#948).
   */
  urlScanFields?: string[]
  /**
   * A column holding a client-authored field patch for `collection`. `proposalLeaves`
   * scans its string leaves against that collection's live config — URLs refused,
   * `type: 'email'` columns judged as addresses, address and link columns exempt — so
   * a column added there is covered the day it lands (#948).
   */
  derivedScan?: { path: string; collection: CollectionSlug }
}

export interface WriteGuardPolicy {
  create?: WriteGuardOperationPolicy
  update?: WriteGuardOperationPolicy
}

/**
 * Which collections get which checks on **client-originated** writes — the whole
 * public write surface: an API client creates `user-submissions` rows, and
 * `prepareUserSubmission` upserts the sender's `users` row on the client's own
 * `req`, so that write lands here too. The `contactAdmin` root endpoint that
 * once called these helpers by hand became a collection for this reason (#632).
 *
 * Every public write path requires Turnstile. Registrations were the last one
 * without it (#629), safe to flip only once the Atlas widget sent
 * `x-turnstile-token` on registration (sydevs/SahajAtlasWeb#182).
 */
export const DEFAULT_WRITE_GUARD_POLICIES: Partial<Record<CollectionSlug, WriteGuardPolicy>> = {
  users: {
    create: { emailFields: ['email'], urlScanFields: ['name'] },
    update: { emailFields: ['email'], urlScanFields: ['name'] },
  },
  // The unified public intake (#723). One type-aware policy, deliberately the
  // union of the three it replaced rather than a per-type branch: the guard runs
  // beforeValidate, on data whose `type` a forged body chooses, so a check
  // relaxed for one type would be reachable by claiming to be that type.
  'user-submissions': {
    // ⚠ `subject` is deliberately absent, though the collection this replaced
    // scanned it. It now carries `systemFieldAccess`, and Payload deletes an
    // access-denied field in the *field* beforeValidate pass, ahead of this hook,
    // so the value is always gone; a sender's own subject rides `submissionData`.
    create: {
      turnstile: true,
      // ⚠ `submissionData` is deliberately **absent**, and `prepareUserSubmission`
      // scans it instead: a path here is flattened by `stringLeaves`, while a schema
      // built from the form exempts the crash-report keys a bug report names on
      // purpose, and judges an `email` block's answer as an address (#899).
      emailFields: ['senderEmail'],
      // `proposed` is an Events field patch, so every check it owes is derived
      // from that collection's config rather than listed here.
      derivedScan: { path: 'proposed', collection: 'events' },
    },
  },
}
