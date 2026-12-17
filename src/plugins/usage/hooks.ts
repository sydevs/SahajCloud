/**
 * Usage Plugin Hooks
 *
 * The client read gates and usage tracking. Rate limiting is Cloudflare's, at
 * the edge (`docs/rules/api-clients.md`).
 */
import type { PayloadRequest } from 'payload'

import { APIError } from 'payload'

import { hasSiteDomain, siteHosts } from '@/lib/clients/site'
import { serverEnv } from '@/lib/env'
import { isLivePreviewRequest } from '@/lib/utilities/previewSecret'
import type { Client } from '@/payload-types'

import { MAX_CLIENT_LIMIT, MAX_CLIENT_PAGE } from './constants'
import { getPgPool, quotedDbSchema } from './db'
import { extractRequestHost, isHostAllowed } from './originEnforcement'

const SKIP_VALIDATION = 'skipClientQueryValidation'
const COUNT_CELL = 'usageCounted'

/**
 * ⚠ **It is an object, and that is the whole mechanism.** {@link asTrustedReq}
 * spreads `req.context` into a **new** object, so a boolean written through one
 * copy is invisible to the next — #559's dedup flag never worked. A nested
 * object is copied by reference, so it is seeded on the request spread from (#891).
 */
function countCell(req: PayloadRequest): { counted: boolean } {
  const ctx = (req.context ?? {}) as Record<string, unknown>
  req.context = ctx
  ctx[COUNT_CELL] ??= { counted: false }
  return ctx[COUNT_CELL] as { counted: boolean }
}

/**
 * Wrap a client request to bypass query-param validation, in trusted internal endpoints.
 *
 * This sets the `skipClientQueryValidation` flag, so a forwarded client read
 * (for example in the related-* endpoints) does not have to enumerate every
 * field through `select`.
 *
 * ⚠ **It also seeds {@link countCell} on `req`, so every copy shares one.** An
 * endpoint issues 2 to 5 of these per request and each is a `read` the meter
 * sees, so the shared cell is what makes the request cost 1 rather than 5.
 */
export function asTrustedReq(req: PayloadRequest): PayloadRequest {
  countCell(req)
  return { ...req, context: { ...req.context, [SKIP_VALIDATION]: true } }
}

/**
 * The same request, with **no user**: a system write, performed in the
 * caller's transaction, but not on the caller's authority.
 *
 * `overrideAccess: true` skips collection access but not `filterOptions`, which
 * Payload validates against `req.user`. So an API client triggering a write that
 * touches an owner-scoped filter (the events `region` picker) is refused 400 on
 * an operation it was entitled to trigger but not to perform itself. Stripping
 * the user says "this part is ours." `context`, `transactionID` and `payload`
 * still travel by reference, so the transaction and its memoization are intact.
 */
export function asSystemReq(req: PayloadRequest): PayloadRequest {
  return { ...req, user: null } as PayloadRequest
}

/**
 * Whether a request was wrapped by {@link asTrustedReq}. That is, an
 * endpoint's own internal read, forwarding the client's `req`, rather than
 * serving the client's query directly.
 *
 * Honor this in hooks that shape the **client-facing** result of a read, such as
 * `excludeFinishedEvents`: an endpoint doing its own lookup needs the true state,
 * and silently narrowing it turns a precise error into a confusing one. Never in
 * a security gate — `validateClientOriginHook` stays enforced for a forwarded
 * read.
 */
export function isTrustedReq(req: PayloadRequest | undefined): boolean {
  return req?.context?.[SKIP_VALIDATION] === true
}

// --- The client-read gate shape ---

/**
 * The subset of payload's collection and global `beforeOperation` arguments the
 * gates here read — every property present on both, so one gate body serves
 * both surfaces **without a cast** and neither can drift from the other (#710).
 * `args` is optional because payload's global signature declares it so.
 */
interface ClientReadGateArgs {
  args?: unknown
  /**
   * A global read reports the same `'read'` literal a collection read does
   * (payload's global `HookOperationType` is `'countVersions' | 'read' |
   * 'restoreVersion' | 'update'`, and `findOneOperation` passes `'read'`), so
   * the gates keyed on it fire on both surfaces rather than metering nothing.
   */
  operation: string
  /** Whether access control is being overridden — see {@link onlyOnCallerAuthority}. */
  overrideAccess?: boolean
  req: PayloadRequest
}

