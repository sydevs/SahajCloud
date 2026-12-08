/**
 * What a translations global remembers across a schema change: the English
 * default each key was last reconciled from, and the rename each key has
 * already been given.
 *
 * Both are read and written on every boot by
 * {@link import('./englishDefaults').reconcileEnglishDefaults}, and neither is
 * derivable from anything else. The stored copy says what a key holds; only
 * this record says which of those words the pass itself wrote, and that is what
 * lets it replace its own value without ever touching an editor's.
 *
 * ⚠ **`payload.kv`, not a collection.** The archive is machinery rather than
 * content: nobody edits it, no project owns it, and it needs no admin surface,
 * access rules or generated types. It still has to survive a deploy and exist
 * in a local checkout, which rules out a file and a hand-made table —
 * `push: !isProduction` syncs Payload's own schema and never replays the
 * migration chain, so a raw table would be absent locally and in every
 * integration run (`src/globals/AGENTS.md`).
 *
 * ⚠ **One document per global, not per key and not per kind.** A thousand
 * single-value keys would make `keys()` — which lists the whole store, with no
 * prefix filter — the boot's dominant cost. The two records are always read and
 * written together, so they are one document: a boot reads one key and writes
 * it only if something changed.
 */

import type { Payload } from 'payload'

/** The English default each key was last reconciled from, by storage site. */
export type ReconciledDefaults = Record<string, string>

/**
 * The rename each key has already been given, as `site → old site`.
 *
 * ⚠ **A rename is one-shot, and this is what makes it so.** The old key's words
 * stay in their column — nothing deletes them — so a rename reading it would
 * find words to carry on every boot thereafter. Two things go wrong then: the
 * pass issues hundreds of statements for work already done, and the one write
 * that replaces a value gets to run again and again, each time another chance
 * to overwrite an editor who has since typed the declared English by hand.
 * Recorded here, a rename runs on the one boot that follows its declaration.
 *
 * ⚠ **A rename whose column is gone is recorded too**, so a record means
 * "settled", not "carried". It is what stops the report of a dropped column
 * repeating on every boot for good.
 */
export type AppliedRenames = Record<string, string>

/** One global's whole archive. */
export interface SchemaArchive {
  defaults: ReconciledDefaults
  renames: AppliedRenames
}

const ARCHIVE_PREFIX = 'translations:archive:'

/** The storage site a record is keyed by. */
export function storageSite(column: string, innerKey: string): string {
  return `${column}.${innerKey}`
}

export async function readArchive(payload: Payload, slug: string): Promise<SchemaArchive> {
  const stored = await payload.kv.get<Partial<SchemaArchive>>(`${ARCHIVE_PREFIX}${slug}`)
  return {
    defaults: stored?.defaults ?? {},
    renames: stored?.renames ?? {},
  }
}

export async function writeArchive(
  payload: Payload,
  slug: string,
  archive: SchemaArchive,
): Promise<void> {
  await payload.kv.set(`${ARCHIVE_PREFIX}${slug}`, archive)
}
