import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Moves the Install tab's saved height into one JSON column, as the CSS value the iframe snippet
 * writes, beside the colour scheme the tab now saves too. The copy is the owner's choice, so no
 * saved height is lost.
 */

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "clients" ADD COLUMN "site_embed" jsonb;
  UPDATE "clients" SET "site_embed" = jsonb_build_object('height', CASE "site_embed_height"
    WHEN 'fixed' THEN '640px' WHEN 'screen' THEN '80vh' ELSE '100vh' END)
    WHERE "site_embed_height" IS NOT NULL;
  ALTER TABLE "clients" DROP COLUMN "site_embed_height";
  DROP TYPE "public"."enum_clients_site_embed_height";`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_clients_site_embed_height" AS ENUM('fixed', 'screen', 'window');
  ALTER TABLE "clients" ADD COLUMN "site_embed_height" "enum_clients_site_embed_height";
  UPDATE "clients" SET "site_embed_height" = (CASE "site_embed"->>'height'
    WHEN '640px' THEN 'fixed' WHEN '100vh' THEN 'window' ELSE 'screen' END)::"enum_clients_site_embed_height"
    WHERE "site_embed" ? 'height';
  ALTER TABLE "clients" DROP COLUMN "site_embed";`)
}
