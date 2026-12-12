import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Moves an event's street and town into per-locale rows. Every locale starts
 * with the stored value, because the admin reads a localized field without
 * fallback; the address backfill then names each locale from Mapbox.
 */
export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_payload_jobs_log_task_slug" ADD VALUE 'localizeEventAddress' BEFORE 'pruneTranslations';
  ALTER TYPE "public"."enum_payload_jobs_task_slug" ADD VALUE 'localizeEventAddress' BEFORE 'pruneTranslations';
  CREATE TABLE "events_locales" (
  	"address_street" varchar,
  	"address_city" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  CREATE TABLE "_events_v_locales" (
  	"version_address_street" varchar,
  	"version_address_city" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  ALTER TABLE "events_locales" ADD CONSTRAINT "events_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_events_v_locales" ADD CONSTRAINT "_events_v_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_events_v"("id") ON DELETE cascade ON UPDATE no action;
  CREATE UNIQUE INDEX "events_locales_locale_parent_id_unique" ON "events_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "events_locales_parent_id_idx" ON "events_locales" USING btree ("_parent_id");
  CREATE UNIQUE INDEX "_events_v_locales_locale_parent_id_unique" ON "_events_v_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "_events_v_locales_parent_id_idx" ON "_events_v_locales" USING btree ("_parent_id");
  INSERT INTO "events_locales" ("address_street", "address_city", "_locale", "_parent_id")
    SELECT e."address_street", e."address_city", l."locale", e."id"
    FROM "events" e
    CROSS JOIN unnest(enum_range(NULL::"_locales")) AS l("locale")
    WHERE e."address_street" IS NOT NULL OR e."address_city" IS NOT NULL;
  INSERT INTO "_events_v_locales" ("version_address_street", "version_address_city", "_locale", "_parent_id")
    SELECT v."version_address_street", v."version_address_city", l."locale", v."id"
    FROM "_events_v" v
    CROSS JOIN unnest(enum_range(NULL::"_locales")) AS l("locale")
    WHERE v."version_address_street" IS NOT NULL OR v."version_address_city" IS NOT NULL;
  ALTER TABLE "events" DROP COLUMN "address_street";
  ALTER TABLE "events" DROP COLUMN "address_city";
  ALTER TABLE "_events_v" DROP COLUMN "version_address_street";
  ALTER TABLE "_events_v" DROP COLUMN "version_address_city";`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "events" ADD COLUMN "address_street" varchar;
  ALTER TABLE "events" ADD COLUMN "address_city" varchar;
  ALTER TABLE "_events_v" ADD COLUMN "version_address_street" varchar;
  ALTER TABLE "_events_v" ADD COLUMN "version_address_city" varchar;
  UPDATE "events" e SET "address_street" = l."address_street", "address_city" = l."address_city"
    FROM "events_locales" l WHERE l."_parent_id" = e."id" AND l."_locale" = 'en';
  UPDATE "_events_v" v SET "version_address_street" = l."version_address_street", "version_address_city" = l."version_address_city"
    FROM "_events_v_locales" l WHERE l."_parent_id" = v."id" AND l."_locale" = 'en';
  DELETE FROM "payload_jobs_log" WHERE "task_slug" = 'localizeEventAddress';
  DELETE FROM "payload_jobs" WHERE "task_slug" = 'localizeEventAddress';
  DROP TABLE "events_locales" CASCADE;
  DROP TABLE "_events_v_locales" CASCADE;
  ALTER TABLE "payload_jobs_log" ALTER COLUMN "task_slug" SET DATA TYPE text;
  DROP TYPE "public"."enum_payload_jobs_log_task_slug";
  CREATE TYPE "public"."enum_payload_jobs_log_task_slug" AS ENUM('inline', 'recordAtlasSnapshot', 'checkCachePurge', 'cleanupOrphanedMedia', 'deliverSubmission', 'expireEvents', 'pruneTranslations', 'recoverLostJobs', 'screenSubmission', 'sendPostEventFollowUps', 'sendDigests', 'sendSessionReminders', 'cleanupCollections', 'syncLectureMetadata', 'transcribeMeditation', 'verifyEmbeds', 'importEvents', 'resetUsage', 'sendInvitations', 'schedulePublish');
  ALTER TABLE "payload_jobs_log" ALTER COLUMN "task_slug" SET DATA TYPE "public"."enum_payload_jobs_log_task_slug" USING "task_slug"::"public"."enum_payload_jobs_log_task_slug";
  ALTER TABLE "payload_jobs" ALTER COLUMN "task_slug" SET DATA TYPE text;
  DROP TYPE "public"."enum_payload_jobs_task_slug";
  CREATE TYPE "public"."enum_payload_jobs_task_slug" AS ENUM('inline', 'recordAtlasSnapshot', 'checkCachePurge', 'cleanupOrphanedMedia', 'deliverSubmission', 'expireEvents', 'pruneTranslations', 'recoverLostJobs', 'screenSubmission', 'sendPostEventFollowUps', 'sendDigests', 'sendSessionReminders', 'cleanupCollections', 'syncLectureMetadata', 'transcribeMeditation', 'verifyEmbeds', 'importEvents', 'resetUsage', 'sendInvitations', 'schedulePublish');
  ALTER TABLE "payload_jobs" ALTER COLUMN "task_slug" SET DATA TYPE "public"."enum_payload_jobs_task_slug" USING "task_slug"::"public"."enum_payload_jobs_task_slug";`)
}
