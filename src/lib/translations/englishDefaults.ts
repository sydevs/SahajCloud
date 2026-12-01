/**
 * The English copy a translations schema declares, and the one pass that puts
 * it into a database that already exists.
 *
 * A seed file reaches a fresh database only, so every new key used to ship a
 * hand-written data-only migration of its own — three near-identical ones in
 * the 48 hours before this replaced them (#1218). The copy is declared beside
 * the key instead, as `default` in `translationsSchema.json`, and read twice:
 * by the seed importer for a fresh database, and by
 * {@link reconcileEnglishDefaults} on every boot for one that already holds the
 * global.
 *
 * ⚠ **A key already present is never touched, whatever it holds.** The
 * reconciliation runs on every boot, so filling a *blank* English value would
 * overwrite an operator who deliberately emptied one, again at every restart.
 * Absence is the only gap it fills.
 *
 * ⚠ **English alone.** Every other locale resolves through
 * `clientEnglishFallback`, so a default written into `fr` would be a
 * translation nobody made, indistinguishable from one somebody did.
 */

import type { Payload } from 'payload'

import { sql } from '@payloadcms/db-postgres/drizzle'

import { quotedDbSchema } from '@/plugins/usage'

import {
  columnTargets,
  dropKey,
  type Executor,
  fillKey,
  readGroup,
  rewordKey,
  type StoredGroup,
} from './reconcileSql'
import {
  readReconciledDefaults,
  readSweptValues,
  recordSwept,
  storageSite,
  writeReconciledDefaults,
  writeSweptValues,
} from './schemaArchive'
import { collectLeafLookups, isObjectNode, type LeafLookup, type SchemaNode } from './schemaWalker'

export type DefaultsSchema = { properties?: Record<string, SchemaNode> }

/** A translations global and the schema that declares its keys. */
export interface TranslationsTarget {
  slug: string
  schema: DefaultsSchema
}

/** One leaf group's declared English, keyed by storage key. */
export interface ColumnDefaults {
  /** The Drizzle column holding the group's JSON blob (`blocks_general`). */
  column: string
  values: Record<string, string>
}

/**
 * Every declared English value in one schema, grouped by the column that stores
 * it.
 *
 * The column name is the leaf group's field path: a nested tab stores
 * `<tab>_<sub-group>`, a flat tab stores `<tab>`. `collectLeafLookups` owns
 * that nesting rule for every other reader, so it owns it here too.
 */
/** The Drizzle column a leaf lookup's value lives in. */
export function columnOf(lookup: Pick<LeafLookup, 'groupField' | 'fieldName'>): string {
  return lookup.groupField === null ? lookup.fieldName : `${lookup.groupField}_${lookup.fieldName}`
}

export function collectColumnDefaults(schema: DefaultsSchema): ColumnDefaults[] {
  const byColumn = new Map<string, Record<string, string>>()

  for (const [tabSlug, node] of Object.entries(schema.properties ?? {})) {
    if (!isObjectNode(node)) continue
    for (const lookup of collectLeafLookups(tabSlug, node, { expandPlurals: true })) {
      if (lookup.innerKey === null || lookup.englishDefault === undefined) continue
      const values = byColumn.get(columnOf(lookup)) ?? {}
      values[lookup.innerKey] = lookup.englishDefault
      byColumn.set(columnOf(lookup), values)
    }
  }

  return [...byColumn].map(([column, values]) => ({ column, values }))
}

/**
 * `data` with every declared English value it does not already carry.
 *
 * What the seed importer writes for English: the committed corpus wins wherever
 * it has a value, and a key declared only in the schema is written beside it.
 * Blank counts as absent here — a seed run is the deliberate act the boot-time
 * reconciliation is not, so it is the one writer allowed to fill an emptied key.
 *
 * Returns a copy. A leaf group's JSON column is replaced wholesale on write, so
 * the merge has to hand back the whole group, never just the added keys.
 */
export function withEnglishDefaults(
  data: Record<string, unknown>,
  schema: DefaultsSchema,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...data }

  for (const [tabSlug, node] of Object.entries(schema.properties ?? {})) {
    if (!isObjectNode(node)) continue
    for (const lookup of collectLeafLookups(tabSlug, node, { expandPlurals: true })) {
      if (lookup.innerKey === null || lookup.englishDefault === undefined) continue

      const parent =
        lookup.groupField === null
          ? merged
          : (merged[lookup.groupField] = { ...asRecord(merged[lookup.groupField]) })
      const leaf = (parent[lookup.fieldName] = { ...asRecord(parent[lookup.fieldName]) })

      const current = leaf[lookup.innerKey]
      if (typeof current === 'string' && current.trim().length > 0) continue
      leaf[lookup.innerKey] = lookup.englishDefault
    }
  }

  return merged
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/**
 * Fill one column's absent keys, on the main row and on the version row a save
 * reloads from.
 *
 * `defaults || stored` keeps every stored key: the right operand of `||` wins,
 * so a value somebody typed survives and an absent one takes the default. The
 * `?&` test is what keeps the write off rows with nothing to gain, since a
 * no-op `UPDATE` still writes a row version.
 *
 * `jsonb_typeof` keeps a scalar column out, where the concatenation would build
 * an array and void the whole group.
 */
