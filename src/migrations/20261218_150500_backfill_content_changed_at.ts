import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Data only (#1427). A row older than "content_changed_at" takes its own "created_at": the
 * sitemap then dates it by a change that did happen, and the row corrects itself on its next
 * visible change. "_events_v" gets the same, so a save read from a version never writes a null
 * back over its main row.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   UPDATE "regions" SET "content_changed_at" = "created_at" WHERE "content_changed_at" IS NULL;
  UPDATE "events" SET "content_changed_at" = "created_at" WHERE "content_changed_at" IS NULL;
  UPDATE "_events_v" SET "version_content_changed_at" = "version_created_at" WHERE "version_content_changed_at" IS NULL;`)
}

// The down migration has nothing to undo: the dates are true, and the column stays.
export async function down(_args: MigrateDownArgs): Promise<void> {}