/** A gate that runs before a client read, on either surface. */
export type ClientReadGate = (args: ClientReadGateArgs) => void | Promise<void>

interface ReadOperationArgs {
  currentDepth?: unknown
  depth?: unknown
  limit?: unknown
  page?: unknown
  pagination?: unknown
  populate?: unknown
  select?: unknown
}

/** The operation arguments these gates inspect, safe against an absent `args`. */
function readOperationArgs(args: unknown): ReadOperationArgs {
  return (args ?? {}) as ReadOperationArgs
}

/**
 * Run `gate` only for a read made on the **caller's own authority**, and skip
 * one made on ours. Applied to the global surface (#710).
 *
 * A collection gate skips an internal read through the numeric `currentDepth`
 * payload attaches to population; `findGlobal` sets none, and internal global
 * reads forwarding the caller's `req` are common (`src/lib/translations/read.ts`,
 * the atlas endpoints' `sy-atlas-config`). Ungated, each is metered twice, and
 * one passing no `select` is refused 400. `overrideAccess` separates them: REST
 * never passes it for a global and cannot set it, the local API defaults it true.
 */
export function onlyOnCallerAuthority(gate: ClientReadGate): ClientReadGate {
  return (hookArgs) => {
    if (hookArgs.overrideAccess !== false) return
    return gate(hookArgs)
  }
}

// --- Query parameter validation hook ---

/**
 * Forces an API client to declare its data needs: `select` on every read,
 * `populate` where the effective `depth > 1`, a bounded `limit` and `page`.
 *
 * Validation is argument-based, so an internal endpoint forwarding `req` with an
 * explicit `select` passes too. Bracket notation (`?select[field]=true`) is
 * required because payload's REST parses query strings with `qs-esm`, and
 * `?select=field1,field2` arrives as a plain string. `docs/rules/api-clients.md`
 * owns the format contract, `tests/int/client-query-validation.int.spec.ts` the
 * REST-format coverage.
 */
export const validateClientQueryParamsHook: ClientReadGate = ({ args, operation, req }) => {
  if (operation !== 'read' || req.user?.collection !== 'clients') {
    return
  }

  const findArgs = readOperationArgs(args)

  // Payload's own population reads are exempt from every check below — their
  // numbers are payload's, not the caller's.
  if (typeof findArgs.currentDepth === 'number') {
    return
  }

  // Ahead of both bypasses below, because a range bound is a security gate
  // rather than a shape-declaration policy: a trusted endpoint that one day
  // forwards a client's own `limit` would otherwise reopen the 500.
  assertWithinBound('limit', findArgs.limit, MAX_CLIENT_LIMIT, req)
  assertWithinBound('page', findArgs.page, MAX_CLIENT_PAGE, req)

  // A trusted internal endpoint that forwards the client req to
  // payload.find(...) can opt out by setting this context flag. It shapes
  // its own response, and should not have to enumerate every field through
  // `select` on every internal call.
  if (req.context?.[SKIP_VALIDATION] === true) {
    return
  }

  // The same trust signal that unlocks drafts in `createAccessConfig`. A preview
  // renders the whole document, so enumerating `select` would break the admin.
  if (isLivePreviewRequest(req)) {
    return
  }

  // ⚠ Runs **after** the two bypasses above, unlike the bounds checks:
  // `docs/rules/api-clients.md` owns that rule and why it differs.
  assertRequestIsBounded(findArgs, req)

  const hasSelect =
    findArgs.select != null &&
    typeof findArgs.select === 'object' &&
    Object.keys(findArgs.select as Record<string, unknown>).length > 0
  const hasPopulate =
    findArgs.populate != null &&
    typeof findArgs.populate === 'object' &&
    Object.keys(findArgs.populate as Record<string, unknown>).length > 0
  const effectiveDepth =
    typeof findArgs.depth === 'number' ? findArgs.depth : req.payload.config.defaultDepth

  if (!hasSelect) {
    req.payload.logger.warn({
      msg: 'Client query validation rejected: select missing or wrong shape',
      clientId: req.user?.id,
      selectType: typeof findArgs.select,
      selectKeys: describeKeys(findArgs.select),
      selectPreview: describeStringPreview(findArgs.select),
    })
    throw new APIError(
      'The "select" query parameter is required for API clients. Specify which fields you need in the response.',
      400,
    )
  }

  if (effectiveDepth > 1 && !hasPopulate) {
    req.payload.logger.warn({
      msg: 'Client query validation rejected: populate missing or wrong shape at depth > 1',
      clientId: req.user?.id,
      depth: findArgs.depth,
      effectiveDepth,
      populateType: typeof findArgs.populate,
      populateKeys: describeKeys(findArgs.populate),
      populatePreview: describeStringPreview(findArgs.populate),
    })
    throw new APIError(
      `The "populate" query parameter is required when depth > 1. Specify which relationships to populate at depth ${effectiveDepth}, or pass depth=1 to disable nested relationship traversal.`,
      400,
    )
  }
}

