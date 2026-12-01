import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "common_format" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "common_form" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "common_form_errors" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_common_format" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_common_form" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_common_form_errors" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "common_report_errors";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_common_report_errors";`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "common_report_errors" jsonb;
  ALTER TABLE "_sy_atlas_translations_v_locales" ADD COLUMN "version_common_report_errors" jsonb;
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "common_format";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "common_form";
  ALTER TABLE "sy_atlas_translations_locales" DROP COLUMN "common_form_errors";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_common_format";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_common_form";
  ALTER TABLE "_sy_atlas_translations_v_locales" DROP COLUMN "version_common_form_errors";`)
}
