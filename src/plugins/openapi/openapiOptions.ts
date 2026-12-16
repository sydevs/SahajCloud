import type { openapi } from 'payload-oapi'

import { CUSTOM_ENDPOINT_SCHEMAS } from './endpointSchemas'

type PluginOptions = Parameters<typeof openapi>[0]
type Spec = Parameters<NonNullable<PluginOptions['adjustGeneratedSpec']>>[0]

/**
 * The options both spec routes generate with: payload-oapi's own
 * `/openapi-raw.json` and the filtered `/openapi.json`
 * (`src/app/(payload)/api/openapi.json/route.ts`), which calls the generator
 * directly and so would otherwise drift from this one.
 */
export const openapiOptions = {
  openapiVersion: '3.1',
  authEndpoint: '/openapi-auth',
  filters: {},
  apiBasePath: null,
  metadata: {
    title: 'Sahaj Cloud API',
    version: '1.0.0',
    description: `REST API for Sahaj Cloud CMS - We Meditate content management.`,
  },
  adjustGeneratedSpec: (spec: Spec) => {
    spec.components ??= {}
    spec.components.schemas = { ...spec.components.schemas, ...CUSTOM_ENDPOINT_SCHEMAS }
    nameComponentsValidly(spec)
    restoreFindByIdResponses(spec)
  },
} satisfies PluginOptions

/**
 * payload-oapi names each component and `operationId` after a collection's label, spaces removed,
 * so `Website / App` names one `Website/App`: not a legal component name, and a `$ref` to it reads
 * as a path into a component called `Website`.
 */
function nameComponentsValidly(spec: Spec): void {
  const valid = (name: string) => name.replace(/[^\w.-]/g, '')
  const components = (spec.components ?? {}) as Record<string, Record<string, unknown>>
  for (const [kind, entries] of Object.entries(components)) {
    components[kind] = Object.fromEntries(
      Object.entries(entries).map(([name, value]) => [valid(name), value]),
    )
  }
  const visit = (node: unknown): void => {
    if (typeof node !== 'object' || node === null) return
    for (const [key, value] of Object.entries(node)) {
      if (typeof value !== 'string') visit(value)
      else if (key === 'operationId') Object.assign(node, { operationId: valid(value) })
      else if (key === '$ref') {
        const [, prefix, name] = /^(#\/components\/\w+\/)(.+)$/.exec(value) ?? []
        if (prefix && name) Object.assign(node, { $ref: prefix + valid(name) })
      }
    }
  }
  visit(spec)
}

const MUTATE_RESPONSE_REF = /^#\/components\/responses\/Mutate(\w+)Response$/

/**
 * shortcut: payload-oapi 0.3.1 documents `GET /{collection}/{id}` with the `{ message, doc }`
 * envelope a write returns, but `findByID` answers the bare document — as 0.2.5 documented it.
 * Drop this once a release documents the read as `<Name>Response` again.
 *
 * Only an operation still pointing at the envelope is touched, and only when both components it
 * restores exist, so a fixed upstream turns this into a no-op rather than a second bug.
 */
export function restoreFindByIdResponses(spec: Spec): void {
  const responses = spec.components?.responses ?? {}
  for (const [path, item] of Object.entries(spec.paths ?? {})) {
    if (!path.endsWith('/{id}') || !item?.get?.responses) continue
    const ok = item.get.responses['200']
    const name = ok && '$ref' in ok ? MUTATE_RESPONSE_REF.exec(ok.$ref)?.[1] : undefined
    if (!name || !(`${name}Response` in responses) || !(`${name}NotFoundResponse` in responses)) {
      continue
    }
    item.get.responses = {
      ...item.get.responses,
      200: { $ref: `#/components/responses/${name}Response` },
      404: { $ref: `#/components/responses/${name}NotFoundResponse` },
    }
  }
}
