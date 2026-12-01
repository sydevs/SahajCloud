/**
 * Puts a leaf group's stored words into the archive the boot reconciliation
 * restores from.
 *
 * This exists for the one case the reconciliation cannot reach on its own: a
 * rename whose **old column is dropped by the same deploy**. The boot's sweep
 * reads the table's real columns, so a group retired by a sync commit is
 * recorded without any help from here — but migrations run before `onInit`, and
 * locally `push: !isProduction` syncs the schema before it too, so a column the
 * same deploy drops is gone either way. Recording the words while it still
 * exists hands them to the rename after the drop.
 *
 * ⚠ **The key and the shape are `@/lib/translations/schemaArchive`'s**, which
 * reads what this writes — one document per global, of which only the `swept`
 * branch is this file's. A migration freezes on merge, so this file cannot
 * follow a change there: if that format moves, it moves to a new key and this
 * one is simply never read again.
 */

import type { MigrateUpArgs } from '@payloadcms/db-postgres'

import { sql } from '@payloadcms/db-postgres'

/** A migration's own `db`, or a transaction a spec pins to one schema. */
type Executor = Pick<MigrateUpArgs['db'], 'execute'>

type SweptValues = Record<string, Record<string, string>>
type SchemaArchive = { swept?: SweptValues }

const ARCHIVE_PREFIX = 'translations:archive:'

function rowsOf(result: unknown): unknown[] {
  if (Array.isArray(result)) return result
  const rows = (result as { rows?: unknown[] }).rows
  return rows ?? []
}

/**
 * Records `keys` from one leaf group, in every locale that holds a value.
 *
 * A blank value is skipped: it carries no words, and recording it would make
 * the restore write an empty string over the English default that should fill
 * the key instead. The column is the authority over an existing record, which
 * is the rule `@/lib/translations/schemaArchive`'s `recordSwept` follows: the
 * record is what a restore writes back, so a value differing from it is a
 * rewording of those same words and the newer one is what the restore owes.
 */
export async function archiveGroupKeys(
  db: Executor,
  {
    slug,
    table,
    group,
    keys,
  }: { slug: string; table: string; group: string; keys: readonly string[] },
): Promise<void> {
  const col = sql.identifier(group)
  const stored = rowsOf(
    await db.execute(sql`
      SELECT "_locale" AS locale, ${col} AS values
        FROM ${sql.identifier(`${table}_locales`)}
       WHERE jsonb_typeof(${col}) = 'object'`),
  )

  const kvKey = `${ARCHIVE_PREFIX}${slug}`
  const existing = rowsOf(
    await db.execute(sql`SELECT "data" FROM "payload_kv" WHERE "key" = ${kvKey}`),
  )
  const document = (existing[0] as { data?: SchemaArchive } | undefined)?.data ?? {}
  const archive: SweptValues = document.swept ?? {}

  for (const row of stored) {
    const record = row as { locale?: unknown; values?: unknown }
    if (typeof record.locale !== 'string') continue
    const values = (record.values ?? {}) as Record<string, unknown>

    for (const key of keys) {
      const value = values[key]
      if (typeof value !== 'string' || value.trim().length === 0) continue
      const site = `${group}.${key}`
      const forSite = archive[site] ?? {}
      if (forSite[record.locale] === value) continue
      archive[site] = { ...forSite, [record.locale]: value }
    }
  }

  const json = JSON.stringify({ ...document, swept: archive })
  if (existing.length > 0) {
    await db.execute(sql`UPDATE "payload_kv" SET "data" = ${json}::jsonb WHERE "key" = ${kvKey}`)
    return
  }
  await db.execute(sql`INSERT INTO "payload_kv" ("key", "data") VALUES (${kvKey}, ${json}::jsonb)`)
}
