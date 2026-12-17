import type { Plugin } from 'payload'

import { collectVirtualFieldInputs } from './collect'
import { ensureVirtualFieldDeps } from './ensureVirtualFieldDeps'

/**
 * Install the `select` repair on every collection whose fields declare their own
 * stored inputs with `virtualFieldInputs`. The declaration sits on the field
 * because a per-collection one is a thing to forget: `meditation-transcripts`
 * grew a computed `status` while only Events had declared anything, and
 * `?select[status]=true` reported `failed` for every finished transcript
 * (#1084). Prepended, so the `select` is whole before a hook appends a `where`.
 *
 * ⚠ **Runs at config build, over the collections as written**, so a field Payload
 * adds during sanitization is invisible — hence the repo's own URL field factories.
 */
export const virtualFieldsPlugin: Plugin = (config) => ({
  ...config,
  collections: config.collections?.map((collection) => {
    const deps = collectVirtualFieldInputs(collection.fields)
    if (Object.keys(deps).length === 0) return collection

    return {
      ...collection,
      hooks: {
        ...collection.hooks,
        beforeOperation: [
          ensureVirtualFieldDeps(deps),
          ...(collection.hooks?.beforeOperation ?? []),
        ],
      },
    }
  }),
})
