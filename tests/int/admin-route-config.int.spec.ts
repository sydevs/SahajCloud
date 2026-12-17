import { formatAdminURL } from 'payload/shared'
import { describe, expect, it } from 'vitest'

import { adminUrl } from '@/lib/utilities/adminUrl'
import { getServerUrl } from '@/lib/utilities/serverUrl'
import configPromise from '@/payload.config'

/**
 * #851 — in-panel hrefs and `adminUrl()`'s `adminRoute` are `/admin` literals: nothing here
 * reads `routes.admin` and nothing sets it, so setting it now would move the panel and strand
 * every literal, with nothing to say so until someone clicked. One literal breaks with no href
 * wrong: `isAdminPath` (`plugins/login/token.ts`) refuses a landing path outside `/admin/`.
 */
describe('admin routes', () => {
  /**
   * `admin.routes` is a second namespace, defaulted separately, and two `adminUrl()` callers
   * spell one of its segments — the reset mail's `/reset/:token` and the invitation's `/account`.
   * Moving either points the mail at no view at all (#320): the recipient lands on the login form
   * and nothing errors. Joined through `formatAdminURL`, as `manager-auth-urls.spec.ts` does.
   */
  it('are the defaults every literal assumes', async () => {
    const config = await configPromise
    const path = '/collections/events/1'

    expect(config.routes.admin).toBe('/admin')
    expect(adminUrl(path)).toBe(
      formatAdminURL({ adminRoute: config.routes.admin, path, serverURL: getServerUrl() }),
    )
    expect(config.admin.routes.account).toBe('/account')
    expect(config.admin.routes.reset).toBe('/reset')
    // `admin-view-auth-guard.spec.ts` hardcodes `login` and `unauthorized` instead of booting a
    // config (#1030); `manager-signin-page.int.spec.ts` forces `login` through
    // `MANAGER_SIGNIN_PATH`, and `unauthorized` is pinned nowhere else.
    expect(config.admin.routes.login).toBe('/login')
    expect(config.admin.routes.unauthorized).toBe('/unauthorized')
  })
})
