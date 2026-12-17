#!/usr/bin/env node
/**
 * Create a manager directly against the database (#840).
 *
 * ⚠ **This is the only way to bootstrap an empty `managers` table.** Managers hold no password,
 * so `create-first-user` answers `Forbidden` like every other local-strategy operation, and
 * `admin.autoLogin` needs a row that already exists. A fresh database has none to invite the next.
 *
 * Writing through the local API with `overrideAccess: true` is what lets it run with no session:
 * the routes are closed, the database is not.
 *
 * Usage: `pnpm tsx scripts/create-manager.ts <email> [name]`.
 * Env vars required: DATABASE_URL, PAYLOAD_SECRET (as for any Payload CLI run).
 */
import { loadEnvFiles } from '@/lib/utilities/loadEnvFiles'

import { loadPayloadWithoutSchemaChanges } from './lib/payloadBoot'

async function main(): Promise<void> {
  const [email, name] = process.argv.slice(2)
  if (!email) {
    console.error('Usage: pnpm tsx scripts/create-manager.ts <email> [name]')
    process.exit(1)
  }

  loadEnvFiles()
  // The boot changes no schema, so run this once the app has booted against the database and
  // built its tables — on a new environment, after the first deploy.
  const payload = await loadPayloadWithoutSchemaChanges()

  const existing = await payload.find({
    collection: 'managers',
    where: { email: { equals: email.trim().toLowerCase() } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  })

  if (existing.docs[0]) {
    console.error(`A manager already exists for ${email} (id ${existing.docs[0].id}).`)
    process.exit(1)
  }

  const created = await payload.create({
    collection: 'managers',
    data: {
      email,
      name: name ?? email,
      type: 'admin',
      // Created accepted: nobody can send the first manager an invitation. Every manager after
      // it belongs in the admin panel, accepting their own emailed invitation.
      _verified: true,
    },
    // No invitation: an assignment would queue one, and a first admin has
    // nothing assigned to them yet.
    disableVerificationEmail: true,
    overrideAccess: true,
  })

  console.log(`Created admin manager ${created.email} (id ${created.id}).`)
  console.log('Sign in at /admin with "Email me a sign-in link".')
  process.exit(0)
}

void main()
