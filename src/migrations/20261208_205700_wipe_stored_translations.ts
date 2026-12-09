import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Empties every stored translation of the three translations globals, in every
 * locale and every version row, now that code supplies each key's copy: its
 * English as the schema's `default`, every other locale as a committed machine
 * translation (`src/lib/translations/AGENTS.md`). What an editor types from
 * here on is stored as an override of that.
 *
 * Read off production before writing this (2026-12-08): English `emails`,
 * `event.auto_title` and `event.recurrence` matched the schema's defaults key
 * for key, and the nine other locales held English copies of them, so nothing
 * an editor wrote is lost. The rest was seeded copy, which the machine
 * translations replace.
 *
 * Also offers the atlas in the sixteen languages its listed classes are held
 * in — a gate `availableLocales` now opens on machine coverage alone — and
 * drops the boot reconcile's records from `payload_kv`.
 *
 * Irreversible: `down` restores none of it. It only takes back the `kn` and
 * `fi` it offered, which the previous migration's `down` drops from the enum.
 */

const TABLES = [
  'sy_atlas_translations_locales',
  '_sy_atlas_translations_v_locales',
  'wm_web_translations_locales',
  '_wm_web_translations_v_locales',
  'wm_app_translations_locales',
  '_wm_app_translations_v_locales',
]

/** Every column holding copy: all a translations global stores per locale is jsonb. */
const KEPT = ['review', 'version_review']

const ATLAS_LOCALES = [
  'en',
  'pt-BR',
  'kn',
  'fr',
  'de',
  'ru',
  'it',
  'cs',
  'bg',
  'es',
  'nl',
  'hu',
  'uk',
  'el',
  'pl',
  'fi',
]

export async function up({ db }: MigrateUpArgs): Promise<void> {
  for (const table of TABLES) {
    const { rows } = await db.execute(sql`
      SELECT column_name FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = ${table} AND data_type = 'jsonb'`)
    const columns = (rows as { column_name: string }[])
      .map((row) => row.column_name)
      .filter((column) => !KEPT.includes(column))
    if (columns.length === 0) continue
    await db.execute(sql`
      UPDATE ${sql.identifier(table)} SET ${sql.join(
        columns.map((column) => sql`${sql.identifier(column)} = NULL`),
        sql`, `,
      )}`)
  }

  await db.execute(sql`DELETE FROM "payload_kv" WHERE "key" LIKE 'translations:archive:%'`)

  await db.execute(sql`DELETE FROM "sy_atlas_config_available_locales"`)
  await db.execute(sql`
    INSERT INTO "sy_atlas_config_available_locales" ("order", "parent_id", "value")
      SELECT locale.ordinality, config.id, locale.value::"enum_sy_atlas_config_available_locales"
        FROM (SELECT "id" FROM "sy_atlas_config" ORDER BY "id" LIMIT 1) config,
          unnest(${sql.raw(`ARRAY[${ATLAS_LOCALES.map((l) => `'${l}'`).join(', ')}]`)}::text[])
            WITH ORDINALITY AS locale(value, ordinality)`)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DELETE FROM "sy_atlas_config_available_locales" WHERE "value" IN ('kn', 'fi')`)
}