function fillColumn(
  table: string,
  column: string,
  json: string,
  latestOnly: ReturnType<typeof sql>,
) {
  const col = sql.raw(`"${column}"`)
  const stored = sql`coalesce(${col}, '{}'::jsonb)`
  return sql`
    UPDATE ${sql.raw(table)}
       SET ${col} = ${json}::jsonb || ${stored}
     WHERE "_locale" = 'en'
       AND jsonb_typeof(${stored}) = 'object'
       AND NOT ${stored} ?& ARRAY(SELECT jsonb_object_keys(${json}::jsonb))
       ${latestOnly}`
}

/** One declared storage key, and what the schema says about it. */
interface DeclaredKey {
  englishDefault?: string
  renamedFrom?: string
}

/** Every declared storage key of one schema, by column. */
export function collectDeclaredKeys(schema: DefaultsSchema): Map<string, Map<string, DeclaredKey>> {
  const byColumn = new Map<string, Map<string, DeclaredKey>>()

  for (const [tabSlug, node] of Object.entries(schema.properties ?? {})) {
    if (!isObjectNode(node)) continue
    for (const lookup of collectLeafLookups(tabSlug, node, { expandPlurals: true })) {
      if (lookup.innerKey === null) continue
      const column = columnOf(lookup)
      const keys = byColumn.get(column) ?? new Map<string, DeclaredKey>()
      keys.set(lookup.innerKey, {
        ...(lookup.englishDefault !== undefined ? { englishDefault: lookup.englishDefault } : {}),
        ...(lookup.renamedFrom !== undefined ? { renamedFrom: lookup.renamedFrom } : {}),
      })
      byColumn.set(column, keys)
    }
  }

  return byColumn
}

/**
 * Where a dotted schema path's value is stored.
 *
 * ⚠ **Derived from the segment count, not from the schema.** A `renamedFrom`
 * names a key the schema no longer declares, so there is nothing left to read
 * the nesting off: a three-segment path is a sub-group
 * (`common.form_errors.email` → `common_form_errors`.`email`) and a
 * two-segment one a flat tab (`calendar.view_week` → `calendar`.`view_week`),
 * which is `collectLeafLookups`' own rule spelled out.
 */
export function storageOfDotted(dotted: string): { column: string; key: string } | null {
  const segments = dotted.split('.')
  if (segments.length === 2) return { column: segments[0], key: segments[1] }
  if (segments.length === 3) return { column: `${segments[0]}_${segments[1]}`, key: segments[2] }
  return null
}

/**
 * Bring a translations global's stored copy up to what its schema declares.
 *
 * Runs on every boot, after the migrations, and is a no-op whenever the stored
 * copy already matches — which is every boot but the one following a deploy
 * that moved a key. It replaces the per-key data migrations entirely: a site
 * owns the keys it reads now, so a schema change arrives here as a sync commit
 * with no migration beside it, and whatever it did to the key set has to be
 * applied from the declaration alone.
 *
 * The five steps run in this order, and the order is the whole design:
 *
 * 1. **Sweep** a stored key the schema no longer declares, recording its words
 *    first. The sweep is not optional housekeeping — every leaf group declares
 *    `additionalProperties: false`, so a retired key left in the column makes
 *    the global refuse every later save, against a tab nobody opened
 *    (`src/globals/AGENTS.md`).
 * 2. **Rename**, so a key that moved keeps its translations. It reads the
 *    archive, which is why step 1 records before it deletes, and why the whole
 *    sweep finishes before any rename runs: the old key's column is often a
 *    different one, swept in another turn of the loop.
 * 3. **Restore** a declared key the archive holds — a key swept when the site
 *    stopped declaring it, and declared again later.
 * 4. **Add** a declared English default where nothing is stored.
 * 5. **Reword**, where the declared default changed and English still holds
 *    the one a previous boot wrote.
 *
 * Steps 3 and 4 fill only an absent or blank value, so neither can overwrite an
 * editor. Steps 2 and 5 do replace one, and both are gated on it being exactly
 * the declared default this function last applied — which is the whole job of
 * the archive's second document. Anything else is somebody's own words: a
 * translator's, or a translation a rename carried across, and neither is this
 * function's to overwrite.
 *
 * Returns the number of statements it ran, for the caller's log line.
 */
