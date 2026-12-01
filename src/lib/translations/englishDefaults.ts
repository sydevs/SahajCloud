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

import { getDbSchema, quotedDbSchema } from '@/plugins/usage'

import {
  columnTargets,
  dropKey,
  type Executor,
  fillKeys,
  readColumns,
  retiredGroupColumns,
  rewordKey,
} from './reconcileSql'
import { readArchive, recordSwept, storageSite, writeArchive } from './schemaArchive'
import { collectLeafLookups, isObjectNode, type SchemaNode } from './schemaWalker'

export type DefaultsSchema = { properties?: Record<string, SchemaNode> }

/** A translations global and the schema that declares its keys. */
export interface TranslationsTarget {
  slug: string
  schema: DefaultsSchema
}

/**
 * The Drizzle column a leaf group's values live in: `<tab>_<sub-group>` for a
 * nested tab, `<tab>` for a flat one.
 *
 * Both readers below spell it through here, so the lookup-driven path and
 * {@link storageOfDotted}'s segment count cannot disagree about a column.
 */
function joinColumn(group: string | null, field: string): string {
  return group === null ? field : `${group}_${field}`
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

/** Whether every value stored in a column is a string, in every locale. */
function holdsOnlyStrings(rows: Map<string, Record<string, string>>): boolean {
  for (const values of rows.values()) {
    for (const value of Object.values(values)) if (typeof value !== 'string') return false
  }
  return true
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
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
      const column = joinColumn(lookup.groupField, lookup.fieldName)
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
  if (segments.length === 2) return { column: joinColumn(null, segments[0]), key: segments[1] }
  if (segments.length === 3) {
    return { column: joinColumn(segments[0], segments[1]), key: segments[2] }
  }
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
 *    (`src/globals/AGENTS.md`). It walks the **table's** columns, not the
 *    schema's, so a whole leaf group a site stopped declaring is recorded and
 *    swept as well — the column outlives the declaration, because a sync commit
 *    carries no DDL.
 * 2. **Rename**, so a key that moved keeps its translations. It reads the
 *    archive, which is why step 1 records before it deletes, and why the whole
 *    sweep finishes before any rename runs: the old key's column is often a
 *    different one, swept in another turn of the loop.
 * 3. **Restore** a declared key the archive holds — a key swept when the site
 *    stopped declaring it, and declared again later.
 * 4. **Reword**, where the declared default changed and English still holds
 *    the one a previous boot wrote.
 * 5. **Add** a declared English default where nothing is stored.
 *
 * Only the first three are ordered against each other. The last two are
 * disjoint — one replaces a stored value, the other fills an absent key — so
 * their order is free, and they run in the order above.
 *
 * Steps 3 and 5 fill only an absent value, so neither can overwrite an
 * editor. Steps 2 and 4 do replace one, and both are gated on it being exactly
 * the declared default this function last applied — which is the whole job of
 * the archive's second document. Anything else is somebody's own words: a
 * translator's, or a translation a rename carried across, and neither is this
 * function's to overwrite.
 *
 * Returns the number of statements it ran, for the caller's log line.
 */ export async function reconcileEnglishDefaults(
  payload: Payload,
  targets: TranslationsTarget[],
): Promise<number> {
  const executor = (payload.db as unknown as { drizzle: Executor }).drizzle
  const schema = quotedDbSchema(payload)
  const rawSchema = getDbSchema(payload)
  let statements = 0

  for (const target of targets) {
    const base = target.slug.replace(/-/g, '_')
    const declared = collectDeclaredKeys(target.schema)

    const archive = await readArchive(payload, target.slug)
    let swept = archive.swept
    const recorded = archive.defaults
    const applied = archive.renames
    let archiveChanged = false

    const declaredColumns = [...declared.keys()]
    const retired = await retiredGroupColumns(executor, rawSchema, base, declaredColumns)
    statements += 1

    /** Every column's live copy, read once and reused by every step. */
    const stored = await readColumns(executor, schema, base, [...declaredColumns, ...retired])
    statements += declaredColumns.length + retired.length === 0 ? 0 : 1

    /**
     * What step 1 walks: every declared column, plus a retired one with no
     * declared key left, so a group a site stopped declaring is swept too.
     * Steps 2 to 5 stay on `declared` — a retired column has nothing to fill.
     */
    const sweepColumns = new Map(declared)
    for (const column of retired) sweepColumns.set(column, new Map())

    // 1. Sweep, recording first. Every column finishes before step 2 begins: an
    // old key's column is usually a different one, and the rename below reads
    // what this wrote.
    const toDrop = new Map<string, Set<string>>()
    for (const [column, keys] of sweepColumns) {
      const rows = stored.get(column) ?? new Map<string, Record<string, string>>()

      // ⚠ A richText column is jsonb too, so a retired column is only a leaf
      // group's if every value in it is a string. A Lexical tree is not, and
      // sweeping its `root` key would empty the field.
      if (keys.size === 0 && !holdsOnlyStrings(rows)) {
        payload.logger.warn(
          `${target.slug}: "${column}" is stored but undeclared, and does not hold strings. Left alone.`,
        )
        continue
      }

      const undeclared = new Set<string>()
      for (const values of rows.values()) {
        for (const key of Object.keys(values)) if (!keys.has(key)) undeclared.add(key)
      }
      if (undeclared.size === 0) continue

      for (const [locale, values] of rows) {
        for (const key of undeclared) {
          const next = recordSwept(swept, storageSite(column, key), locale, values[key])
          if (next !== swept) {
            swept = next
            archiveChanged = true
          }
        }
      }
      toDrop.set(column, undeclared)
    }

    // ⚠ **The record is durable before the first delete, not after the last.**
    // It is the only copy of a translator's words once the key is gone, and
    // `payload.config.ts` catches a throw from this pass — so a failure between
    // the two would boot clean with the keys dropped and nothing holding them.
    if (archiveChanged && toDrop.size > 0) {
      await writeArchive(payload, target.slug, { swept, defaults: recorded, renames: applied })
    }

    for (const [column, undeclared] of toDrop) {
      for (const columnTarget of columnTargets(schema, base, column)) {
        for (const key of undeclared) {
          await executor.execute(dropKey(columnTarget, key))
          statements += 1
        }
      }
    }

    for (const [column, keys] of declared) {
      const rows = stored.get(column) ?? new Map<string, Record<string, string>>()
      const locales = [...rows.keys()]
      const targets = columnTargets(schema, base, column)

      // Every absent key a rename or a restore offers this column, by locale.
      // Issued together below, so a site that moved a whole group costs one
      // statement per locale rather than one per key.
      const fills = new Map<string, Record<string, string>>()
      const offer = (locale: string, key: string, value: string): void => {
        fills.set(locale, { ...fills.get(locale), [key]: value })
      }

      for (const [key, declaration] of keys) {
        const site = storageSite(column, key)
        const lastApplied = recorded[site]

        // 2. Rename: the old key's words, from the archive the sweep just wrote.
        //
        // ⚠ **Once per declaration, and `applied` is what holds that.** Nothing
        // prunes the swept record, so a rename left ungated would find words to
        // carry on every boot for good: hundreds of statements for work already
        // done, and the one write that replaces a value getting another chance,
        // every restart, to overwrite an editor who has since typed the declared
        // English by hand.
        const oldSite = declaration.renamedFrom ? storageOfDotted(declaration.renamedFrom) : null
        if (declaration.renamedFrom !== undefined && oldSite === null) {
          // A `renamedFrom` is a site's to write, and a path that names no
          // storage silently carries nothing — which looks exactly like a key
          // nobody translated.
          payload.logger.error(
            `${target.slug}: "${key}" declares renamedFrom "${declaration.renamedFrom}", which names no storage key. Its translations were not carried across.`,
          )
        }
        if (oldSite !== null) {
          const from = storageSite(oldSite.column, oldSite.key)
          if (applied[site] !== from) {
            const archived = swept[from] ?? {}
            for (const locale of locales) {
              if (rows.get(locale)?.[key] !== undefined) continue
              const value =
                archived[locale] ?? stored.get(oldSite.column)?.get(locale)?.[oldSite.key]
              if (typeof value !== 'string' || value.trim().length === 0) continue
              offer(locale, key, value)
            }

            // English usually already holds the default an earlier boot wrote,
            // so filling only an absent value would carry every other locale
            // across and leave English reading the default. That value is this
            // function's own, so the rename replaces it — but it must not record
            // what it wrote: `recorded` holds the declared default last applied,
            // and the carried words there would make step 5 reword the rename
            // straight back.
            const english = archived.en ?? stored.get(oldSite.column)?.get('en')?.[oldSite.key]
            if (
              typeof english === 'string' &&
              english.trim().length > 0 &&
              lastApplied !== undefined &&
              lastApplied !== english &&
              rows.get('en')?.[key] === lastApplied
            ) {
              for (const columnTarget of targets) {
                await executor.execute(rewordKey(columnTarget, key, lastApplied, english))
                statements += 1
              }
            }

            applied[site] = from
            archiveChanged = true
          }
        }

        // 3. Restore: this key's own recorded words, from when it was swept.
        for (const [locale, value] of Object.entries(swept[site] ?? {})) {
          if (rows.get(locale)?.[key] !== undefined) continue
          offer(locale, key, value)
        }

        if (declaration.englishDefault === undefined) continue
        const declaredEnglish = declaration.englishDefault

        // 4. Reword, before the addition: the addition cannot reach a key that
        // is already stored, and this is the case where it is. Gated on the
        // stored value this pass already read, so a declaration that has not
        // moved costs no statement at all.
        if (
          lastApplied !== undefined &&
          lastApplied !== declaredEnglish &&
          rows.get('en')?.[key] === lastApplied
        ) {
          for (const columnTarget of targets) {
            await executor.execute(rewordKey(columnTarget, key, lastApplied, declaredEnglish))
            statements += 1
          }
        }
        if (lastApplied !== declaredEnglish) {
          recorded[site] = declaredEnglish
          archiveChanged = true
        }
      }

      for (const [locale, values] of fills) {
        for (const columnTarget of targets) {
          await executor.execute(fillKeys(columnTarget, locale, values))
          statements += 1
        }
      }
    }

    // 5. Add every declared English the column still lacks, in one statement per
    // table — the shape this function has always had. The input comes from
    // `declared` rather than a second walk of the schema, and a column English
    // already holds in full costs no statement.
    for (const [column, keys] of declared) {
      const missing: Record<string, string> = {}
      for (const [key, declaration] of keys) {
        if (declaration.englishDefault === undefined) continue
        if (stored.get(column)?.get('en')?.[key] !== undefined) continue
        missing[key] = declaration.englishDefault
      }
      if (Object.keys(missing).length === 0) continue

      for (const columnTarget of columnTargets(schema, base, column)) {
        await executor.execute(fillKeys(columnTarget, 'en', missing))
        statements += 1
      }
    }

    if (archiveChanged) {
      await writeArchive(payload, target.slug, { swept, defaults: recorded, renames: applied })
    }
  }

  return statements
}
