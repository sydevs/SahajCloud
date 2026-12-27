import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Hand-edited: the generated drop-and-add would lose every region's name, so both columns are
 * renamed instead. English then reads each region's label until the save or the region backfill
 * names it from Mapbox, so every reader of the name sees today's names from the first boot.
 */
export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "regions" RENAME COLUMN "name" TO "label";
  ALTER TABLE "regions_locales" RENAME COLUMN "place_name" TO "name";
  INSERT INTO "regions_locales" ("name", "_locale", "_parent_id")
    SELECT "label", 'en', "id" FROM "regions" WHERE "label" IS NOT NULL
    ON CONFLICT ("_locale", "_parent_id")
    DO UPDATE SET "name" = COALESCE("regions_locales"."name", excluded."name");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "regions_locales" RENAME COLUMN "name" TO "place_name";
  ALTER TABLE "regions" RENAME COLUMN "label" TO "name";`)
}