export async function reconcileEnglishDefaults(
  payload: Payload,
  targets: TranslationsTarget[],
): Promise<number> {
  const executor = (payload.db as unknown as { drizzle: Executor }).drizzle
  const schema = quotedDbSchema(payload)
  let statements = 0

  for (const target of targets) {
    const base = target.slug.replace(/-/g, '_')
    const declared = collectDeclaredKeys(target.schema)

    let swept = await readSweptValues(payload, target.slug)
    let recorded = await readReconciledDefaults(payload, target.slug)
    const sweptBefore = swept
    const recordedBefore = recorded

    /** Every declared column's live copy, read once and reused by every step. */
    const stored = new Map<string, StoredGroup[]>()
    const targetsFor = (column: string) => columnTargets(schema, base, column)

    // 1. Sweep, recording first. Every column finishes before step 2 begins.
    for (const [column, keys] of declared) {
      const groups = await readGroup(executor, targetsFor(column)[0])
      statements += 1
      stored.set(column, groups)

      const undeclared = new Set<string>()
      for (const group of groups) {
        for (const key of Object.keys(group.values)) if (!keys.has(key)) undeclared.add(key)
      }
      if (undeclared.size === 0) continue

      for (const group of groups) {
        for (const key of undeclared) {
          swept = recordSwept(swept, storageSite(column, key), group.locale, group.values[key])
        }
      }
      for (const columnTarget of targetsFor(column)) {
        for (const key of undeclared) {
          await executor.execute(dropKey(columnTarget, key))
          statements += 1
        }
      }
    }

    const liveValue = (column: string, locale: string, key: string): string | undefined =>
      stored.get(column)?.find((group) => group.locale === locale)?.values[key]

    // 2, 3, 4, 5 — per declared key, in the order the doc comment sets out.
    for (const [column, keys] of declared) {
      const groups = stored.get(column) ?? []
      const locales = groups.map((group) => group.locale)

      for (const [key, declaration] of keys) {
        const site = storageSite(column, key)

        // 2. Rename: the old key's words, from the archive the sweep just
        // wrote, or from a value still stored where the old key is declared too.
        const oldSite = declaration.renamedFrom ? storageOfDotted(declaration.renamedFrom) : null
        if (oldSite !== null) {
          const archived = swept[storageSite(oldSite.column, oldSite.key)] ?? {}
          for (const locale of locales) {
            const value = archived[locale] ?? liveValue(oldSite.column, locale, oldSite.key)
            if (typeof value !== 'string' || value.trim().length === 0) continue
            for (const columnTarget of targetsFor(column)) {
              await executor.execute(fillKey(columnTarget, locale, key, value))
              statements += 1
            }
            // The declared name usually already holds the English default an
            // earlier boot wrote, so filling only an absent value would carry
            // every other locale across and leave English reading the default.
            // That value is this function's own, so the rename replaces it.
            //
            // ⚠ **It must not record what it wrote.** `recorded` holds the
            // declared default this function last applied, which is what step 5
            // compares stored English against. Recording the carried words
            // there instead would make step 5 see a record that differs from
            // the declaration and "reword" the rename straight back — in this
            // same pass, and again on every boot after it.
            const lastApplied = recorded[site]
            if (locale === 'en' && lastApplied !== undefined && lastApplied !== value) {
              for (const columnTarget of targetsFor(column)) {
                await executor.execute(rewordKey(columnTarget, key, lastApplied, value))
                statements += 1
              }
            }
          }
        }

        // 3. Restore: this key's own recorded words, from when it was swept.
        for (const [locale, value] of Object.entries(swept[site] ?? {})) {
          for (const columnTarget of targetsFor(column)) {
            await executor.execute(fillKey(columnTarget, locale, key, value))
            statements += 1
          }
        }

        if (declaration.englishDefault === undefined) continue
        const declaredEnglish = declaration.englishDefault

        // 5. Reword, before the addition: the addition cannot reach a key that
        // is already stored, and this is the case where it is.
        const lastWritten = recorded[site]
        if (lastWritten !== undefined && lastWritten !== declaredEnglish) {
          for (const columnTarget of targetsFor(column)) {
            await executor.execute(rewordKey(columnTarget, key, lastWritten, declaredEnglish))
            statements += 1
          }
        }
        if (lastWritten !== declaredEnglish) recorded = { ...recorded, [site]: declaredEnglish }
      }
    }

    // 4. Add every declared English the column still lacks, in one statement
    // per table — the shape this function has always had.
    for (const { column, values } of collectColumnDefaults(target.schema)) {
      const json = JSON.stringify(values)
      for (const columnTarget of targetsFor(column)) {
        await executor.execute(
          fillColumn(columnTarget.table, columnTarget.column, json, columnTarget.latestOnly),
        )
        statements += 1
      }
    }

    if (swept !== sweptBefore) await writeSweptValues(payload, target.slug, swept)
    if (recorded !== recordedBefore) await writeReconciledDefaults(payload, target.slug, recorded)
  }

  return statements
}
