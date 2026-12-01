/**
 * The atlas translations schema, composed from the two fragments that declare
 * it.
 *
 * `widget.schema.json` is a synced copy of SahajAtlasWeb's
 * `src/config/translations/schema.json` — the widget owns every key it reads,
 * and a bot lands each change here (`contractSync` in
 * sydevs/claude-workflow's `loop-config.json`). `translationsSchema.json`
 * holds only the groups SahajCloud's own server reads: `emails`
 * (`@/lib/translations/emailStrings`), `event.title`
 * (`@/lib/eventTitle/autoTitle`, `@/lib/eventQuality/titleTemplates`), `seo`
 * (`src/endpoints/atlas/seo/`) and `submit`.
 *
 * ⚠ **Never hand-edit `widget.schema.json`.** The contract check refuses a
 * copy that differs from the producer, so a fix to a widget key belongs in
 * SahajAtlasWeb and arrives here on its merge.
 *
 * The fragments are composed rather than concatenated because both declare the
 * `event` tab — the widget its `actions`, `display` and `recurrence`
 * sub-groups, SahajCloud its `title`. Composition is also the gate: a leaf
 * declared in both fragments throws at boot rather than letting one silently
 * win, because the two homes would then be free to disagree about the key's
 * English, its length limit and whether it is plural.
 */

import type { TranslationsSchema } from '@/fields/translationsField'

import ownSchema from './translationsSchema.json' with { type: 'json' }
import widgetSchema from './widget.schema.json' with { type: 'json' }

/** One declared fragment, named for the error message a clash raises. */
export interface SchemaFragment {
  name: string
  schema: TranslationsSchema
}

type Node = { type: string; properties?: Record<string, Node> }

function isObject(node: Node): boolean {
  return node.type === 'object'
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
  base: Node,
  incoming: Node,
  path: string[],
  owners: Map<string, string>,
  name: string,
): Node {
  const merged: Node = { ...base, properties: { ...(base.properties ?? {}) } }

  for (const [key, node] of Object.entries(incoming.properties ?? {})) {
    const childPath = [...path, key]
    const existing = merged.properties![key]

    if (existing === undefined) {
      merged.properties![key] = node
      if (!isObject(node)) owners.set(childPath.join('.'), name)
      else recordOwners(node, childPath, owners, name)
      continue
    }

    if (!isObject(existing) || !isObject(node)) {
      const dotted = childPath.join('.')
      throw new Error(
        `Translation key "${dotted}" is declared twice: by ${owners.get(dotted) ?? 'an earlier fragment'} and by ${name}. ` +
          `Each key has one home — remove it from one fragment.`,
      )
    }

    merged.properties![key] = mergeNode(existing, node, childPath, owners, name)
  }

  return merged
}

function recordOwners(node: Node, path: string[], owners: Map<string, string>, name: string): void {
  for (const [key, child] of Object.entries(node.properties ?? {})) {
    const childPath = [...path, key]
    if (isObject(child)) recordOwners(child, childPath, owners, name)
    else owners.set(childPath.join('.'), name)
  }
}

/**
 * One schema from several fragments, in the order given.
 *
 * Tab order follows the fragments, so the admin's tabs read as they always
 * have: the widget's nine, then SahajCloud's own.
 *
 * @throws when two fragments declare the same leaf key.
 */
export function composeTranslationsSchema(fragments: SchemaFragment[]): TranslationsSchema {
  const owners = new Map<string, string>()
  let composed: Node = { type: 'object', properties: {} }

  for (const fragment of fragments) {
    composed = mergeNode(composed, fragment.schema as unknown as Node, [], owners, fragment.name)
  }

  return { ...(fragments[0]?.schema ?? {}), ...composed } as unknown as TranslationsSchema
}

/**
 * The composed atlas schema every reader uses — the field builder, the English
 * fallback hook, the boot reconcile and the seed importer.
 */
export const atlasTranslationsSchema: TranslationsSchema = composeTranslationsSchema([
  { name: 'widget.schema.json', schema: widgetSchema as unknown as TranslationsSchema },
  { name: 'translationsSchema.json', schema: ownSchema as unknown as TranslationsSchema },
])
