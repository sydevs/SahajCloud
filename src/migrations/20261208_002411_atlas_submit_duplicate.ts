import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Adds the `submit.duplicate` group #1361 declared without a migration (#1365). Production has
 * thrown `column submit_duplicate does not exist` on every read of this global since that deploy.
 *
 * The eight retired columns (common_errors, common_feedback, common_map, common_report, online,
 * submit_changes, submit_fix, submit_note) are kept on purpose: on 2026-12-08, 339 of the 369
 * words they hold had not yet been carried to their `renamedFrom` keys in production, because the
 * failing read stopped the boot pass. This was generated with them declared again, so their drop
 * is still the next `db:migrations:create`'s, once a boot has carried them; #1372 holds it.
 */

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "submit_duplicate" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_submit_duplicate" jsonb;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "submit_duplicate";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_submit_duplicate";`)
}
