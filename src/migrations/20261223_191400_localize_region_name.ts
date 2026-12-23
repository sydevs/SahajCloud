import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Moves a region's name into per-locale rows. Every locale starts with the stored name,
 * because the admin reads a localized field without fallback and the name is required;
 * the region backfill then names each locale from Mapbox.
 */
export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_payload_jobs_log_task_slug" ADD VALUE 'localizeRegionName' BEFORE 'pruneTranslations';
  ALTER TYPE "public"."enum_payload_jobs_task_slug" ADD VALUE 'localizeRegionName' BEFORE 'pruneTranslations';
  CREATE TABLE "regions_locales" (
  	"name" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  ALTER TABLE "regions_locales" ADD CONSTRAINT "regions_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."regions"("id") ON DELETE cascade ON UPDATE no action;
  CREATE UNIQUE INDEX "regions_locales_locale_parent_id_unique" ON "regions_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "regions_locales_parent_id_idx" ON "regions_locales" USING btree ("_parent_id");
  INSERT INTO "regions_locales" ("name", "_locale", "_parent_id")
    SELECT r."name", l."locale", r."id"
    FROM "regions" r
    CROSS JOIN unnest(enum_range(NULL::"_locales")) AS l("locale")
    WHERE r."name" IS NOT NULL;
  ALTER TABLE "regions" DROP COLUMN "name";`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "regions" ADD COLUMN "name" varchar;
  UPDATE "regions" r SET "name" = l."name"
    FROM "regions_locales" l WHERE l."_parent_id" = r."id" AND l."_locale" = 'en';
  DELETE FROM "payload_jobs_log" WHERE "task_slug" = 'localizeRegionName';
  DELETE FROM "payload_jobs" WHERE "task_slug" = 'localizeRegionName';
  DROP TABLE "regions_locales" CASCADE;
  ALTER TABLE "payload_jobs_log" ALTER COLUMN "task_slug" SET DATA TYPE text;
  DROP TYPE "public"."enum_payload_jobs_log_task_slug";
  CREATE TYPE "public"."enum_payload_jobs_log_task_slug" AS ENUM('inline', 'recordAtlasSnapshot', 'checkCachePurge', 'cleanupOrphanedMedia', 'deliverSubmission', 'expireEvents', 'localizeEventAddress', 'pruneTranslations', 'recoverLostJobs', 'refreshEventLabels', 'screenSubmission', 'sendPostEventFollowUps', 'sendDigests', 'sendSessionReminders', 'cleanupCollections', 'syncLectureMetadata', 'transcribeMeditation', 'verifyEmbeds', 'importEvents', 'resetUsage', 'sendInvitations', 'schedulePublish');
  ALTER TABLE "payload_jobs_log" ALTER COLUMN "task_slug" SET DATA TYPE "public"."enum_payload_jobs_log_task_slug" USING "task_slug"::"public"."enum_payload_jobs_log_task_slug";
  ALTER TABLE "payload_jobs" ALTER COLUMN "task_slug" SET DATA TYPE text;
  DROP TYPE "public"."enum_payload_jobs_task_slug";
  CREATE TYPE "public"."enum_payload_jobs_task_slug" AS ENUM('inline', 'recordAtlasSnapshot', 'checkCachePurge', 'cleanupOrphanedMedia', 'deliverSubmission', 'expireEvents', 'localizeEventAddress', 'pruneTranslations', 'recoverLostJobs', 'refreshEventLabels', 'screenSubmission', 'sendPostEventFollowUps', 'sendDigests', 'sendSessionReminders', 'cleanupCollections', 'syncLectureMetadata', 'transcribeMeditation', 'verifyEmbeds', 'importEvents', 'resetUsage', 'sendInvitations', 'schedulePublish');
  ALTER TABLE "payload_jobs" ALTER COLUMN "task_slug" SET DATA TYPE "public"."enum_payload_jobs_task_slug" USING "task_slug"::"public"."enum_payload_jobs_task_slug";`)
}
