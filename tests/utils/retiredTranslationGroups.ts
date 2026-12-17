import type { Payload } from 'payload'

import { sql } from '@payloadcms/db-postgres'

import { withSchema } from './withSchema'

/** What a retired group holds once seeded: a key list taking a placeholder, or explicit values. */
export type RetiredGroupSeed = Record<string, Record<string, string> | string[]>

const PLACEHOLDER = 'Old copy'

/**
 * Seeds the keys a retired leaf group holds, past the vanished field and validator.
 *
 * ⚠ **Call it per case, not once.** A save rewrites the locales row, and a
 * column no field declares any more is not carried over — so seeding in
 * `beforeAll` leaves a sweep running against an empty group.
 *
 * ⚠ **This lane builds its schema from today's config with `push`, so a retired
 * group has no column here** — while production, and any database the migration
 * chain built, still holds one, dropped a deploy later than its keys so the boot's
 * rename can read it (`src/globals/AGENTS.md`). Hence `ADD COLUMN IF NOT EXISTS`.
 */
export const seedRetiredGroups = (payload: Payload, table: string, groups: RetiredGroupSeed) =>
  withSchema(payload, async (tx) => {
    const locales = sql.identifier(`${table}_locales`)
    const versions = sql.identifier(`_${table}_v_locales`)

    for (const [group, held] of Object.entries(groups)) {
      const patch = JSON.stringify(
        Array.isArray(held) ? Object.fromEntries(held.map((key) => [key, PLACEHOLDER])) : held,
      )
      const col = sql.identifier(group)
      const versionCol = sql.identifier(`version_${group}`)

      await tx.execute(sql`
        ALTER TABLE ${locales} ADD COLUMN IF NOT EXISTS ${col} jsonb`)
      await tx.execute(sql`
        ALTER TABLE ${versions} ADD COLUMN IF NOT EXISTS ${versionCol} jsonb`)
      await tx.execute(sql`
        UPDATE ${locales}
          SET ${col} = coalesce(${col}, '{}'::jsonb) || ${patch}::jsonb`)
      await tx.execute(sql`
        UPDATE ${versions}
          SET ${versionCol} = coalesce(${versionCol}, '{}'::jsonb) || ${patch}::jsonb`)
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
