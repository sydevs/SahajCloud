import { describe, expect, it } from 'vitest'

import { isValidProject } from '@/plugins/access'

/**
 * `isValidProject` gates `POST /api/managers/set-project` through a zod refine. #671 is the
 * `in` → `Object.hasOwn` fix; `tests/int/set-project-endpoint.int.spec.ts` holds the 400 it makes.
 *
 * The predicate narrows to the generated `ProjectSlug`; the runtime check reads `PROJECTS`, whose
 * `satisfies` clause holds the two together inside `pnpm typecheck`, so no pin is needed here.
 */

describe('isValidProject', () => {
  it('accepts null — the admin "All Content" view', () => {
    expect(isValidProject(null)).toBe(true)
  })

  it('rejects the removed empty-string sentinel', () => {
    expect(isValidProject('')).toBe(false)
  })

  it('rejects inherited Object.prototype keys', () => {
    for (const key of ['toString', 'constructor', 'valueOf', 'hasOwnProperty', '__proto__']) {
      expect(isValidProject(key)).toBe(false)
    }
  })
})
