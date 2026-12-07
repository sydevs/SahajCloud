import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Adds the eight leaf groups SahajAtlasWeb#629 declares. The retired
 * common_errors, common_feedback, common_map, common_report, online,
 * submit_changes, submit_fix and submit_note columns are kept on purpose
 * (never dropped in the deploy that retires them, so this boot's
 * `renamedFrom` pass can still read their words): this was generated with
 * them declared again, so the next `db:migrations:create` emits their drop.
 */

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "event_feedback" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "correction_chrome" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "correction_fix" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "correction_note" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "correction_changes" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "correction_done" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "errors_page" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "errors_report" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_event_feedback" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_correction_chrome" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_correction_fix" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_correction_note" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_correction_changes" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_correction_done" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_errors_page" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_errors_report" jsonb;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "event_feedback";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "correction_chrome";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "correction_fix";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "correction_note";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "correction_changes";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "correction_done";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "errors_page";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "errors_report";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_event_feedback";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_correction_chrome";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_correction_fix";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_correction_note";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_correction_changes";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_correction_done";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_errors_page";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_errors_report";`)
}
