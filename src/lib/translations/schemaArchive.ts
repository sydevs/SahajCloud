/**
 * What a translations global remembers across a schema change: the words a
 * sweep took away, and the English default each key was last reconciled from.
 *
 * Both are read and written on every boot by
 * {@link import('./englishDefaults').reconcileEnglishDefaults}, and neither is
 * derivable from anything else. A site now owns the keys it reads
 * (`src/globals/SahajAtlasTranslations/schema.ts`), so a key can leave the
 * schema and come back — SahajAtlasWeb#466's ten keys do exactly that — and a
 * sweep with no record would throw away every locale's translation of it.
 *
 * ⚠ **`payload.kv`, not a collection.** The archive is machinery rather than
 * content: nobody edits it, no project owns it, and it needs no admin surface,
 * access rules or generated types. It still has to survive a deploy and exist
 * in a local checkout, which rules out a file and a hand-made table —
 * `push: !isProduction` syncs Payload's own schema and never replays the
 * migration chain, so a raw table would be absent locally and in every
 * integration run (`src/globals/AGENTS.md`).
 *
 * ⚠ **One entry per global, not per key.** A thousand single-value keys would
 * make `keys()` — which lists the whole store, with no prefix filter — the
 * boot's dominant cost. Each global's archive is one JSON document instead, so
 * a boot reads two keys and writes only what changed.
 */

import type { Payload } from 'payload'

/**
 * A swept key's words, per locale, keyed by storage site.
 *
 * The storage site is `<column>.<innerKey>` — `event_display.online`, not the
 * schema's dotted path. The column is what a restore has to write back to, and
 * a key that moves group keeps its words only if the record says where they
 * came from.
 */
export type SweptValues = Record<string, Record<string, string>>

/** The English default each key was last reconciled from, by storage site. */
export type ReconciledDefaults = Record<string, string>

/**
 * The rename each key has already been given, as `site → old site`.
 *
 * ⚠ **A rename is one-shot, and this is what makes it so.** Nothing prunes the
 * swept record — a key swept once stays recorded, so a rename reading it would
 * find words to carry on every boot thereafter. Two things go wrong then: the
 * pass issues hundreds of statements for work already done, and the one write
 * that replaces a value gets to run again and again, each time another chance
 * to overwrite an editor who has since typed the declared English by hand.
 * Recorded here, a rename runs on the one boot that follows its declaration.
 */
export type AppliedRenames = Record<string, string>

const SWEPT_PREFIX = 'translations:swept:'
const DEFAULTS_PREFIX = 'translations:reconciled-defaults:'
const RENAMES_PREFIX = 'translations:renames-applied:'

/** The storage site a record is keyed by. */
export function storageSite(column: string, innerKey: string): string {
  return `${column}.${innerKey}`
}

async function readDocument<T extends NonNullable<unknown>>(
  payload: Payload,
  key: string,
): Promise<T> {
  const stored = await payload.kv.get<T>(key)
  return stored ?? ({} as T)
}

export function readSweptValues(payload: Payload, slug: string): Promise<SweptValues> {
  return readDocument<SweptValues>(payload, `${SWEPT_PREFIX}${slug}`)
}

export function readReconciledDefaults(
  payload: Payload,
  slug: string,
): Promise<ReconciledDefaults> {
  return readDocument<ReconciledDefaults>(payload, `${DEFAULTS_PREFIX}${slug}`)
}

export async function writeSweptValues(
  payload: Payload,
  slug: string,
  values: SweptValues,
): Promise<void> {
  await payload.kv.set(`${SWEPT_PREFIX}${slug}`, values)
}

export async function writeReconciledDefaults(
  payload: Payload,
  slug: string,
  defaults: ReconciledDefaults,
): Promise<void> {
  await payload.kv.set(`${DEFAULTS_PREFIX}${slug}`, defaults)
}

export function readAppliedRenames(payload: Payload, slug: string): Promise<AppliedRenames> {
  return readDocument<AppliedRenames>(payload, `${RENAMES_PREFIX}${slug}`)
}

export async function writeAppliedRenames(
  payload: Payload,
  slug: string,
  applied: AppliedRenames,
): Promise<void> {
  await payload.kv.set(`${RENAMES_PREFIX}${slug}`, applied)
}

/**
 * `archive` with `locale`'s copy of one storage site recorded.
 *
 * A blank value is not recorded: it carries no words to restore, and recording
 * it would make a later restore write an empty string over the English default
 * that should fill the key instead.
 *
 * An existing record is kept. A key swept, re-declared and swept again holds
 * the words a translator actually wrote, not the English default the
 * intervening boot filled in.
 */
export function recordSwept(
  archive: SweptValues,
  site: string,
  locale: string,
  value: unknown,
): SweptValues {
  if (typeof value !== 'string' || value.trim().length === 0) return archive
  const forSite = archive[site] ?? {}
  if (forSite[locale] !== undefined) return archive
  return { ...archive, [site]: { ...forSite, [locale]: value } }
}
