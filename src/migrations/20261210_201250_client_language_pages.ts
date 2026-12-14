import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "clients" ADD COLUMN "canonical_pages" jsonb;
  ALTER TABLE "clients" ADD COLUMN "site_language_pages" jsonb;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "clients" DROP COLUMN "canonical_pages";
  ALTER TABLE "clients" DROP COLUMN "site_language_pages";`)
}
