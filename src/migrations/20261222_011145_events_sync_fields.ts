import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_events_sync_source" AS ENUM('sycenters');
  CREATE TYPE "public"."enum__events_v_version_sync_source" AS ENUM('sycenters');
  ALTER TYPE "public"."enum_payload_jobs_log_task_slug" ADD VALUE 'syncSyCenters' BEFORE 'resetUsage';
  ALTER TYPE "public"."enum_payload_jobs_task_slug" ADD VALUE 'syncSyCenters' BEFORE 'resetUsage';
  ALTER TABLE "events" ADD COLUMN "sync_source" "enum_events_sync_source";
  ALTER TABLE "events" ADD COLUMN "sync_id" varchar;
  ALTER TABLE "_events_v" ADD COLUMN "version_sync_source" "enum__events_v_version_sync_source";
  ALTER TABLE "_events_v" ADD COLUMN "version_sync_id" varchar;
  CREATE INDEX "events_sync_source_idx" ON "events" USING btree ("sync_source");
  CREATE UNIQUE INDEX "syncSource_syncId_idx" ON "events" USING btree ("sync_source","sync_id");
  CREATE INDEX "_events_v_version_version_sync_source_idx" ON "_events_v" USING btree ("version_sync_source");
  CREATE INDEX "version_syncSource_version_syncId_idx" ON "_events_v" USING btree ("version_sync_source","version_sync_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload_jobs_log" ALTER COLUMN "task_slug" SET DATA TYPE text;
  DROP TYPE "public"."enum_payload_jobs_log_task_slug";
  CREATE TYPE "public"."enum_payload_jobs_log_task_slug" AS ENUM('inline', 'recordAtlasSnapshot', 'checkCachePurge', 'cleanupOrphanedMedia', 'deliverSubmission', 'expireEvents', 'localizeEventAddress', 'pruneTranslations', 'recoverLostJobs', 'refreshEventLabels', 'screenSubmission', 'sendPostEventFollowUps', 'sendDigests', 'sendSessionReminders', 'cleanupCollections', 'syncLectureMetadata', 'transcribeMeditation', 'verifyEmbeds', 'importEvents', 'resetUsage', 'sendInvitations', 'schedulePublish');
  ALTER TABLE "payload_jobs_log" ALTER COLUMN "task_slug" SET DATA TYPE "public"."enum_payload_jobs_log_task_slug" USING "task_slug"::"public"."enum_payload_jobs_log_task_slug";
  ALTER TABLE "payload_jobs" ALTER COLUMN "task_slug" SET DATA TYPE text;
  DROP TYPE "public"."enum_payload_jobs_task_slug";
  CREATE TYPE "public"."enum_payload_jobs_task_slug" AS ENUM('inline', 'recordAtlasSnapshot', 'checkCachePurge', 'cleanupOrphanedMedia', 'deliverSubmission', 'expireEvents', 'localizeEventAddress', 'pruneTranslations', 'recoverLostJobs', 'refreshEventLabels', 'screenSubmission', 'sendPostEventFollowUps', 'sendDigests', 'sendSessionReminders', 'cleanupCollections', 'syncLectureMetadata', 'transcribeMeditation', 'verifyEmbeds', 'importEvents', 'resetUsage', 'sendInvitations', 'schedulePublish');
  ALTER TABLE "payload_jobs" ALTER COLUMN "task_slug" SET DATA TYPE "public"."enum_payload_jobs_task_slug" USING "task_slug"::"public"."enum_payload_jobs_task_slug";
  DROP INDEX "events_sync_source_idx";
  DROP INDEX "syncSource_syncId_idx";
  DROP INDEX "_events_v_version_version_sync_source_idx";
  DROP INDEX "version_syncSource_version_syncId_idx";
  ALTER TABLE "events" DROP COLUMN "sync_source";
  ALTER TABLE "events" DROP COLUMN "sync_id";
  ALTER TABLE "_events_v" DROP COLUMN "version_sync_source";
  ALTER TABLE "_events_v" DROP COLUMN "version_sync_id";
  DROP TYPE "public"."enum_events_sync_source";
  DROP TYPE "public"."enum__events_v_version_sync_source";`)
}
