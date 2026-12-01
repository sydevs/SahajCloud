/**
 * The atlas translations schema, composed from the two fragments that declare
 * it.
 *
 * `widget.schema.json` is a synced copy of SahajAtlasWeb's
 * `src/config/translations/schema.json` — the widget owns every key it reads,
 * and a bot lands each change here (`contractSync` in sydevs/claude-workflow's
 * `loop-config.json`). `translationsSchema.json` holds only the groups
 * SahajCloud's own server reads: `emails`
 * (`@/lib/translations/emailStrings`), `event.title`
 * (`@/lib/eventTitle/autoTitle`, `@/lib/eventQuality/titleTemplates`), `seo`
 * and `common.chrome.widget_label` (`src/endpoints/atlas/seo/`), and `submit`.
 *
 * ⚠ **Never hand-edit `widget.schema.json`.** The contract check refuses a
 * copy that differs from the producer, so a fix to a widget key belongs in
 * SahajAtlasWeb and arrives here on its merge.
 *
 * The fragments are composed rather than concatenated because both declare the
 * `event` tab — the widget its `actions`, `display` and `recurrence`
 * sub-groups, SahajCloud its `title`.
 *
 * ⚠ **A leaf two fragments both declare is reported, not thrown.** The two
 * homes are then free to disagree about that key's English, its length limit
 * and whether it is plural, so it must not pass review — and it does not:
 * `tests/unit/atlas-translations-schema.spec.ts` fails on a clash, and the
 * `narrow` lane in CI deliberately excludes both synced copies, so a sync PR
 * runs that spec. Throwing here would instead take down the admin, the API, the
 * CLI and `prodMigrations` together, uncatchably, at module load — for a
 * problem whose whole cost is one key taking the wrong fragment's English.
 * `payload.config.ts` already wraps the sibling mechanism in a try/catch for
 * that exact reason. At runtime the first fragment wins and `onInit` logs the
 * clash.
 */

import type { TranslationsSchema } from '@/fields/translationsField'
import { isObjectNode, type SchemaNode } from '@/lib/translations/schemaWalker'

import ownSchema from './translationsSchema.json' with { type: 'json' }
import widgetSchema from './widget.schema.json' with { type: 'json' }

/** One declared fragment, named for the clash it might be reported in. */
export interface SchemaFragment {
  name: string
  schema: TranslationsSchema
}

export interface ComposedSchema {
  schema: TranslationsSchema
  /** The dotted path of every leaf more than one fragment declared. */
  clashes: string[]
}

/**
 * The same tree under schemaWalker's name for it.
 *
 * `TranslationsSchema` carries the admin's own extras — a tab's `preview`, a
 * key's `maxLength` — which the merge neither reads nor drops, so the two
 * describe one JSON shape and this is the only place that has to say so.
 */
function asNode(schema: TranslationsSchema): SchemaNode {
  return schema as unknown as SchemaNode
}

/**
 * Merge `incoming` into `base`, recursing through object nodes.
 *
 * Metadata on a node both fragments declare — its description, its
 * `additionalProperties`, a tab's `preview` — keeps the first fragment's
 * value. Only a **leaf** declared twice is a clash: a shared object node is
 * how the `event` tab is assembled at all.
 */
function mergeNode(
  base: SchemaNode,
  incoming: SchemaNode,
  path: string[],
  clashes: string[],
): SchemaNode {
  const merged: SchemaNode = { ...base, properties: { ...base.properties } }
  const properties = merged.properties ?? {}

  for (const [key, node] of Object.entries(incoming.properties ?? {})) {
    const childPath = [...path, key]
    const existing = properties[key]

    if (existing === undefined) {
      properties[key] = node
      continue
    }

    if (!isObjectNode(existing) || !isObjectNode(node)) {
      clashes.push(childPath.join('.'))
      continue
    }

    properties[key] = mergeNode(existing, node, childPath, clashes)
  }

  return merged
}

/**
 * One schema from several fragments, in the order given.
 *
 * Tab order follows the fragments, so the admin's tabs read as they always
 * have: the widget's nine, then SahajCloud's own.
 */
export function composeTranslationsSchema(fragments: SchemaFragment[]): ComposedSchema {
  const clashes: string[] = []
  let composed: SchemaNode = { type: 'object', properties: {} }

  for (const fragment of fragments) {
    composed = mergeNode(composed, asNode(fragment.schema), [], clashes)
  }

  return {
    schema: { ...(fragments[0]?.schema ?? {}), ...composed } as unknown as TranslationsSchema,
    clashes,
  }
}

const composed = composeTranslationsSchema([
  { name: 'widget.schema.json', schema: widgetSchema as unknown as TranslationsSchema },
  { name: 'translationsSchema.json', schema: ownSchema as unknown as TranslationsSchema },
])

/**
 * The composed atlas schema every reader uses — the field builder, the English
 * fallback hook, the boot reconcile and the seed importer.
 */
export const atlasTranslationsSchema: TranslationsSchema = composed.schema

/** Any leaf both fragments declared. Logged by `onInit`, failed by the specs. */
export const atlasSchemaClashes: string[] = composed.clashes
