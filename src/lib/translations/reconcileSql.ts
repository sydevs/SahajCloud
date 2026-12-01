/**
 * The jsonb reads and writes the boot reconciliation is made of, over both
 * tables a localized global's leaf group lives in.
 *
 * ⚠ **Deliberately not `@/lib/migrations/englishKeyBackfill`**, which carries
 * the same four statements. Nothing outside `src/migrations/` may import that
 * folder (`src/AGENTS.md`): a migration is frozen when it merges, so its
 * helpers are frozen too, and a boot-time reader sharing them would be unable
 * to change either. The guards are what must stay identical, and
 * `tests/unit/translations-reconcile-sql.spec.ts` pins them against that
 * module's.
 *
 * The guards, in one place because every statement here needs them:
 *
 * - `jsonb_typeof(col) = 'object'` keeps a scalar or array column out. `-` on a
 *   scalar raises `cannot delete from scalar`, which would abort the boot; `||`
 *   on one builds an array and voids the whole group.
 * - `? key` does **not** stand in for that test: it is true for a string scalar
 *   equal to the key and for an array holding one (`src/globals/AGENTS.md`).
 * - The versions' copy of a column is prefixed `version_`, and only the
 *   `latest` row matters — a global's own update loads the document it is about
 *   to change from that row, so a key left there returns on the next save.
 */

import { sql } from '@payloadcms/db-postgres/drizzle'

/** One statement's worth of Drizzle. */
export interface Executor {
  execute: (query: ReturnType<typeof sql>) => Promise<unknown>
}

/** Both rows a key has to reach, for one leaf group's column. */
export interface ColumnTarget {
  table: string
  column: string
  latestOnly: ReturnType<typeof sql>
}

export function columnTargets(schema: string, base: string, column: string): ColumnTarget[] {
  return [
    { table: `${schema}."${base}_locales"`, column, latestOnly: sql`` },
    {
      table: `${schema}."_${base}_v_locales"`,
      column: `version_${column}`,
      latestOnly: sql.raw(
        `AND "_parent_id" IN (SELECT "id" FROM ${schema}."_${base}_v" WHERE "latest")`,
      ),
    },
  ]
}

/** One locale's stored copy of a leaf group. */
export interface StoredGroup {
  locale: string
  values: Record<string, string>
}

/**
 * Every locale's stored copy of one leaf group, from the live table.
 *
 * The live table alone: the sweep and the rewording both decide from what an
 * editor sees, and the version rows are written to match rather than read.
 *
 * ⚠ **A NULL column reads as `{}`, and must.** A locale that has never been
 * saved holds NULL there, and that locale is exactly the one a restore or an
 * addition has to reach — filtering it out would leave it the only locale the
 * reconciliation never fills.
 */
export async function readGroup(executor: Executor, target: ColumnTarget): Promise<StoredGroup[]> {
  const col = sql.raw(`"${target.column}"`)
  const stored = sql`coalesce(${col}, '{}'::jsonb)`
  const result = (await executor.execute(sql`
    SELECT "_locale" AS locale, ${stored} AS values
      FROM ${sql.raw(target.table)}
     WHERE jsonb_typeof(${stored}) = 'object'`)) as { rows?: unknown[] } | unknown[]

  const rows = Array.isArray(result) ? result : (result.rows ?? [])
  return rows.flatMap((row) => {
    const record = row as { locale?: unknown; values?: unknown }
    if (typeof record.locale !== 'string') return []
    const values =
      typeof record.values === 'object' && record.values !== null && !Array.isArray(record.values)
        ? (record.values as Record<string, string>)
        : {}
    return [{ locale: record.locale, values }]
  })
}

/**
 * Drops one key from a leaf group, in every locale and every version row.
 *
 * ⚠ **One key per statement, not an array.** Drizzle binds a JS array as a
 * single parameter, so `- ($1)::text[]` arrives as the comma-joined string
 * `a,b` and the query fails outright. A key at a time is also the form
 * `dropEnglishKey` has always used.
 */
export function dropKey(target: ColumnTarget, key: string) {
  const col = sql.raw(`"${target.column}"`)
  return sql`
    UPDATE ${sql.raw(target.table)}
       SET ${col} = ${col} - ${key}::text
     WHERE jsonb_typeof(${col}) = 'object'
       AND ${col} ? ${key}::text`
}

/**
 * Writes one locale's value for one key, where the key is absent or blank.
 *
 * `stored || incoming` — the right operand wins, so this is the statement that
 * replaces a value, and the `WHERE` is what keeps it off a value somebody
 * chose. A restore, a rename and an addition all want that shape.
 */
export function fillKey(target: ColumnTarget, locale: string, key: string, value: string) {
  const col = sql.raw(`"${target.column}"`)
  const stored = sql`coalesce(${col}, '{}'::jsonb)`
  return sql`
    UPDATE ${sql.raw(target.table)}
       SET ${col} = ${stored} || jsonb_build_object(${key}::text, ${value}::text)
     WHERE "_locale" = ${locale}
       AND jsonb_typeof(${stored}) = 'object'
       AND coalesce(${stored} ->> ${key}::text, '') = ''
       ${target.latestOnly}`
}

/**
 * Replaces English's value for one key, but only where it still holds `expected`.
 *
 * This is the rewording: the declared English changed, and the stored copy is
 * the one a previous boot wrote rather than one an editor typed. Comparing
 * against `expected` is the whole safety property — a value that differs is
 * somebody's own wording and is left alone.
 */
export function rewordKey(target: ColumnTarget, key: string, expected: string, value: string) {
  const col = sql.raw(`"${target.column}"`)
  const stored = sql`coalesce(${col}, '{}'::jsonb)`
  return sql`
    UPDATE ${sql.raw(target.table)}
       SET ${col} = ${stored} || jsonb_build_object(${key}::text, ${value}::text)
     WHERE "_locale" = 'en'
       AND jsonb_typeof(${stored}) = 'object'
       AND ${stored} ->> ${key}::text = ${expected}::text
       ${target.latestOnly}`
}
