import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Drops the eight retired atlas translation groups (#1372), kept by `atlas_sync_629` and
 * `atlas_submit_duplicate` so a boot's `renamedFrom` pass could read their words first. Every
 * declared rename out of them is recorded as run in production's translations archive, so no
 * key still depends on them.
 */

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "common_errors";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "common_feedback";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "common_map";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "common_report";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "submit_changes";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "submit_fix";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "submit_note";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "online";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_common_errors";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_common_feedback";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_common_map";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_common_report";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_submit_changes";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_submit_fix";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_submit_note";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_online";`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "common_errors" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "common_feedback" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "common_map" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "common_report" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "submit_changes" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "submit_fix" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "submit_note" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "online" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_common_errors" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_common_feedback" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_common_map" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_common_report" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_submit_changes" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_submit_fix" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_submit_note" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_online" jsonb;`)
}
