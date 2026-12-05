import type { Payload } from 'payload'

import { sql } from '@payloadcms/db-postgres'

import { withSchema } from './withSchema'

/**
 * Puts back the jsonb columns a retired leaf group still occupies in a
 * migrated database.
 *
 * ⚠ **This lane builds its schema from today's config with `push`, so a group
 * a producer has retired has no column here** — while production, and any
 * database the migration chain built, still holds one: a retired group's column
 * is dropped a deploy later than its keys, so the boot's rename can read it
 * (`src/globals/AGENTS.md`). A frozen sweep names that column directly, so a
 * case that runs one has to supply it first.
 */
export const addRetiredGroupColumns = (payload: Payload, table: string, groups: string[]) =>
  withSchema(payload, async (tx) => {
    for (const group of groups) {
      await tx.execute(sql`
        ALTER TABLE ${sql.identifier(`${table}_locales`)}
          ADD COLUMN IF NOT EXISTS ${sql.identifier(group)} jsonb`)
      await tx.execute(sql`
        ALTER TABLE ${sql.identifier(`_${table}_v_locales`)}
          ADD COLUMN IF NOT EXISTS ${sql.identifier(`version_${group}`)} jsonb`)
    }
  })

/** One retired group's stored value for a locale, read past its vanished field. */
export const retiredGroupValue = (
  payload: Payload,
  table: string,
  group: string,
  locale = 'en',
): Promise<Record<string, unknown>> =>
  withSchema(payload, async (tx) => {
    const { rows } = await tx.execute(sql`
      SELECT ${sql.identifier(group)} AS value
        FROM ${sql.identifier(`${table}_locales`)}
        WHERE "_locale" = ${locale}`)
    return (rows as { value: Record<string, unknown> | null }[])[0]?.value ?? {}
  })
