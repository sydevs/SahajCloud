/**
 * Preview / non-production storage isolation (Cloudflare Images, Stream, R2).
 *
 * Every deployment — production, Railway per-PR previews, staging, local dev —
 * shares one Cloudflare account and one R2 bucket, so without isolation a
 * preview could upload into, or DELETE from, the production namespace (#432).
 * Non-prod uploads carry a `preview-` marker, non-prod deletes refuse anything
 * without it, and `scripts/cleanup-preview-assets.ts` reaps what is marked.
 * Production is untouched: every helper here is a no-op there. Why a preview
 * database holding no production rows is not enough: `docs/rules/storage.md`.
 */

import { railwayEnvironmentName } from '@/lib/env/deploymentEnvironment'

import { storageLogger } from './storageLogger'

/**
 * Name of the production Railway environment.
 *
 * Production is detected by the Railway environment name, never by `NODE_ENV`
 * (previews also run `NODE_ENV=production`) and never by `SAHAJCLOUD_URL` (a
 * shared service variable a PR preview INHERITS, so the origin is identical on
 * both). Railway injects `RAILWAY_ENVIRONMENT(_NAME)` per environment —
 * production is `production`, PR previews `pr-<number>` (RAILWAY_RUNBOOK.md) —
 * at build and at runtime (`scripts/postinstall.cjs`).
 */
export const PRODUCTION_ENVIRONMENT_NAME = 'production'

/**
 * Marker prepended to Cloudflare Images custom IDs and R2 object keys in
 * non-prod. Ownership is detected via `startsWith(PREVIEW_ASSET_PREFIX)`.
 *
 * KNOWN LIMITATION: a production asset whose generated ID legitimately begins
 * with `preview-` (a prod upload named "preview-banner.jpg") reads as
 * preview-owned, so a preview could delete it — bounded by the cleanup job's
 * marker-AND-age condition (#432). If it surfaces, harden the marker to a token
 * the slug generator (lowercased `[a-z0-9-]`) cannot produce.
 */
export const PREVIEW_ASSET_PREFIX = 'preview-'

/** Cloudflare Stream `meta` key/value stamped on non-prod video uploads. */
export const PREVIEW_STREAM_META_KEY = 'env'
export const PREVIEW_STREAM_META_VALUE = 'preview'

/**
 * True only when this deployment is the production Railway environment.
 *
 * Fail-safe: any other / unknown environment name (a `pr-*` preview, staging,
 * local, CI, test) → `false` → the isolation guard stays ACTIVE, protecting
 * production assets. The only failure mode is prod self-isolating if its
 * environment were misnamed — loud (prod can't delete its own assets), never
 * destructive.
 */
export const isProductionDeployment = (): boolean =>
  railwayEnvironmentName() === PRODUCTION_ENVIRONMENT_NAME

/**
 * Whether storage isolation (upload prefixing + delete guard) is active for
 * this deployment. Active everywhere EXCEPT canonical production.
 */
export const isStorageIsolationActive = (): boolean => !isProductionDeployment()

/**
 * Prefix a Cloudflare Images custom ID or R2 object key with the preview marker
 * when isolation is active. No-op in production; idempotent (never
 * double-prefixes a key that is already marked).
 */
export const applyPreviewPrefix = (baseName: string): string => {
  if (!isStorageIsolationActive()) return baseName
  if (baseName.startsWith(PREVIEW_ASSET_PREFIX)) return baseName
  return `${PREVIEW_ASSET_PREFIX}${baseName}`
}

/**
 * Whether an Images custom ID / R2 object key was created by a non-production
 * deployment (i.e. carries the preview marker). The delete guard only permits
 * deleting assets for which this is true.
 */
export const isPreviewOwnedKey = (idOrKey: string): boolean =>
  idOrKey.startsWith(PREVIEW_ASSET_PREFIX)

/**
 * Whether a Cloudflare Stream video's `meta` marks it as preview-owned.
 * Stream UIDs are assigned by Cloudflare, so the marker lives in `meta` rather
 * than the ID.
 */
export const isPreviewOwnedVideoMeta = (meta: Record<string, string> | null | undefined): boolean =>
  meta?.[PREVIEW_STREAM_META_KEY] === PREVIEW_STREAM_META_VALUE

/**
 * Shared non-production delete guard for the storage adapters. Returns `true`
 * (and logs a warning) when this deployment must REFUSE to delete `key` because
 * it isn't preview-owned.
 *
 * The isolation check short-circuits BEFORE `isPreviewOwned` runs, so a backend
 * whose ownership check is an API call (Stream reads `meta` via a GET) never
 * makes that call in production. `isPreviewOwned` is a thunk for the same
 * reason: the check waits until isolation is known to be active.
 * The marker each backend carries: `docs/rules/storage.md`.
 */
export const shouldRefusePreviewDelete = async (
  backendLabel: string,
  key: string,
  isPreviewOwned: () => boolean | Promise<boolean>,
): Promise<boolean> => {
  if (!isStorageIsolationActive()) return false
  if (await isPreviewOwned()) return false
  storageLogger.warn({
    msg: 'Refusing to delete non-preview asset from a non-production deployment',
    backend: backendLabel,
    key,
  })
  return true
}

/**
 * Whether a stored asset is safe to reap in the scheduled preview cleanup
 * (`scripts/cleanup-preview-assets.ts`).
 *
 * The most safety-critical predicate in that path, so it is pure and
 * deliberately conservative: never reap an asset that is not preview-owned,
 * never one of unknown age (`createdAt == null`), and otherwise only one at
 * least `maxAgeDays` old, which leaves an in-flight preview's uploads alone.
 */
export const isReapablePreviewAsset = (
  isPreviewOwned: boolean,
  createdAt: Date | null,
  now: Date,
  maxAgeDays: number,
): boolean => {
  if (!isPreviewOwned) return false
  if (!createdAt) return false
  const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000
  return now.getTime() - createdAt.getTime() >= maxAgeMs
}
