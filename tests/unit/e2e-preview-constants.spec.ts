import { describe, expect, it } from 'vitest'

import { CONTACT_EMAIL } from '@/lib/contact'
import { PREVIEW_ADMIN_ADDRESS } from '@/lib/preview/proxy'
import { REQUEST_MAGIC_LINK_PATH } from '@/plugins/login/endpoints/requestMagicLink'

import { PREVIEW_ADMIN, REQUEST_PATH } from '../e2e/_helpers/preview'

/**
 * ⚠ **The smoke specs import nothing from `src/`** — a shared import would pull the app's
 * module graph into the Playwright process. `@/lib/preview/proxy` is the exception, having
 * no imports of its own; `REQUEST_MAGIC_LINK_PATH` pulls Payload, so its copy may drift —
 * and a drifted route 404s, which the helper reports as a refused request, not a drift.
 */
describe('the smoke lane copies', () => {
  it('reads the address the deploy provisions, rather than restating it', () => {
    expect(PREVIEW_ADMIN.email).toBe(PREVIEW_ADMIN_ADDRESS)
  })

  it('provisions the support account, so a preview can try impersonation', () => {
    // A preview inherits production's variables, which leave the address at
    // its default — the value this lane reads too.
    expect(PREVIEW_ADMIN_ADDRESS).toBe(CONTACT_EMAIL)
  })

  it('names the route the login plugin registers', () => {
    // ⚠ Against the helper's own constant, not a literal. Comparing the
    // plugin's path to a hardcoded string passed while the helper drifted —
    // the one thing this spec exists to catch.
    expect(REQUEST_PATH).toBe(`/api/managers${REQUEST_MAGIC_LINK_PATH}`)
  })
})
