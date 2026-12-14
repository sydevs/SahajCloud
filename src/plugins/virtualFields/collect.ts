import type { Field } from 'payload'

import { isRecord } from '@/lib/utilities/isRecord'

/**
 * Every computed-field declaration in a collection, keyed by the dotted path
 * its `select` sits at — the map `ensureVirtualFieldDeps` takes.
 *
 * ⚠ **A `select` nests the same way data does**, so a declaration inside a
 * named group or tab is keyed under that name and patched inside that key's own
 * `select`. `row`, `collapsible` and an unnamed tab hold no data of their own,
 * so a field inside one stays top-level — which is what `publicUrlFields`, in a
 * collapsible, relies on. An array or a block starts a level per row, which no
 * single `select` path names, so neither is walked.
 */
export function collectVirtualFieldInputs(
  fields: Field[],
  prefix = '',
): Record<string, readonly string[]> {
  const deps: Record<string, readonly string[]> = {}

  for (const field of fields) {
    if (field.type === 'tabs') {
      for (const tab of field.tabs) {
        const at = 'name' in tab && tab.name ? `${prefix}${tab.name}.` : prefix
        Object.assign(deps, collectVirtualFieldInputs(tab.fields, at))
      }
      continue
    }
    if (field.type === 'row' || field.type === 'collapsible') {
      Object.assign(deps, collectVirtualFieldInputs(field.fields, prefix))
      continue
    }
    if (field.type === 'group') {
      const at = 'name' in field && field.name ? `${prefix}${field.name}.` : prefix
      Object.assign(deps, collectVirtualFieldInputs(field.fields, at))
      continue
    }

    if (!('name' in field)) continue
    const declared = isRecord(field.custom) ? field.custom.virtualFieldInputs : undefined
    if (!Array.isArray(declared) || declared.length === 0) continue
    deps[`${prefix}${field.name}`] = declared.filter(
      (input): input is string => typeof input === 'string',
    )
  }

  return deps
}
