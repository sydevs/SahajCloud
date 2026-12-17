import { isAbsolute, relative } from 'node:path'

import { describe, expect, it } from 'vitest'

import { findInImportGraph, SRC } from '../utils/importGraph'

/**
 * Nothing the Payload config reaches may import the `react-dom/server` barrel. Sibling of
 * `client-bundle-safety.spec.ts`: Railway builds this app, not CI, so the barrel type-checks and
 * passes every test, then fails the deploy. Turbopack refuses it anywhere in an app graph, and
 * every endpoint hangs off `payload.config.ts`. Only the barrel — `server.edge` renders the same.
 */
const FORBIDDEN = 'react-dom/server'

describe('the Payload config graph', () => {
  it('imports no react-dom/server barrel', () => {
    const hit = findInImportGraph(`${SRC}/payload.config.ts`, (spec) =>
      spec === FORBIDDEN ? { spec } : null,
    )

    // Only the chain's first link is a file; every other is the specifier a
    // caller wrote, which is what a reader needs to find the import to cut.
    expect(
      hit && hit.chain.map((link) => (isAbsolute(link) ? relative(SRC, link) : link)),
      `${FORBIDDEN} is refused in an app graph — import react-dom/server.edge instead`,
    ).toBeNull()
  })
})
