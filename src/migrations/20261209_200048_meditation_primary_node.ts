import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Generated DDL, then two backfills for rows written before this column existed:
 *
 * - each node's English name, the label the closed node list carried;
 * - each meditation's "primary_node_id", main and version rows alike, from the
 *   weights already stored beside it. The ORDER BY is the argmax
 *   meditationDominantNode computes on every save: highest weight, a tie going to
 *   the node listed first. A frame edit after this recomputes it anyway.
 */

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "subtle_system_nodes_locales" (
  	"name" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  ALTER TABLE "meditations" ADD COLUMN "primary_node_id" integer;
  ALTER TABLE "_meditations_v" ADD COLUMN "version_primary_node_id" integer;
  ALTER TABLE "subtle_system_nodes_locales" ADD CONSTRAINT "subtle_system_nodes_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."subtle_system_nodes"("id") ON DELETE cascade ON UPDATE no action;
  CREATE UNIQUE INDEX "subtle_system_nodes_locales_locale_parent_id_unique" ON "subtle_system_nodes_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "subtle_system_nodes_locales_parent_id_idx" ON "subtle_system_nodes_locales" USING btree ("_parent_id");
  ALTER TABLE "meditations" ADD CONSTRAINT "meditations_primary_node_id_subtle_system_nodes_id_fk" FOREIGN KEY ("primary_node_id") REFERENCES "public"."subtle_system_nodes"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_meditations_v" ADD CONSTRAINT "_meditations_v_version_primary_node_id_subtle_syste_40ef8087_fk" FOREIGN KEY ("version_primary_node_id") REFERENCES "public"."subtle_system_nodes"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "meditations_primary_node_idx" ON "meditations" USING btree ("primary_node_id");
  CREATE INDEX "_meditations_v_version_version_primary_node_idx" ON "_meditations_v" USING btree ("version_primary_node_id");`)

  await db.execute(sql`
  INSERT INTO "subtle_system_nodes_locales" ("name", "_locale", "_parent_id")
  SELECT v.label, 'en', n."id"
    FROM "subtle_system_nodes" AS n
    JOIN (VALUES
      ('mooladhara', 'Mooladhara'), ('swadhistan', 'Swadhistan'), ('nabhi', 'Nabhi'),
      ('void', 'Void'), ('anahat', 'Anahat'), ('vishuddhi', 'Vishuddhi'),
      ('agnya', 'Agnya'), ('sahasrara', 'Sahasrara'), ('kundalini', 'Kundalini'),
      ('pingala', 'Right Channel'), ('ida', 'Left Channel'), ('sushumna', 'Center Channel')
    ) AS v (slug, label) ON v.slug = n."slug"::text;

  UPDATE "meditations" AS m
     SET "primary_node_id" = (
       SELECT n."id" FROM "subtle_system_nodes" AS n
        WHERE n."slug"::text = (
          SELECT w.key FROM jsonb_each(m."subtle_system_node_weights") AS w
           WHERE jsonb_typeof(w.value) = 'number'
           ORDER BY w.value::numeric DESC, array_position(ARRAY[
             'mooladhara', 'swadhistan', 'nabhi', 'void', 'anahat', 'vishuddhi',
             'agnya', 'sahasrara', 'kundalini', 'pingala', 'ida', 'sushumna'
           ], w.key), w.key COLLATE "C"
           LIMIT 1))
   WHERE jsonb_typeof(m."subtle_system_node_weights") = 'object';

  UPDATE "_meditations_v" AS m
     SET "version_primary_node_id" = (
       SELECT n."id" FROM "subtle_system_nodes" AS n
        WHERE n."slug"::text = (
          SELECT w.key FROM jsonb_each(m."version_subtle_system_node_weights") AS w
           WHERE jsonb_typeof(w.value) = 'number'
           ORDER BY w.value::numeric DESC, array_position(ARRAY[
             'mooladhara', 'swadhistan', 'nabhi', 'void', 'anahat', 'vishuddhi',
             'agnya', 'sahasrara', 'kundalini', 'pingala', 'ida', 'sushumna'
           ], w.key), w.key COLLATE "C"
           LIMIT 1))
   WHERE jsonb_typeof(m."version_subtle_system_node_weights") = 'object';`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "subtle_system_nodes_locales" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "subtle_system_nodes_locales" CASCADE;
  ALTER TABLE "meditations" DROP CONSTRAINT "meditations_primary_node_id_subtle_system_nodes_id_fk";
  
  ALTER TABLE "_meditations_v" DROP CONSTRAINT "_meditations_v_version_primary_node_id_subtle_syste_40ef8087_fk";
  
  DROP INDEX "meditations_primary_node_idx";
  DROP INDEX "_meditations_v_version_version_primary_node_idx";
  ALTER TABLE "meditations" DROP COLUMN "primary_node_id";
  ALTER TABLE "_meditations_v" DROP COLUMN "version_primary_node_id";`)
}
