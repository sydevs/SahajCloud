---
name: admin-access
description: Sign in to the SahajCloud admin panel on a Railway PR preview or in production — including the break-glass sign-in link when mail delivery is down, and turning a link into ADMIN_TOKEN for a remote seed run.
---

# Admin access by environment

Local dev needs no sign-in: see "Admin Access" in the root `AGENTS.md`.

| Environment        | How you get in |
| ------------------ | -------------- |
| Railway PR preview | Open `https://pr-<n>.cloud-preview.sydevelopers.com/admin/login` and sign in with GitHub — only a `sydevs` member is let through (Cloudflare Access). The page then lists every account in that preview, with its kind and what it manages, and one click signs you in as any of them. Railway's own address for the preview is shut: a browser read there is sent on to the fixed one, and anything else refused. What decides that is Railway's environment name plus the Worker's shared secret, never the request's own `Host`. The address is no longer a credential, so there is nothing to keep secret; a preview signs any manager in because the gate in front of it decided who may ask (`src/plugins/previewAdmin`, `src/middleware.ts`). |
| Production         | A sign-in link, delivered by email. `ADMIN_PASSWORD` no longer opens anything — `POST /api/managers/login` is closed here too. **When mail delivery is down, `pnpm tsx scripts/signin-link.ts <email>` prints the same link.** That is the whole break-glass path, and it is deliberately a script rather than a route: it grants nothing to anyone not already holding `DATABASE_URL` and `PAYLOAD_SECRET`. **For a remote seed run, `pnpm tsx scripts/redeem-signin-link.ts '<link>' --seed <script>` turns the link into that run's `ADMIN_TOKEN` instead** (`seeds/AGENTS.md`).                                                                                                                                                                  |
