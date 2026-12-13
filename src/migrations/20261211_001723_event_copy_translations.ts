import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Moves an event's title, description, website, venue name and room into
 * translation rows, one per language (`translatableFieldsPlugin`). Each stored
 * value becomes the row of the class's first listed language, except a class
 * listing Kannada first and English too, whose copy is English. The English
 * `label` the admin lists by starts as the stored title; every save restamps it.
 *
 * A class with no stored title is the documented default, and `label` is
 * `useAsTitle`, the admin list sort key and `regionSeo`'s sort — so a copied
 * title alone leaves most classes unnameable. The venue name, else the region
 * name, stands in for the composed auto-title, which reads templates from a
 * global no migration can reach: `scripts/clean-event-auto-titles.ts` writes
 * the real one. Queueing `refreshEventLabels` here instead is not open to this
 * migration, which adds that task slug to an enum in the same transaction.
 *
 * The down migration keeps the first row of each field.
 */

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TYPE "public"."enum_payload_jobs_log_task_slug" ADD VALUE 'refreshEventLabels' BEFORE 'screenSubmission';
  ALTER TYPE "public"."enum_payload_jobs_task_slug" ADD VALUE 'refreshEventLabels' BEFORE 'screenSubmission';
  CREATE TABLE "events_title_translations" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"language" varchar,
  	"value" varchar
  );
  
  CREATE TABLE "events_description_translations" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"language" varchar,
  	"value" jsonb
  );
  
  CREATE TABLE "events_website_translations" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"language" varchar,
  	"value" varchar
  );
  
  CREATE TABLE "events_address_venue_name_translations" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"language" varchar,
  	"value" varchar
  );
  
  CREATE TABLE "events_address_room_translations" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"language" varchar,
  	"value" varchar
  );
  
  CREATE TABLE "_events_v_version_title_translations" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"language" varchar,
  	"value" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_events_v_version_description_translations" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"language" varchar,
  	"value" jsonb,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_events_v_version_website_translations" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"language" varchar,
  	"value" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_events_v_version_address_venue_name_translations" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"language" varchar,
  	"value" varchar,
  	"_uuid" varchar
  );
  
  CREATE TABLE "_events_v_version_address_room_translations" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"language" varchar,
  	"value" varchar,
  	"_uuid" varchar
  );
  
  ALTER TABLE "events" ADD COLUMN "label" varchar;
  ALTER TABLE "_events_v" ADD COLUMN "version_label" varchar;
  ALTER TABLE "events_title_translations" ADD CONSTRAINT "events_title_translations_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "events_description_translations" ADD CONSTRAINT "events_description_translations_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "events_website_translations" ADD CONSTRAINT "events_website_translations_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "events_address_venue_name_translations" ADD CONSTRAINT "events_address_venue_name_translations_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "events_address_room_translations" ADD CONSTRAINT "events_address_room_translations_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_events_v_version_title_translations" ADD CONSTRAINT "_events_v_version_title_translations_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_events_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_events_v_version_description_translations" ADD CONSTRAINT "_events_v_version_description_translations_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_events_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_events_v_version_website_translations" ADD CONSTRAINT "_events_v_version_website_translations_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_events_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_events_v_version_address_venue_name_translations" ADD CONSTRAINT "_events_v_version_address_venue_name_translations_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_events_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_events_v_version_address_room_translations" ADD CONSTRAINT "_events_v_version_address_room_translations_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."_events_v"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "events_title_translations_order_idx" ON "events_title_translations" USING btree ("_order");
  CREATE INDEX "events_title_translations_parent_id_idx" ON "events_title_translations" USING btree ("_parent_id");
  CREATE INDEX "events_description_translations_order_idx" ON "events_description_translations" USING btree ("_order");
  CREATE INDEX "events_description_translations_parent_id_idx" ON "events_description_translations" USING btree ("_parent_id");
  CREATE INDEX "events_website_translations_order_idx" ON "events_website_translations" USING btree ("_order");
  CREATE INDEX "events_website_translations_parent_id_idx" ON "events_website_translations" USING btree ("_parent_id");
  CREATE INDEX "events_address_venue_name_translations_order_idx" ON "events_address_venue_name_translations" USING btree ("_order");
  CREATE INDEX "events_address_venue_name_translations_parent_id_idx" ON "events_address_venue_name_translations" USING btree ("_parent_id");
  CREATE INDEX "events_address_room_translations_order_idx" ON "events_address_room_translations" USING btree ("_order");
  CREATE INDEX "events_address_room_translations_parent_id_idx" ON "events_address_room_translations" USING btree ("_parent_id");
  CREATE INDEX "_events_v_version_title_translations_order_idx" ON "_events_v_version_title_translations" USING btree ("_order");
  CREATE INDEX "_events_v_version_title_translations_parent_id_idx" ON "_events_v_version_title_translations" USING btree ("_parent_id");
  CREATE INDEX "_events_v_version_description_translations_order_idx" ON "_events_v_version_description_translations" USING btree ("_order");
  CREATE INDEX "_events_v_version_description_translations_parent_id_idx" ON "_events_v_version_description_translations" USING btree ("_parent_id");
  CREATE INDEX "_events_v_version_website_translations_order_idx" ON "_events_v_version_website_translations" USING btree ("_order");
  CREATE INDEX "_events_v_version_website_translations_parent_id_idx" ON "_events_v_version_website_translations" USING btree ("_parent_id");
  CREATE INDEX "_events_v_version_address_venue_name_translations_order_idx" ON "_events_v_version_address_venue_name_translations" USING btree ("_order");
  CREATE INDEX "_events_v_version_address_venue_name_translations_parent_id_idx" ON "_events_v_version_address_venue_name_translations" USING btree ("_parent_id");
  CREATE INDEX "_events_v_version_address_room_translations_order_idx" ON "_events_v_version_address_room_translations" USING btree ("_order");
  CREATE INDEX "_events_v_version_address_room_translations_parent_id_idx" ON "_events_v_version_address_room_translations" USING btree ("_parent_id");
  CREATE INDEX "events_label_idx" ON "events" USING btree ("label");
  CREATE INDEX "_events_v_version_version_label_idx" ON "_events_v" USING btree ("version_label");
  INSERT INTO "events_title_translations" ("_order", "_parent_id", "id", "language", "value")
    SELECT 1, e."id", substr(md5(random()::text || clock_timestamp()::text), 1, 24), COALESCE((SELECT CASE WHEN l."value"::text = 'kn' AND EXISTS (SELECT 1 FROM "events_languages" x WHERE x."parent_id" = e."id" AND x."value"::text = 'en') THEN 'en' ELSE l."value"::text END FROM "events_languages" l WHERE l."parent_id" = e."id" ORDER BY l."order" LIMIT 1), 'en'), e."title"
    FROM "events" e WHERE e."title" IS NOT NULL AND btrim(e."title") <> '';
  INSERT INTO "events_description_translations" ("_order", "_parent_id", "id", "language", "value")
    SELECT 1, e."id", substr(md5(random()::text || clock_timestamp()::text), 1, 24), COALESCE((SELECT CASE WHEN l."value"::text = 'kn' AND EXISTS (SELECT 1 FROM "events_languages" x WHERE x."parent_id" = e."id" AND x."value"::text = 'en') THEN 'en' ELSE l."value"::text END FROM "events_languages" l WHERE l."parent_id" = e."id" ORDER BY l."order" LIMIT 1), 'en'), e."description"
    FROM "events" e WHERE e."description" IS NOT NULL;
  INSERT INTO "events_website_translations" ("_order", "_parent_id", "id", "language", "value")
    SELECT 1, e."id", substr(md5(random()::text || clock_timestamp()::text), 1, 24), COALESCE((SELECT CASE WHEN l."value"::text = 'kn' AND EXISTS (SELECT 1 FROM "events_languages" x WHERE x."parent_id" = e."id" AND x."value"::text = 'en') THEN 'en' ELSE l."value"::text END FROM "events_languages" l WHERE l."parent_id" = e."id" ORDER BY l."order" LIMIT 1), 'en'), e."website"
    FROM "events" e WHERE e."website" IS NOT NULL AND btrim(e."website") <> '';
  INSERT INTO "events_address_venue_name_translations" ("_order", "_parent_id", "id", "language", "value")
    SELECT 1, e."id", substr(md5(random()::text || clock_timestamp()::text), 1, 24), COALESCE((SELECT CASE WHEN l."value"::text = 'kn' AND EXISTS (SELECT 1 FROM "events_languages" x WHERE x."parent_id" = e."id" AND x."value"::text = 'en') THEN 'en' ELSE l."value"::text END FROM "events_languages" l WHERE l."parent_id" = e."id" ORDER BY l."order" LIMIT 1), 'en'), e."address_venue_name"
    FROM "events" e WHERE e."address_venue_name" IS NOT NULL AND btrim(e."address_venue_name") <> '';
  INSERT INTO "events_address_room_translations" ("_order", "_parent_id", "id", "language", "value")
    SELECT 1, e."id", substr(md5(random()::text || clock_timestamp()::text), 1, 24), COALESCE((SELECT CASE WHEN l."value"::text = 'kn' AND EXISTS (SELECT 1 FROM "events_languages" x WHERE x."parent_id" = e."id" AND x."value"::text = 'en') THEN 'en' ELSE l."value"::text END FROM "events_languages" l WHERE l."parent_id" = e."id" ORDER BY l."order" LIMIT 1), 'en'), e."address_room"
    FROM "events" e WHERE e."address_room" IS NOT NULL AND btrim(e."address_room") <> '';
  INSERT INTO "_events_v_version_title_translations" ("_order", "_parent_id", "language", "value", "_uuid")
    SELECT 1, v."id", COALESCE((SELECT CASE WHEN l."value"::text = 'kn' AND EXISTS (SELECT 1 FROM "_events_v_version_languages" x WHERE x."parent_id" = v."id" AND x."value"::text = 'en') THEN 'en' ELSE l."value"::text END FROM "_events_v_version_languages" l WHERE l."parent_id" = v."id" ORDER BY l."order" LIMIT 1), 'en'), v."version_title", substr(md5(random()::text || clock_timestamp()::text), 1, 24)
    FROM "_events_v" v WHERE v."version_title" IS NOT NULL AND btrim(v."version_title") <> '';
  INSERT INTO "_events_v_version_description_translations" ("_order", "_parent_id", "language", "value", "_uuid")
    SELECT 1, v."id", COALESCE((SELECT CASE WHEN l."value"::text = 'kn' AND EXISTS (SELECT 1 FROM "_events_v_version_languages" x WHERE x."parent_id" = v."id" AND x."value"::text = 'en') THEN 'en' ELSE l."value"::text END FROM "_events_v_version_languages" l WHERE l."parent_id" = v."id" ORDER BY l."order" LIMIT 1), 'en'), v."version_description", substr(md5(random()::text || clock_timestamp()::text), 1, 24)
    FROM "_events_v" v WHERE v."version_description" IS NOT NULL;
  INSERT INTO "_events_v_version_website_translations" ("_order", "_parent_id", "language", "value", "_uuid")
    SELECT 1, v."id", COALESCE((SELECT CASE WHEN l."value"::text = 'kn' AND EXISTS (SELECT 1 FROM "_events_v_version_languages" x WHERE x."parent_id" = v."id" AND x."value"::text = 'en') THEN 'en' ELSE l."value"::text END FROM "_events_v_version_languages" l WHERE l."parent_id" = v."id" ORDER BY l."order" LIMIT 1), 'en'), v."version_website", substr(md5(random()::text || clock_timestamp()::text), 1, 24)
    FROM "_events_v" v WHERE v."version_website" IS NOT NULL AND btrim(v."version_website") <> '';
  INSERT INTO "_events_v_version_address_venue_name_translations" ("_order", "_parent_id", "language", "value", "_uuid")
    SELECT 1, v."id", COALESCE((SELECT CASE WHEN l."value"::text = 'kn' AND EXISTS (SELECT 1 FROM "_events_v_version_languages" x WHERE x."parent_id" = v."id" AND x."value"::text = 'en') THEN 'en' ELSE l."value"::text END FROM "_events_v_version_languages" l WHERE l."parent_id" = v."id" ORDER BY l."order" LIMIT 1), 'en'), v."version_address_venue_name", substr(md5(random()::text || clock_timestamp()::text), 1, 24)
    FROM "_events_v" v WHERE v."version_address_venue_name" IS NOT NULL AND btrim(v."version_address_venue_name") <> '';
  INSERT INTO "_events_v_version_address_room_translations" ("_order", "_parent_id", "language", "value", "_uuid")
    SELECT 1, v."id", COALESCE((SELECT CASE WHEN l."value"::text = 'kn' AND EXISTS (SELECT 1 FROM "_events_v_version_languages" x WHERE x."parent_id" = v."id" AND x."value"::text = 'en') THEN 'en' ELSE l."value"::text END FROM "_events_v_version_languages" l WHERE l."parent_id" = v."id" ORDER BY l."order" LIMIT 1), 'en'), v."version_address_room", substr(md5(random()::text || clock_timestamp()::text), 1, 24)
    FROM "_events_v" v WHERE v."version_address_room" IS NOT NULL AND btrim(v."version_address_room") <> '';
  UPDATE "events" SET "label" = "title";
  UPDATE "_events_v" SET "version_label" = "version_title";
  UPDATE "events" e SET "label" = v."value"
    FROM "events_address_venue_name_translations" v
    WHERE v."_parent_id" = e."id" AND v."value" IS NOT NULL AND btrim(v."value") <> ''
      AND (e."label" IS NULL OR btrim(e."label") = '');
  UPDATE "events" e SET "label" = r."name"
    FROM "regions" r
    WHERE r."id" = e."region_id" AND r."name" IS NOT NULL AND btrim(r."name") <> ''
      AND (e."label" IS NULL OR btrim(e."label") = '');
  UPDATE "_events_v" v SET "version_label" = n."value"
    FROM "_events_v_version_address_venue_name_translations" n
    WHERE n."_parent_id" = v."id" AND n."value" IS NOT NULL AND btrim(n."value") <> ''
      AND (v."version_label" IS NULL OR btrim(v."version_label") = '');
  UPDATE "_events_v" v SET "version_label" = r."name"
    FROM "regions" r
    WHERE r."id" = v."version_region_id" AND r."name" IS NOT NULL AND btrim(r."name") <> ''
      AND (v."version_label" IS NULL OR btrim(v."version_label") = '');
  ALTER TABLE "events" DROP COLUMN "title";
  ALTER TABLE "events" DROP COLUMN "description";
  ALTER TABLE "events" DROP COLUMN "website";
  ALTER TABLE "events" DROP COLUMN "address_venue_name";
  ALTER TABLE "events" DROP COLUMN "address_room";
  ALTER TABLE "_events_v" DROP COLUMN "version_title";
  ALTER TABLE "_events_v" DROP COLUMN "version_description";
  ALTER TABLE "_events_v" DROP COLUMN "version_website";
  ALTER TABLE "_events_v" DROP COLUMN "version_address_venue_name";
  ALTER TABLE "_events_v" DROP COLUMN "version_address_room";`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "events" ADD COLUMN "title" varchar;
  ALTER TABLE "events" ADD COLUMN "description" jsonb;
  ALTER TABLE "events" ADD COLUMN "website" varchar;
  ALTER TABLE "events" ADD COLUMN "address_venue_name" varchar;
  ALTER TABLE "events" ADD COLUMN "address_room" varchar;
  ALTER TABLE "_events_v" ADD COLUMN "version_title" varchar;
  ALTER TABLE "_events_v" ADD COLUMN "version_description" jsonb;
  ALTER TABLE "_events_v" ADD COLUMN "version_website" varchar;
  ALTER TABLE "_events_v" ADD COLUMN "version_address_venue_name" varchar;
  ALTER TABLE "_events_v" ADD COLUMN "version_address_room" varchar;
  UPDATE "events" e SET "title" = t."value" FROM "events_title_translations" t WHERE t."_parent_id" = e."id" AND t."_order" = (SELECT min(m."_order") FROM "events_title_translations" m WHERE m."_parent_id" = e."id");
  UPDATE "_events_v" v SET "version_title" = t."value" FROM "_events_v_version_title_translations" t WHERE t."_parent_id" = v."id" AND t."_order" = (SELECT min(m."_order") FROM "_events_v_version_title_translations" m WHERE m."_parent_id" = v."id");
  UPDATE "events" e SET "description" = t."value" FROM "events_description_translations" t WHERE t."_parent_id" = e."id" AND t."_order" = (SELECT min(m."_order") FROM "events_description_translations" m WHERE m."_parent_id" = e."id");
  UPDATE "_events_v" v SET "version_description" = t."value" FROM "_events_v_version_description_translations" t WHERE t."_parent_id" = v."id" AND t."_order" = (SELECT min(m."_order") FROM "_events_v_version_description_translations" m WHERE m."_parent_id" = v."id");
  UPDATE "events" e SET "website" = t."value" FROM "events_website_translations" t WHERE t."_parent_id" = e."id" AND t."_order" = (SELECT min(m."_order") FROM "events_website_translations" m WHERE m."_parent_id" = e."id");
  UPDATE "_events_v" v SET "version_website" = t."value" FROM "_events_v_version_website_translations" t WHERE t."_parent_id" = v."id" AND t."_order" = (SELECT min(m."_order") FROM "_events_v_version_website_translations" m WHERE m."_parent_id" = v."id");
  UPDATE "events" e SET "address_venue_name" = t."value" FROM "events_address_venue_name_translations" t WHERE t."_parent_id" = e."id" AND t."_order" = (SELECT min(m."_order") FROM "events_address_venue_name_translations" m WHERE m."_parent_id" = e."id");
  UPDATE "_events_v" v SET "version_address_venue_name" = t."value" FROM "_events_v_version_address_venue_name_translations" t WHERE t."_parent_id" = v."id" AND t."_order" = (SELECT min(m."_order") FROM "_events_v_version_address_venue_name_translations" m WHERE m."_parent_id" = v."id");
  UPDATE "events" e SET "address_room" = t."value" FROM "events_address_room_translations" t WHERE t."_parent_id" = e."id" AND t."_order" = (SELECT min(m."_order") FROM "events_address_room_translations" m WHERE m."_parent_id" = e."id");
  UPDATE "_events_v" v SET "version_address_room" = t."value" FROM "_events_v_version_address_room_translations" t WHERE t."_parent_id" = v."id" AND t."_order" = (SELECT min(m."_order") FROM "_events_v_version_address_room_translations" m WHERE m."_parent_id" = v."id");
  UPDATE "events" SET "title" = "label" WHERE "title" IS NULL;
  UPDATE "_events_v" SET "version_title" = "version_label" WHERE "version_title" IS NULL;
  DELETE FROM "payload_jobs_log" WHERE "task_slug" = 'refreshEventLabels';
  DELETE FROM "payload_jobs" WHERE "task_slug" = 'refreshEventLabels';
  ALTER TABLE "events_title_translations" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "events_description_translations" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "events_website_translations" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "events_address_venue_name_translations" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "events_address_room_translations" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "_events_v_version_title_translations" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "_events_v_version_description_translations" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "_events_v_version_website_translations" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "_events_v_version_address_venue_name_translations" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "_events_v_version_address_room_translations" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "events_title_translations" CASCADE;
  DROP TABLE "events_description_translations" CASCADE;
  DROP TABLE "events_website_translations" CASCADE;
  DROP TABLE "events_address_venue_name_translations" CASCADE;
  DROP TABLE "events_address_room_translations" CASCADE;
  DROP TABLE "_events_v_version_title_translations" CASCADE;
  DROP TABLE "_events_v_version_description_translations" CASCADE;
  DROP TABLE "_events_v_version_website_translations" CASCADE;
  DROP TABLE "_events_v_version_address_venue_name_translations" CASCADE;
  DROP TABLE "_events_v_version_address_room_translations" CASCADE;
  ALTER TABLE "payload_jobs_log" ALTER COLUMN "task_slug" SET DATA TYPE text;
  DROP TYPE "public"."enum_payload_jobs_log_task_slug";
  CREATE TYPE "public"."enum_payload_jobs_log_task_slug" AS ENUM('inline', 'recordAtlasSnapshot', 'checkCachePurge', 'cleanupOrphanedMedia', 'deliverSubmission', 'expireEvents', 'localizeEventAddress', 'pruneTranslations', 'recoverLostJobs', 'screenSubmission', 'sendPostEventFollowUps', 'sendDigests', 'sendSessionReminders', 'cleanupCollections', 'syncLectureMetadata', 'transcribeMeditation', 'verifyEmbeds', 'importEvents', 'resetUsage', 'sendInvitations', 'schedulePublish');
  ALTER TABLE "payload_jobs_log" ALTER COLUMN "task_slug" SET DATA TYPE "public"."enum_payload_jobs_log_task_slug" USING "task_slug"::"public"."enum_payload_jobs_log_task_slug";
  ALTER TABLE "payload_jobs" ALTER COLUMN "task_slug" SET DATA TYPE text;
  DROP TYPE "public"."enum_payload_jobs_task_slug";
  CREATE TYPE "public"."enum_payload_jobs_task_slug" AS ENUM('inline', 'recordAtlasSnapshot', 'checkCachePurge', 'cleanupOrphanedMedia', 'deliverSubmission', 'expireEvents', 'localizeEventAddress', 'pruneTranslations', 'recoverLostJobs', 'screenSubmission', 'sendPostEventFollowUps', 'sendDigests', 'sendSessionReminders', 'cleanupCollections', 'syncLectureMetadata', 'transcribeMeditation', 'verifyEmbeds', 'importEvents', 'resetUsage', 'sendInvitations', 'schedulePublish');
  ALTER TABLE "payload_jobs" ALTER COLUMN "task_slug" SET DATA TYPE "public"."enum_payload_jobs_task_slug" USING "task_slug"::"public"."enum_payload_jobs_task_slug";
  DROP INDEX "events_label_idx";
  DROP INDEX "_events_v_version_version_label_idx";
  ALTER TABLE "events" DROP COLUMN "label";
  ALTER TABLE "_events_v" DROP COLUMN "version_label";`)
}
