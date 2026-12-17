import type { Payload } from 'payload'

import { managersLogin } from '@/collections/Managers/login'
import { railwayEnvironmentName } from '@/lib/env/deploymentEnvironment'
import { isPreviewEnvironmentName, PREVIEW_ADMIN_ADDRESS } from '@/lib/preview/proxy'
import type { LoginCollectionConfig } from '@/plugins/login'
import { isProductionDeployment } from '@/plugins/storage/previewIsolation'

/**
 * The Railway preview's own admin account, and the environments that sign a manager in
 * without a mail (#662, #840).
 *
 * ⚠ **The address is not a credential**: Cloudflare Access and the shared-secret gate
 * (`src/middleware.ts`) settle who may ask, so `PREVIEW_ADMIN_ADDRESS` is a committed constant.
 */

/**
 * What the gate reads. Passed in rather than read from `process.env`, so the
 * unit lane can drive every combination.
 */
export type PreviewAdminGateInput = {
  /** Railway's environment name, or `undefined` off-Railway (local, CI, test). */
  environmentName: string | undefined
  /** True only on the canonical production environment. */
  isProduction: boolean
}

/**
 * Two conditions, each excluding a place this must never happen:
 *
 * - **On Railway at all.** `environmentName` is `undefined` for local dev, CI and the test
 *   lanes, none of which sits behind Access — an open enumeration oracle there.
 * - **Not production.** `isProductionDeployment()` reads Railway's environment name, never
 *   `NODE_ENV`: a preview runs `NODE_ENV=production`, the trap that once sent preview mail
 *   through Resend to real addresses.
 *
 * An unknown environment answers `false`: a preview nobody can sign in to is loud and the
 * smoke lane catches it, where an oracle on the live site would be silent.
 */
export function managersSignInDirectly({
  environmentName,
  isProduction,
}: PreviewAdminGateInput): boolean {
  return isPreviewEnvironmentName(environmentName) && !isProduction
}

/**
 * The same answer, for the live environment. Read through
 * {@link managersLoginHere} and {@link previewSignInHere}, never spread by hand
 * — `loginPlugin` itself knows nothing about Railway.
 */
export const previewSignInHere = (): boolean =>
  managersSignInDirectly({
    environmentName: railwayEnvironmentName(),
    isProduction: isProductionDeployment(),
  })

/**
 * `managersLogin` as this environment serves it: with `previewAutoSignIn` on a
 * Railway preview, without it everywhere else.
 *
 * ⚠ **Every caller of `issueMagicLink` for managers takes its config from here**
 * — the plugin (`src/payload.config.ts`, the test harness) and the sign-in page's
 * Server Action. The page once passed the bare `managersLogin`, so the request
 * endpoint signed the preview admin in while the form an actual person uses
 * mailed them a link instead.
 */
export const managersLoginHere = (): LoginCollectionConfig => ({
  ...managersLogin,
  previewAutoSignIn: previewSignInHere(),
})

/**
 * Reconcile the preview's admin account: present, an admin, and accepted.
 *
 * Runs from `onInit`, so on **every** deploy of a preview, after the boot
 * migrations. A preview's Postgres volume outlives its deploys, so an account
 * created once would otherwise keep whatever state that first boot gave it.
 *
 * **`_verified: true` is not optional.** `Managers` configures `auth.verify`, and
 * the JWT strategy yields no user while that flag is false — the session the
 * sign-in page mints would authenticate nobody.
 *
 * Never throws: a preview that cannot seed its admin still boots, and the smoke lane reports it.
 */
export async function seedPreviewAdmin(payload: Payload): Promise<void> {
  if (!previewSignInHere()) return
  const email = PREVIEW_ADMIN_ADDRESS

  try {
    const { docs } = await payload.find({
      collection: 'managers',
      where: { email: { equals: email } },
      limit: 1,
      depth: 0,
      // Nothing is signed in during `onInit`, so access would filter this out.
      overrideAccess: true,
    })
    const existing = docs[0]

    if (existing) {
      await payload.update({
        collection: 'managers',
        id: existing.id,
        data: { type: 'admin', _verified: true },
        overrideAccess: true,
      })
    } else {
      await payload.create({
        collection: 'managers',
        data: { email, name: 'Preview Admin', type: 'admin', _verified: true },
        overrideAccess: true,
      })
    }
    payload.logger.info(`[previewAdmin] ${existing ? 'reconciled' : 'created'} ${email}`)
  } catch (error) {
    payload.logger.error(
      { err: error },
      `[previewAdmin] could not provision ${email} — the preview will boot without a ` +
        'usable admin, and the smoke lane will report the sign-in failure.',
    )
  }
}
