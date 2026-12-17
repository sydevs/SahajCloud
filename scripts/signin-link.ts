#!/usr/bin/env node
/**
 * Print a sign-in link for an existing manager, without sending mail (#840).
 * ⚠ **This is production's break-glass entry**: a manager holds no password and
 * `POST /api/managers/login` is closed, so an emailed link is the only way in — and email
 * delivery is exactly what fails when you need to get in. It grants nothing on its own,
 * running only where `DATABASE_URL` and `PAYLOAD_SECRET` already are, which is why it
 * stays a script: an exchange route is one env-var typo from a way in on production.
 *
 * Usage: `pnpm tsx scripts/signin-link.ts <email>`, with `SAHAJCLOUD_URL` naming the host
 * the link addresses.
 */
import { loadEnvFiles } from '@/lib/utilities/loadEnvFiles'

import { managersLogin } from '../src/collections/Managers/login'
import { loadPayloadWithoutSchemaChanges } from './lib/payloadBoot'

async function main(): Promise<void> {
  const [email] = process.argv.slice(2)
  if (!email) {
    console.error('Usage: pnpm tsx scripts/signin-link.ts <email>')
    process.exit(1)
  }

  loadEnvFiles()
  // Never a plain `getPayload`: under `NODE_ENV=production` it applies every pending migration,
  // so break-glass run from a feature branch would migrate production on the way to a link.
  const payload = await loadPayloadWithoutSchemaChanges()
  // After `dotenv`, like the config: it reaches `serverEnv`, which reads the
  // environment once, on import.
  const { mintSignInLink } = await import('../src/plugins/login/magicLinks')

  const { docs } = await payload.find({
    collection: 'managers',
    where: { email: { equals: email.trim().toLowerCase() } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
    select: { email: true, type: true },
  })

  const account = docs[0]
  if (!account) {
    console.error(`No manager exists for ${email}. Create one with scripts/create-manager.ts.`)
    process.exit(1)
  }

  // The refusal the request path applies, restated here because this one skips
  // `issueMagicLink`. An unconfirmed address needs none: spending the link
  // confirms it (`recordReached`).
  if (!managersLogin.isEligible?.(account)) {
    console.error(`${account.email} is inactive. Reactivate the manager first.`)
    process.exit(1)
  }

  // ⚠ `mintSignInLink` stamps `magicLinkIssuedAt`, and the redeem route spends a link only
  // while its issue time matches that stamp — an unstamped token would be refused on the one
  // click that matters. The link lasts `SIGNIN_TOKEN_TTL_MS`, burns on use, and replaces any
  // link already mailed.
  console.log(await mintSignInLink({ config: managersLogin, id: account.id, payload }))
  process.exit(0)
}

void main()
