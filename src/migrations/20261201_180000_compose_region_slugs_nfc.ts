import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Data only, no DDL: the .json is the prior snapshot re-stamped
 * (`src/migrations/AGENTS.md`).
 *
 * Every reader of an atlas route now composes it to NFC (#1274), so a row whose
 * slug is still decomposed answers to no spelling anyone sends, while
 * /api/atlas/sitemap goes on advertising its webPath. `slugField` composes every
 * write from here on; these are the rows written before it.
 *
 * Only "regions"."slug": it is the one slug column a composing reader looks up.
 * Composing "pages", "authors", "song_tags" or "user_choices" would respell a
 * live URL whose reader #1274 never touched.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  // Both spellings are distinct text, so both can sit under the UNIQUE index
  // today. A row whose composed form is already taken is left as it was, rather
  // than aborting the boot migration on 23505.
  await db.execute(sql`
  UPDATE "regions" AS r
     SET "slug" = normalize(r."slug", NFC)
   WHERE r."slug" <> normalize(r."slug", NFC)
     AND NOT EXISTS (
       SELECT 1 FROM "regions" AS taken
        WHERE taken."id" <> r."id"
          AND taken."slug" = normalize(r."slug", NFC));`)
}

// The spelling it replaced is not recoverable, and a composed slug resolves
// under the pre-#1274 parser too, so there is nothing to undo.
export async function down(_args: MigrateDownArgs): Promise<void> {}
