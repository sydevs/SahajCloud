import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * Move a service's three server-written records into one `systemMeta` column (#1446).
 *
 * ⚠ **A namespace is left out where its column is null, never written as a JSON null.** Each
 * namespace schema is an object, so Payload's validator would refuse the row on its next save —
 * and `jsonb_strip_nulls` is no answer either: it recurses, and would drop the `verified: null`
 * that a stopped page's record is required to carry.
 *
 * The down migration is lossless: a namespace is its own column again, and an absent one answers
 * SQL NULL through the arrow.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "clients" ADD COLUMN "system_meta" jsonb;`)

  await db.execute(sql`
   UPDATE "clients" SET "system_meta" =
     CASE WHEN "canonical_pages" IS NULL THEN '{}'::jsonb
          ELSE jsonb_build_object('pages', "canonical_pages") END
     || CASE WHEN "embed_metadata" IS NULL THEN '{}'::jsonb
             ELSE jsonb_build_object('embedMetadata', "embed_metadata") END
     || CASE WHEN "nominated_pages" IS NULL THEN '{}'::jsonb
             ELSE jsonb_build_object('nominatedPages', "nominated_pages") END
   WHERE "canonical_pages" IS NOT NULL
      OR "embed_metadata" IS NOT NULL
      OR "nominated_pages" IS NOT NULL;`)

  await db.execute(sql`
   ALTER TABLE "clients" DROP COLUMN "canonical_pages";
  ALTER TABLE "clients" DROP COLUMN "embed_metadata";
  ALTER TABLE "clients" DROP COLUMN "nominated_pages";`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "clients" ADD COLUMN "canonical_pages" jsonb;
  ALTER TABLE "clients" ADD COLUMN "embed_metadata" jsonb;
  ALTER TABLE "clients" ADD COLUMN "nominated_pages" jsonb;`)

  await db.execute(sql`
   UPDATE "clients"
   SET "canonical_pages" = "system_meta" -> 'pages',
       "embed_metadata" = "system_meta" -> 'embedMetadata',
       "nominated_pages" = "system_meta" -> 'nominatedPages'
   WHERE "system_meta" IS NOT NULL;`)

  await db.execute(sql`
   ALTER TABLE "clients" DROP COLUMN "system_meta";`)
}
