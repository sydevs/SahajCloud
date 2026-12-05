import type { PayloadRequest } from 'payload'

// shortcut: deep import — payload-oapi publishes no `exports` map, so a bump that moves this file
// breaks `/api/openapi.json` itself. Re-check it, and the one in `tests/utils/openapiDocs.ts`, on
// the next bump; upgrade both once the package exports the generator.
import { generateV31Spec } from 'payload-oapi/dist/openapi/generators.js'

import { rootEndpoints } from '@/endpoints'
import type { ProjectSlug } from '@/payload-types'

import { openapiOptions } from './openapiOptions'
import { filterSpec, rootEndpointPathsFrom, type OpenAPISpec } from './specFilter'

type SpecRequest = Pick<PayloadRequest, 'payload' | 'protocol' | 'headers'>

/** The unfiltered document, as payload-oapi's own `/openapi-raw.json` serves it. */
export async function generateSpec(req: SpecRequest): Promise<OpenAPISpec> {
  return (await generateV31Spec(req, {
    ...openapiOptions,
    authEndpoint: '/openapi-auth', // Required by generator for security schemes
    filters: {},
    apiBasePath: null,
  })) as OpenAPISpec
}

/**
 * The document `/api/openapi.json` serves: payload-oapi's generated spec, filtered to what a
 * `project`'s clients may call. Imported from the generator's internals so the route needs no
 * request back into its own server.
 */
export async function generateFilteredSpec(
  req: SpecRequest,
  project: ProjectSlug | null,
): Promise<OpenAPISpec> {
  const rawSpec = await generateSpec(req)

  // Root endpoints (`config.endpoints`) belong to no collection, so their paths are exempted from
  // project filtering — see `rootEndpointPathsFrom`. ⚠ The repo's own list, not
  // `payload.config.endpoints`: sanitize adds Payload's auth routes there, and `/api/access`
  // would then publish to every project.
  return filterSpec(rawSpec, {
    project,
    rootEndpointPaths: rootEndpointPathsFrom(rootEndpoints, req.payload.config.routes.api),
  })
}
