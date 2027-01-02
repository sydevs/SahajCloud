import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Data only, no DDL: the .json is the prior snapshot re-stamped
 * (`src/migrations/AGENTS.md`).
 *
 * The Regions and Pages lists draw a tree from one page that holds every row, and
 * Payload prefers a manager's saved page size to the collection's own.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  UPDATE "payload_preferences"
     SET "value" = "value" - 'limit'
   WHERE "key" IN ('collection-regions', 'collection-pages')
     AND "value" ? 'limit';`)
}

// The saved sizes are not kept, and a manager can choose one again.
export async function down(_args: MigrateDownArgs): Promise<void> {}