/**
 * Refuse a `limit` or `page` that would reach Postgres out of range (#887).
 * `page` overflows through the `(page - 1) * limit` offset on its own, negative
 * or not. `0` passes both bounds — payload's "no limit" sentinel, and page 1 —
 * and {@link assertRequestIsBounded} refuses that sentinel instead.
 */
function assertWithinBound(
  name: 'limit' | 'page',
  value: unknown,
  max: number,
  req: PayloadRequest,
): void {
  // ⚠ **A present non-number is refused, not skipped.** `parseParams` coerces
  // these two only when payload's own `isNumber` passes, so `?limit=abc` and a
  // bare `?limit=` arrive as strings and reached the driver as a non-integer
  // `LIMIT` — the same 500 a 20-digit number did (#889).
  if (value == null) return
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max) return

  req.payload.logger.warn({
    msg: `Client query validation rejected: ${name} out of bounds`,
    clientId: req.user?.id,
    max,
    value,
  })
  throw new APIError(
    `The "${name}" query parameter must be a whole number between 0 and ${max} for API clients.`,
    400,
  )
}

/**
 * Refuse a client read of the whole table (#889). `collections/operations/find.js`
 * computes `usePagination = pagination && limit !== 0`, and `@payloadcms/drizzle`
 * emits no `LIMIT` clause for a `0`, so exactly two shapes are unbounded:
 * `limit: 0`, and an absent `limit` with `pagination: false`.
 */
function assertRequestIsBounded(args: ReadOperationArgs, req: PayloadRequest): void {
  let spelling: 'limit=0' | 'pagination=false'
  if (args.limit === 0) spelling = 'limit=0'
  else if (args.limit == null && args.pagination === false) spelling = 'pagination=false'
  else return

  req.payload.logger.warn({
    msg: 'Client query validation rejected: unbounded read',
    clientId: req.user?.id,
    spelling,
  })
  throw new APIError(
    `An unbounded read is not available to API clients. Read at most ${MAX_CLIENT_LIMIT} documents per request with "limit", and walk the rest with "page".`,
    400,
  )
}

/** Returns top-level keys of an object, or null for non-objects. Diagnostic-only. */
function describeKeys(value: unknown): string[] | null {
  if (value && typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>)
  }
  return null
}

/** Returns a 100-char preview of a string value, or null for non-strings. Diagnostic-only. */
function describeStringPreview(value: unknown): string | null {
  if (typeof value === 'string') {
    return value.slice(0, 100)
  }
  return null
}

// --- Origin / referer enforcement hook ---

/**
 * Enforce a client's `Origin`/`Referer` allowlist, refusing a host not on it.
 * The single source of that rule: both {@link validateClientOriginHook} and
 * endpoints that touch no collection at all (`GET /api/atlas/seo`) call it. An
 * app's key is held to the map itself (`SAHAJATLAS_URL`), the one page a WebView
 * opens with it; a website with no `site.domain` yet is allowed any origin, while
 * a domain naming no host, a wildcard or anything raw SQL wrote past
 * `siteDomainValidate`, is refused every origin.
 *
 * There is deliberately no `asTrustedReq` bypass, unlike the query-shape gate:
 * origin is a security gate, so a forwarded client read stays enforced.
 *
 * @throws {APIError} 403 for a client whose allowlist excludes the request host.
 */
