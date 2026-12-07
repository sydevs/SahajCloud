import type { Endpoint } from 'payload'

import { generateCustomEndpoints } from 'payload-oapi/dist/openapi/customEndpoints.js'

import { collections } from '../../src/collections'
import { rootEndpoints } from '../../src/endpoints'
import { globals } from '../../src/globals'

type Declaring = { slug: string; endpoints?: unknown }

const pathsOf = (owners: readonly Declaring[], prefix: string) =>
  owners.map((owner) =>
    generateCustomEndpoints(
      `${prefix}/${owner.slug}`,
      owner.slug,
      owner.endpoints as Endpoint[] | false | undefined,
    ),
  )

/**
 * The path items payload-oapi generates from every endpoint's `custom.openapi`, built with the
 * plugin's own function from the raw configs. ⚠ Raw, not sanitized: `buildConfig` appends
 * Payload's own routes to the same `endpoints` arrays in place, so a spec that also imports the
 * config would read those too (`openapi-endpoint-coverage.spec.ts`).
 */
export const documentedPaths = (): ReturnType<typeof generateCustomEndpoints> =>
  Object.assign(
    {},
    ...pathsOf(collections as readonly Declaring[], '/api'),
    ...pathsOf(globals as readonly Declaring[], '/api/globals'),
    generateCustomEndpoints('/api', 'custom', rootEndpoints),
  )
