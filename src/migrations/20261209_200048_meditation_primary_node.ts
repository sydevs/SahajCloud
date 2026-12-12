import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Generated DDL, then two backfills for rows written before this column existed:
 *
 * - each node's name in every CMS locale but en-AU: English is the label the
 *   closed node list carried, the rest are machine-written once, here, because
 *   the machine layer covers only the translations globals. Latin scripts keep
 *   the chakra names and translate the three channels. Editors may reword any
 *   of them; a locale added later falls back to English until someone does.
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
  SELECT t.name, v.locale::"_locales", n."id"
    FROM (VALUES
      ('en', ARRAY['Mooladhara', 'Swadhistan', 'Nabhi', 'Void', 'Anahat', 'Vishuddhi', 'Agnya', 'Sahasrara', 'Kundalini', 'Right Channel', 'Left Channel', 'Center Channel']),
      ('es', ARRAY['Mooladhara', 'Swadhistan', 'Nabhi', 'Void', 'Anahat', 'Vishuddhi', 'Agnya', 'Sahasrara', 'Kundalini', 'Canal derecho', 'Canal izquierdo', 'Canal central']),
      ('de', ARRAY['Mooladhara', 'Swadhistan', 'Nabhi', 'Void', 'Anahat', 'Vishuddhi', 'Agnya', 'Sahasrara', 'Kundalini', 'Rechter Kanal', 'Linker Kanal', 'Zentralkanal']),
      ('it', ARRAY['Mooladhara', 'Swadhistan', 'Nabhi', 'Void', 'Anahat', 'Vishuddhi', 'Agnya', 'Sahasrara', 'Kundalini', 'Canale destro', 'Canale sinistro', 'Canale centrale']),
      ('fr', ARRAY['Mooladhara', 'Swadhistan', 'Nabhi', 'Void', 'Anahat', 'Vishuddhi', 'Agnya', 'Sahasrara', 'Kundalini', 'Canal droit', 'Canal gauche', 'Canal central']),
      ('ro', ARRAY['Mooladhara', 'Swadhistan', 'Nabhi', 'Void', 'Anahat', 'Vishuddhi', 'Agnya', 'Sahasrara', 'Kundalini', 'Canalul drept', 'Canalul stâng', 'Canalul central']),
      ('cs', ARRAY['Mooladhara', 'Swadhistan', 'Nabhi', 'Void', 'Anahat', 'Vishuddhi', 'Agnya', 'Sahasrara', 'Kundalini', 'Pravý kanál', 'Levý kanál', 'Střední kanál']),
      ('pl', ARRAY['Mooladhara', 'Swadhistan', 'Nabhi', 'Void', 'Anahat', 'Vishuddhi', 'Agnya', 'Sahasrara', 'Kundalini', 'Prawy kanał', 'Lewy kanał', 'Centralny kanał']),
      ('pt-BR', ARRAY['Mooladhara', 'Swadhistan', 'Nabhi', 'Void', 'Anahat', 'Vishuddhi', 'Agnya', 'Sahasrara', 'Kundalini', 'Canal direito', 'Canal esquerdo', 'Canal central']),
      ('tr', ARRAY['Mooladhara', 'Swadhistan', 'Nabhi', 'Void', 'Anahat', 'Vishuddhi', 'Agnya', 'Sahasrara', 'Kundalini', 'Sağ Kanal', 'Sol Kanal', 'Merkez Kanal']),
      ('hu', ARRAY['Mooladhara', 'Swadhistan', 'Nabhi', 'Void', 'Anahat', 'Vishuddhi', 'Agnya', 'Sahasrara', 'Kundalini', 'Jobb csatorna', 'Bal csatorna', 'Középső csatorna']),
      ('nl', ARRAY['Mooladhara', 'Swadhistan', 'Nabhi', 'Void', 'Anahat', 'Vishuddhi', 'Agnya', 'Sahasrara', 'Kundalini', 'Rechterkanaal', 'Linkerkanaal', 'Centraal kanaal']),
      ('fi', ARRAY['Mooladhara', 'Swadhistan', 'Nabhi', 'Void', 'Anahat', 'Vishuddhi', 'Agnya', 'Sahasrara', 'Kundalini', 'Oikea kanava', 'Vasen kanava', 'Keskikanava']),
      ('ru', ARRAY['Муладхара', 'Свадистан', 'Набхи', 'Войд', 'Анахат', 'Вишуддхи', 'Агнья', 'Сахасрара', 'Кундалини', 'Правый канал', 'Левый канал', 'Центральный канал']),
      ('uk', ARRAY['Муладхара', 'Свадістан', 'Набхі', 'Войд', 'Анахат', 'Вішуддхі', 'Агнья', 'Сахасрара', 'Кундаліні', 'Правий канал', 'Лівий канал', 'Центральний канал']),
      ('bg', ARRAY['Муладхара', 'Свадистан', 'Набхи', 'Войд', 'Анахат', 'Вишуди', 'Агня', 'Сахасрара', 'Кундалини', 'Десен канал', 'Ляв канал', 'Централен канал']),
      ('el', ARRAY['Μουλαντάρα', 'Σβαντιστάν', 'Νάμπι', 'Βόιντ', 'Ανάχατ', 'Βισούντι', 'Άγκνια', 'Σαχασράρα', 'Κουνταλίνι', 'Δεξί κανάλι', 'Αριστερό κανάλι', 'Κεντρικό κανάλι']),
      ('hy', ARRAY['Մուլադհարա', 'Սվադիստան', 'Նաբհի', 'Վոյդ', 'Անահատ', 'Վիշուդհի', 'Ագնյա', 'Սահասրարա', 'Կունդալինի', 'Աջ ալիք', 'Ձախ ալիք', 'Կենտրոնական ալիք']),
      ('fa', ARRAY['مولادارا', 'سوادیستان', 'نابهی', 'وُید', 'آناهات', 'ویشودی', 'آگنیا', 'ساهاسرارا', 'کندالینی', 'کانال راست', 'کانال چپ', 'کانال مرکزی']),
      ('kn', ARRAY['ಮೂಲಾಧಾರ', 'ಸ್ವಾಧಿಷ್ಠಾನ', 'ನಾಭಿ', 'ಭವಸಾಗರ', 'ಅನಾಹತ', 'ವಿಶುದ್ಧಿ', 'ಆಜ್ಞಾ', 'ಸಹಸ್ರಾರ', 'ಕುಂಡಲಿನಿ', 'ಬಲ ನಾಡಿ', 'ಎಡ ನಾಡಿ', 'ಮಧ್ಯ ನಾಡಿ'])
    ) AS v (locale, names)
    CROSS JOIN LATERAL unnest(v.names) WITH ORDINALITY AS t (name, position)
    JOIN "subtle_system_nodes" AS n ON n."slug"::text = (ARRAY[
      'mooladhara', 'swadhistan', 'nabhi', 'void', 'anahat', 'vishuddhi',
      'agnya', 'sahasrara', 'kundalini', 'pingala', 'ida', 'sushumna'
    ])[t.position];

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
