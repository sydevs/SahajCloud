import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "regions" ADD COLUMN "iso_code" varchar;
  CREATE UNIQUE INDEX "regions_iso_code_idx" ON "regions" USING btree ("iso_code");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP INDEX "regions_iso_code_idx";
  ALTER TABLE "regions" DROP COLUMN "iso_code";`)
}
