import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "common_settings";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "search_sort";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "filters_where";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "submit_more";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_common_settings";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_search_sort";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_filters_where";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_submit_more";`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "common_settings" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "search_sort" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "filters_where" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "submit_more" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_common_settings" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_search_sort" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_filters_where" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_submit_more" jsonb;`)
}
