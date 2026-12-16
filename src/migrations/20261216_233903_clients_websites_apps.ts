import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Every client becomes a website or an app. The apps are the two that existed on 2026-12-16, named
 * by id because nothing on the record said which it was. An app owns no region's links.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_clients_type" AS ENUM('website', 'app');
  ALTER TABLE "clients" DROP CONSTRAINT "clients_primary_contact_id_managers_id_fk";
  
  DROP INDEX "clients_primary_contact_idx";
  ALTER TABLE "clients" ADD COLUMN "type" "enum_clients_type";
  UPDATE "clients" SET "type" = CASE WHEN "id" IN (5, 47) THEN 'app'::"enum_clients_type" ELSE 'website'::"enum_clients_type" END;
  UPDATE "clients" SET "canonical_owned" = false WHERE "type" = 'app';
  ALTER TABLE "clients" ALTER COLUMN "type" SET NOT NULL;
  ALTER TABLE "clients" ADD COLUMN "app_report" jsonb;
  ALTER TABLE "clients" DROP COLUMN "primary_contact_id";`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "clients" ADD COLUMN "primary_contact_id" integer;
  ALTER TABLE "clients" ADD CONSTRAINT "clients_primary_contact_id_managers_id_fk" FOREIGN KEY ("primary_contact_id") REFERENCES "public"."managers"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "clients_primary_contact_idx" ON "clients" USING btree ("primary_contact_id");
  ALTER TABLE "clients" DROP COLUMN "type";
  ALTER TABLE "clients" DROP COLUMN "app_report";
  DROP TYPE "public"."enum_clients_type";`)
}
