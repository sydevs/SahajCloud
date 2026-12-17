import type { WriteGuardOperationPolicy, WriteGuardPolicy } from './policies'
import type { CollectionBeforeValidateHook, CollectionSlug, Config, PayloadRequest } from 'payload'

import { APIError } from 'payload'

import type { AntiSpamFailure } from '@/lib/antiSpam/antiSpamGuard'
import { checkEmailAllowed, checkNoUrls, verifyTurnstileOrFail } from '@/lib/antiSpam/antiSpamGuard'
import type { ProposalLeaves } from '@/lib/antiSpam/proposalLeaves'
import { proposalLeaves } from '@/lib/antiSpam/proposalLeaves'
import { TURNSTILE_TOKEN_HEADER } from '@/lib/turnstile/header'

import { DEFAULT_WRITE_GUARD_POLICIES } from './policies'

/**
 * Anti-spam enforcement for the public write surface: a collection write **by an
 * API client** runs its policy checks in `beforeValidate`, ahead of field
 * validation and of any hook doing real work, so an endpoint inherits the guard
 * from the collection seam the way origin enforcement rides on the usage plugin.
 */

/**
 * Timestamps a client may not choose, dropped from every guarded write: a set
 * `createdAt` hides the row from the 24h spam history and ages it into retention
 * early, and `updatedAt` follows because a window may sweep either column. Payload
 * writes both, so dropping beats refusing, and here no collection must remember.
 */
const CLIENT_UNWRITABLE_TIMESTAMPS = ['createdAt', 'updatedAt'] as const

function withoutClientTimestamps<T extends Record<string, unknown>>(data: T): T {
  if (!CLIENT_UNWRITABLE_TIMESTAMPS.some((key) => key in data)) return data
  const stripped = { ...data }
  for (const key of CLIENT_UNWRITABLE_TIMESTAMPS) delete stripped[key]
  return stripped
}