export function assertClientOriginAllowed(req: PayloadRequest): void {
  if (req.user?.collection !== 'clients') {
    return
  }

  // The same bypass the select/populate gate uses.
  if (isLivePreviewRequest(req)) {
    return
  }

  const client = req.user as Client
  const domain = client.type === 'app' ? serverEnv.SAHAJATLAS_URL : client.site?.domain
  const patterns = siteHosts(domain)

  const refuse = (host: string | null, msg: string): never => {
    req.payload.logger.warn({
      msg,
      clientId: req.user?.id,
      domain,
      host,
      origin: req.headers?.get?.('origin') ?? null,
      referer: req.headers?.get?.('referer') ?? null,
    })
    throw new APIError('This origin is not allowed for this API client.', 403)
  }

  if (patterns.length === 0) {
    if (!hasSiteDomain(domain)) {
      return // No address chosen yet, so no browser origin to enforce.
    }
    // A domain that names no host is a website nobody can enforce an origin for,
    // so it gets none. `hasSiteDomain` carries why this is not the branch above.
    return refuse(
      extractRequestHost(req),
      'Client origin validation rejected: the client’s domain names no host',
    )
  }

  const host = extractRequestHost(req)
  if (host === null) {
    return // No Origin or Referer (server-to-server). Allow — the API key remains the gate.
  }

  if (isHostAllowed(host, patterns)) {
    return
  }

  refuse(host, 'Client origin validation rejected: request host is not the client’s domain')
}

/**
 * Per-client `Origin`/`Referer` allow-listing on every API-client operation on a
 * usage-wrapped collection, the same seam as `validateClientQueryParamsHook` —
 * so it covers the Atlas endpoints (geojson, register) too, whose internal
 * `payload.find` and `payload.create` forward the client `req`. The rule is
 * {@link assertClientOriginAllowed}; the one exemption is this hook's, an
 * internal population read (numeric `currentDepth`), whose already-validated
 * top-level read carries the same origin.
 */
export const validateClientOriginHook: ClientReadGate = ({ args, req }) => {
  if (typeof readOperationArgs(args).currentDepth === 'number') {
    return
  }

  assertClientOriginAllowed(req)
}

// --- Usage tracking ---

/**
 * An atomic Postgres UPDATE that increments usage counters. The `clients`
 * table is schema-qualified, because a raw pool query does not honor the
 * adapter's schema.
 */
const usageIncrementSql = (quotedSchema: string) => `
  UPDATE ${quotedSchema}.clients
  SET usage_daily_requests = COALESCE(usage_daily_requests, 0) + 1,
      usage_total_requests = COALESCE(usage_total_requests, 0) + 1,
      usage_last_request_at = $1,
      usage_first_request_at = COALESCE(usage_first_request_at, $2)
  WHERE id = $3
`

/**
 * Count this request against the calling client, at most once. The counters are
 * an abuse signal, not an invoice — `HIGH_USAGE_THRESHOLD` is what reads them.
 * Idempotent per request through {@link countCell}, which is what makes an
 * endpoint's own forwarded reads add nothing: before #891 each was counted
 * separately, and `/api/meditations/:id/related-lectures` cost 3 to 5 instead
 * of 1. One atomic UPDATE on the pool, not inside the request transaction, for
 * race-free increments (#559). Fails open: a tracking outage must never refuse a
 * read. Call it directly only from a **root** endpoint, which runs no collection hook.
 */
export async function countClientRead(req: PayloadRequest): Promise<void> {
  if (req.user?.collection !== 'clients' || !req.user?.id) {
    return
  }

  const cell = countCell(req)
  if (cell.counted) {
    return
  }
  cell.counted = true

  try {
    const now = new Date().toISOString()
    const clientId = req.user.id
    const pool = getPgPool(req)

    if (!pool) {
      req.payload.logger.error({ msg: 'Postgres pool not available for usage tracking' })
      return
    }

    await pool.query(usageIncrementSql(quotedDbSchema(req)), [now, now, clientId])
  } catch (error) {
    // Fail open. Do not block API requests when tracking fails.
    req.payload.logger.error({
      msg: 'Usage tracking error - failing open',
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

/**
 * One count per client request — not per document, per internal population read,
 * or per read an endpoint issues to serve it. The numeric `currentDepth` Payload
 * attaches while populating a relationship is skipped here, so a depth-1 read is
 * not N+1 UPDATEs (#559); {@link countClientRead}'s per-request cell covers a read
 * an endpoint forwards on the caller's `req`, counted separately before #891.
 *
 * ⚠ **The count lands inside the first read, after that read's own gates.** This
 * gate runs last in the chain (`usagePlugin.ts`), so an origin-denied or
 * malformed read costs no quota — the reason this is the seam, not each handler.
 */
export const usageTrackingBeforeOperationHook: ClientReadGate = async ({
  args,
  operation,
  req,
}) => {
  if (operation !== 'read') {
    return
  }

  if (typeof readOperationArgs(args).currentDepth === 'number') {
    return
  }

  await countClientRead(req)
}
