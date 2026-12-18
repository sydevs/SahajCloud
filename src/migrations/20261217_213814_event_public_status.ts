import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Generated DDL, then two writes over rows that predate it:
 *
 * - "public_status" on every class and version, as `publicStatusOf` decides it on each save since.
 *   A newest version that is a draft over a public class reads 'public', because the admin's
 *   lists read that version while visitors still see the live row.
 * - the saved columns and sort of a region's Events tab are dropped, so each manager gets the new
 *   defaults: a saved layout outranks them and would hide the column. `down` cannot bring them back.
 */

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_events_public_status" AS ENUM('public', 'draft', 'expired', 'denied', 'finished', 'trashed');
  ALTER TABLE "events" ADD COLUMN "public_status" "enum_events_public_status" DEFAULT 'draft';
  ALTER TABLE "_events_v" ADD COLUMN "version_public_status" "enum_events_public_status" DEFAULT 'draft';
  CREATE INDEX "events_public_status_idx" ON "events" USING btree ("public_status");
  CREATE INDEX "_events_v_version_version_public_status_idx" ON "_events_v" USING btree ("version_public_status");`)

  await db.execute(sql`
  UPDATE "events" SET "public_status" = (CASE
    WHEN "deleted_at" IS NOT NULL THEN 'trashed'
    WHEN "verification_stage" = 'finished' THEN 'finished'
    WHEN "_status" = 'published' THEN 'public'
    WHEN "verification_stage" IN ('denied', 'expired') THEN "verification_stage"::text
    ELSE 'draft'
  END)::"enum_events_public_status";

  UPDATE "_events_v" SET "version_public_status" = (CASE
    WHEN "version_deleted_at" IS NOT NULL THEN 'trashed'
    WHEN "version_verification_stage" = 'finished' THEN 'finished'
    WHEN "version__status" = 'published' THEN 'public'
    WHEN "version_verification_stage" IN ('denied', 'expired') THEN "version_verification_stage"::text
    ELSE 'draft'
  END)::"enum_events_public_status";

  UPDATE "_events_v" AS v SET "version_public_status" = 'public'
    FROM "events" AS e
   WHERE e."id" = v."parent_id" AND v."latest" AND v."version__status" = 'draft'
     AND v."version_deleted_at" IS NULL AND e."public_status" = 'public';

  UPDATE "payload_preferences" SET "value" = "value" - 'columns' - 'sort'
   WHERE "key" = 'regions-events' AND jsonb_typeof("value") = 'object';`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP INDEX "events_public_status_idx";
  DROP INDEX "_events_v_version_version_public_status_idx";
  ALTER TABLE "events" DROP COLUMN "public_status";
  ALTER TABLE "_events_v" DROP COLUMN "version_public_status";
  DROP TYPE "public"."enum_events_public_status";`)
}