/** Read a (possibly dotted) path off the incoming data. */
function valueAtPath(data: Record<string, unknown>, path: string): unknown {
  let current: unknown = data
  for (const segment of path.split('.')) {
    if (current == null || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

/** Collect every string leaf of a value (strings pass through; objects/arrays are walked). */
function stringLeaves(value: unknown, into: string[] = []): string[] {
  if (typeof value === 'string') into.push(value)
  else if (Array.isArray(value)) for (const item of value) stringLeaves(item, into)
  else if (value && typeof value === 'object')
    for (const item of Object.values(value)) stringLeaves(item, into)
  return into
}

/**
 * ⚠ **`prepareUserSubmission` raises these same codes**, with the same `field`:
 * a client reading `errors[0].data` must not have to know which of the two
 * refused it. `field` names the input that tripped a per-field check, and is
 * absent from the captcha's verdict, which judges the request itself.
 */
function throwFailure(failure: AntiSpamFailure): never {
  throw new APIError(
    failure.message,
    failure.status,
    { code: failure.code, field: failure.field },
    true,
  )
}

/**
 * The string leaves of `derivedScan`'s column, classified against the target
 * collection's live config. ⚠ **Fails closed, both ways** (#948): a verdict this
 * scan could not reach refuses, whether no config was found or a bound cut the
 * walk short, because it is the only create-time scan of the column.
 */
function derivedLeaves(
  derived: NonNullable<WriteGuardOperationPolicy['derivedScan']>,
  data: Record<string, unknown>,
  req: PayloadRequest,
): ProposalLeaves {
  const patch = valueAtPath(data, derived.path)
  if (patch == null) return { urlScan: {}, emails: {}, truncated: false }

  // ⚠ No config derives no exemptions, so the scan would pass everything.
  // `validateProposal` may fail open on the same gap because Accept still gates
  // the keys; a spam link has no such backstop — screening bins the row instead
  // of telling the sender.
  const fields = req.payload?.collections?.[derived.collection]?.config?.flattenedFields
  if (!fields?.length) {
    throwFailure({
      ok: false,
      code: 'content_unscannable',
      status: 500,
      message: 'Could not check this submission. Please try again later.',
      field: derived.path,
    })
  }

  const leaves = proposalLeaves(patch, fields, derived.path)
  if (leaves.truncated) {
    throwFailure({
      ok: false,
      code: 'content_unscannable',
      status: 400,
      message: `Simplify "${derived.path}" — it is too large or too deeply nested to check.`,
      field: derived.path,
    })
  }

  return leaves
}

async function runPolicy(
  policy: WriteGuardOperationPolicy,
  data: Record<string, unknown>,
  req: PayloadRequest,
): Promise<void> {
  const derived = policy.derivedScan && derivedLeaves(policy.derivedScan, data, req)

  // Cheap checks first; the captcha (a network call) goes last so obviously
  // bad content never costs a siteverify round-trip.
  for (const field of policy.urlScanFields ?? []) {
    const leaves = stringLeaves(valueAtPath(data, field))
    const result = checkNoUrls(
      Object.fromEntries(leaves.map((leaf, i) => [`${field}${i ? `#${i}` : ''}`, leaf])),
    )
    if (!result.ok) throwFailure({ ...result, field })
  }

  // ⚠ The leaf's own path is the refusal's `field` here, where a listed path
  // above overrides it: a derived scan has no listed path to name, and the
  // column it found is the input the sender can act on.
  if (derived) {
    const result = checkNoUrls(derived.urlScan)
    if (!result.ok) throwFailure(result)
  }

  for (const field of policy.emailFields ?? []) {
    const value = valueAtPath(data, field)
    if (typeof value !== 'string' && value != null) continue
    const result = checkEmailAllowed(value as string | null | undefined, field)
    if (!result.ok) throwFailure(result)
  }

  for (const [field, value] of Object.entries(derived?.emails ?? {})) {
    const result = checkEmailAllowed(value, field)
    if (!result.ok) throwFailure(result)
  }

  if (policy.turnstile) {
    const token = req.headers?.get?.(TURNSTILE_TOKEN_HEADER)
    const result = await verifyTurnstileOrFail(req, token)
    if (!result.ok) throwFailure(result)
  }
}

/** The `beforeValidate` hook enforcing one collection's policy. */
export function writeGuardBeforeValidate(policy: WriteGuardPolicy): CollectionBeforeValidateHook {
  return async ({ data, operation, req }) => {
    if (operation !== 'create' && operation !== 'update') return data
    const operationPolicy = policy[operation]
    if (!operationPolicy) return data
    // An internal write that **forwards the client `req`** — `prepareUserSubmission`'s
    // `users` upsert on a `user-submissions` create — is deliberately guarded: that is
    // the client's content, whatever code path carried it.
    if (req.user?.collection !== 'clients') return data
    // The hatch for an internal write that forwards a client `req` but writes
    // system-authored data, such as a sync hook updating another collection's
    // counter. Same pattern as `skipVerifyHook`.
    if (req.context?.skipWriteGuard) return data

    await runPolicy(operationPolicy, (data ?? {}) as Record<string, unknown>, req)
    return data && withoutClientTimestamps(data as Record<string, unknown>)
  }
}

/**
 * Wire the policy map into the matching collections. Collections without a
 * policy are untouched — the access plugin already denies clients every write
 * this map doesn't deliberately open.
 */
export function writeGuardPlugin(
  options: {
    enabled?: boolean
    policies?: Partial<Record<CollectionSlug, WriteGuardPolicy>>
  } = {},
): (config: Config) => Config {
  const { enabled = true, policies = DEFAULT_WRITE_GUARD_POLICIES } = options

  if (!enabled) return (config: Config) => config

  return (config: Config): Config => ({
    ...config,
    collections: config.collections?.map((collection) => {
      const policy = policies[collection.slug as CollectionSlug]
      if (!policy) return collection
      return {
        ...collection,
        hooks: {
          ...collection.hooks,
          beforeValidate: [
            writeGuardBeforeValidate(policy),
            ...(collection.hooks?.beforeValidate || []),
          ],
        },
      }
    }),
  })
}
