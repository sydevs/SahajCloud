/**
 * The jsonb reads and writes the boot reconciliation is made of, over both
 * tables a localized global's leaf group lives in.
 *
 * ⚠ **Deliberately not `@/lib/migrations/englishKeyBackfill`**, which carries
 * the same four statements. Nothing outside `src/migrations/` may import that
 * folder (`src/AGENTS.md`): a migration is frozen when it merges, so its
 * helpers are frozen too, and a boot-time reader sharing them would be unable
 * to change either. What must stay identical is the guards below, and nothing
 * checks that for you — `tests/int/translations-english-defaults.int.spec.ts`
 * exercises these statements against a real database, and the ones over there
 * have their own suites, but no spec compares the two sets.
 *
 * The guards, in one place because every statement here needs them:
 *
 * - `jsonb_typeof(col) = 'object'` keeps a scalar or array column out. `||` on
 *   one builds an array and voids the whole group.
 * - The versions' copy of a column is prefixed `version_`, and only the
 *   `latest` row matters — a global's own update loads the document it is about
 *   to change from that row, so a key left there returns on the next save.
 */

import { sql } from '@payloadcms/db-postgres/drizzle'

import { isRecord } from '@/lib/utilities/isRecord'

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

/**
 * Every jsonb column the live `_locales` table holds.
 *
 * One statement, and its whole job is to keep {@link readColumns} off a column
 * that is not there. A `renamedFrom` names a key the schema no longer declares,
 * so the rename reads the retired group's own column — and that column is
 * dropped a deploy after the keys retire, while the declaration upstream
 * outlives it. Selecting a dropped column would throw and take the pass with
 * it, on every boot thereafter.
 */
export async function existingJsonbColumns(
  executor: Executor,
  rawSchema: string,
  base: string,
): Promise<Set<string>> {
  const result = await executor.execute(sql`
    SELECT "column_name" FROM "information_schema"."columns"
     WHERE "table_schema" = ${rawSchema}
       AND "table_name" = ${`${base}_locales`}
       AND "data_type" = 'jsonb'`)

  const columns = new Set<string>()
  for (const row of rowsOf(result)) {
    const name = (row as { column_name?: unknown }).column_name
    if (typeof name === 'string') columns.add(name)
  }
  return columns
}

/** Every declared column's stored copy, by column and then by locale. */
export type StoredColumns = Map<string, Map<string, Record<string, string>>>

/**
 * Every locale's stored copy of one leaf group, from the live table.
 *
 * The live table alone: the rename and the rewording both decide from what an
 * editor sees, and the version rows are written to match rather than read.
 *
 * ⚠ **A NULL column reads as `{}`, and must.** A locale that has never been
 * saved holds NULL there, and that locale is exactly the one a restore or an
 * addition has to reach — filtering it out would leave it the only locale the
 * reconciliation never fills.
 */
export async function readColumns(
  executor: Executor,
  schema: string,
  base: string,
  columns: string[],
): Promise<StoredColumns> {
  const byColumn: StoredColumns = new Map(columns.map((column) => [column, new Map()]))
  if (columns.length === 0) return byColumn

  // ⚠ **One statement per table, not per column.** Every leaf group of a global
  // is a column on the same `_locales` table, so reading a column at a time cost
  // one round trip each — 45 of them for the atlas global, on every boot, for an
  // answer three statements give. A plain select list is safe at this width: the
  // 100-argument cap `src/globals/AGENTS.md` records is `json_build_array()`'s,
  // which is why a leaf group is one jsonb blob and not a column per key.
  // ⚠ Each one needs its own alias. Postgres names an unaliased `coalesce()`
  // output `coalesce`, so without these every column comes back under one key
  // and the last wins — the pass then sees no stored key at all.
  const selected = columns.map((column) =>
    sql.raw(`coalesce("${column}", '{}'::jsonb) AS "${column}"`),
  )
  const result = await executor.execute(sql`
    SELECT "_locale" AS locale, ${sql.join(selected, sql.raw(', '))}
      FROM ${sql.raw(`${schema}."${base}_locales"`)}`)

  for (const row of rowsOf(result)) {
    const record = row as Record<string, unknown>
    if (typeof record.locale !== 'string') continue
    // Drizzle keys each value by the column's own name, which `coalesce` keeps.
    for (const column of columns) {
      byColumn.get(column)?.set(record.locale, asStringRecord(record[column]))
    }
  }

  return byColumn
}

/** The rows of a driver result, whichever shape it came back in. */
function rowsOf(result: unknown): unknown[] {
  if (Array.isArray(result)) return result
  return (result as { rows?: unknown[] }).rows ?? []
}

// `isRecord` admits an array, so the array test stays: a jsonb array here would
// otherwise read as a group whose keys are its indices.
function asStringRecord(value: unknown): Record<string, string> {
  return isRecord(value) && !Array.isArray(value) ? (value as Record<string, string>) : {}
}

/**
 * Writes one locale's values for the keys it does **not** already hold.
 *
 * `incoming || stored` — the right operand wins, so every key somebody typed
 * survives and only an absent one takes the value offered. The `?&` test keeps
 * the write off a row with nothing to gain, since a no-op `UPDATE` still writes
 * a row version. The add, the restore and the rename all want that shape.
 *
 * ⚠ **Absent, never blank.** `coalesce(… ->> key, '') = ''` would read an
 * emptied value as a gap, and this pass runs on every boot — so an operator who
 * deliberately cleared a key would have it refilled, again at every restart.
 * `?&` tests for the keys themselves, which is the invariant this module's
 * header states.
 */
export function fillKeys(target: ColumnTarget, locale: string, values: Record<string, string>) {
  const col = sql.raw(`"${target.column}"`)
  const stored = sql`coalesce(${col}, '{}'::jsonb)`
  const json = JSON.stringify(values)
  return sql`
    UPDATE ${sql.raw(target.table)}
       SET ${col} = ${json}::jsonb || ${stored}
     WHERE "_locale" = ${locale}
       AND jsonb_typeof(${stored}) = 'object'
       AND NOT ${stored} ?& ARRAY(SELECT jsonb_object_keys(${json}::jsonb))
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
