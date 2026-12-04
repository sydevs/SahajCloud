import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Adds the six `submit` groups SahajAtlasWeb#592 declares. The retired
 * common_settings, search_sort, filters_where and submit_more columns are kept
 * on purpose (never dropped in the deploy that retires them): this was generated
 * with them declared again, so the next `db:migrations:create` emits their drop.
 */

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "submit_details" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "submit_summary" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "submit_fix" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "submit_note" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "submit_changes" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "submit_misplaced" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_submit_details" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_submit_summary" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_submit_fix" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_submit_note" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_submit_changes" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_submit_misplaced" jsonb;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "submit_details";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "submit_summary";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "submit_fix";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "submit_note";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "submit_changes";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "submit_misplaced";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_submit_details";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_submit_summary";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_submit_fix";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_submit_note";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_submit_changes";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_submit_misplaced";`)
}
