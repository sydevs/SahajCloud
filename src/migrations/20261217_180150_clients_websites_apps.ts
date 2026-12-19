import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Every client becomes a website or an app. The apps are the two that existed on 2026-12-16, named
 * by id because nothing on the record said which it was. An app has no site, owns no region's links
 * and keeps no mailing list, so what either held of a website's is cleared rather than left for
 * every reader to ignore (owner decision, 2026-12-17). A primary contact missing from `managers`
 * becomes one, so dropping the column takes nobody's access.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_clients_type" AS ENUM('website', 'app');
  ALTER TYPE "public"."enum_clients_site_track" ADD VALUE 'react-native';
  ALTER TYPE "public"."enum_clients_site_track" ADD VALUE 'swift';
  ALTER TYPE "public"."enum_clients_site_track" ADD VALUE 'kotlin';
  ALTER TYPE "public"."enum_clients_site_track" ADD VALUE 'other-app';
  ALTER TABLE "clients" DROP CONSTRAINT "clients_primary_contact_id_managers_id_fk";
  
  DROP INDEX "clients_primary_contact_idx";
  ALTER TABLE "clients" ADD COLUMN "type" "enum_clients_type";
  UPDATE "clients" SET "type" = CASE WHEN "id" IN (5, 47) THEN 'app'::"enum_clients_type" ELSE 'website'::"enum_clients_type" END;
  UPDATE "clients" SET
    "site_domain" = NULL, "site_page" = NULL, "site_language_pages" = NULL, "site_track" = NULL, "site_embed_height" = NULL,
    "mailing_list_provider" = NULL, "mailing_list_client_id" = NULL, "mailing_list_list_id" = NULL, "mailing_list_api_key" = NULL, "mailing_list_doi_flow_id" = NULL,
    "canonical_owned" = false, "canonical_pages" = NULL, "canonical_next_verify_at" = NULL, "embed_metadata" = NULL
    WHERE "type" = 'app';
  ALTER TABLE "clients" ALTER COLUMN "type" SET NOT NULL;
  INSERT INTO "clients_rels" ("order", "parent_id", "path", "managers_id")
    SELECT COALESCE((SELECT max(r."order") FROM "clients_rels" r WHERE r."parent_id" = c."id" AND r."path" = 'managers'), 0) + 1,
      c."id", 'managers', c."primary_contact_id"
    FROM "clients" c
    WHERE c."primary_contact_id" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "clients_rels" r
      WHERE r."parent_id" = c."id" AND r."path" = 'managers' AND r."managers_id" = c."primary_contact_id");
  ALTER TABLE "clients" DROP COLUMN "primary_contact_id";`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   UPDATE "clients" SET "site_track" = NULL WHERE "site_track" IN ('react-native', 'swift', 'kotlin', 'other-app');
  ALTER TABLE "clients" ALTER COLUMN "site_track" SET DATA TYPE text;
  DROP TYPE "public"."enum_clients_site_track";
  CREATE TYPE "public"."enum_clients_site_track" AS ENUM('custom', 'wp-selfhosted', 'wp-com', 'wix', 'squarespace', 'iframe');
  ALTER TABLE "clients" ALTER COLUMN "site_track" SET DATA TYPE "public"."enum_clients_site_track" USING "site_track"::"public"."enum_clients_site_track";
  ALTER TABLE "clients" ADD COLUMN "primary_contact_id" integer;
  ALTER TABLE "clients" ADD CONSTRAINT "clients_primary_contact_id_managers_id_fk" FOREIGN KEY ("primary_contact_id") REFERENCES "public"."managers"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "clients_primary_contact_idx" ON "clients" USING btree ("primary_contact_id");
  ALTER TABLE "clients" DROP COLUMN "type";
  DROP TYPE "public"."enum_clients_type";`)
}
