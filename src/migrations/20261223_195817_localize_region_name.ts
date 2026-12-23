import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Moves a region's name into per-locale rows. Every locale starts with the stored name,
 * because the admin reads a localized field without fallback and the name is required;
 * `scripts/localize-region-names.ts` then names each locale from Mapbox.
 */
export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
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
  DROP TABLE "regions_locales" CASCADE;`)
}
