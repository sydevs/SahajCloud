# Operator Scripts

One-off scripts an operator runs by hand from their own machine: external API registration,
one-time backfills, deployment helpers. Seeds live in `seeds/`, not here. What each script does,
and how to call it, is in its own header comment — `ls scripts/` is the inventory.

## Conventions

- **Location**: `scripts/<name>.ts`. Run it with `pnpm tsx scripts/<name>.ts`. Code two scripts
  here share goes in `scripts/lib/`, not in one of them — reaching into a sibling script makes a
  CLI entry point somebody else's module.
- **Env access**: Load the env files with `loadEnvFiles` (`@/lib/utilities/loadEnvFiles`), then
  read `process.env` directly. Do not use the validated `serverEnv` module — the script runs from
  a local shell and should not require every unrelated env var to be set. ⚠ Never call
  `dotenv.config` here: the helper holds the precedence rules that keep a credential passed on the
  command line, and `tests/unit/env-file-precedence.spec.ts` refuses a second caller.
- **Safety**: Add a `--force` flag (or a dry run by default with `--apply`) to any destructive or
  state-changing script. Print a warning before it makes a change. An audit that only reports, and
  whose fix is a human decision, takes neither.
- **Pure decision half**: a script whose logic is worth testing splits it into a pure module beside
  it — no network, no clock — with a spec in `tests/unit/`. The script keeps the I/O.
- **Example**: [scripts/setup-stream-webhook.ts](./setup-stream-webhook.ts) registers the
  Cloudflare Stream webhook and prints the signing secret.

## ⚠ Any script you may point at production boots through `lib/payloadBoot.ts`

`loadPayloadWithoutSchemaChanges` runs no schema push, no pending migration and no `onInit`, and
refuses to start once the adapter stops carrying the keys that turn those off. A plain
`getPayload` under `NODE_ENV=production` applies every pending migration, so break-glass from a
feature branch would migrate production (#1138). Only a local-only script, such as the
`preview-*-emails` ones, may boot with a plain `getPayload`, to keep the dev schema push.

## Writing content to production

Ask the owner first, record by record. Take the code from the deployed commit
(`railway deployment list --service SahajCloud --json`), not from your branch, and back up each
document and its latest version before you write.

- **Run it** as `railway run --service SahajCloud -- …` with `DATABASE_URL` set to Postgres's
  `DATABASE_PUBLIC_URL`. ⚠ That proxy can drop a connection mid-write and leave the client waiting for
  ever: give the script its own time limit, pass `< /dev/null`, and log to a file.
- **A read-only run proves it first**: add `?options=-c%20default_transaction_read_only%3Don` to the URL,
  and have the script stop unless `show default_transaction_read_only` answers `on`.
- **Pass a user**: `{ ...adminManager, collection: 'managers', currentProject: null }`. Without one, or
  with the admin's stored project, `filterOptions` hides collections and valid links fail validation.
- **Publish one locale** (`src/collections/AGENTS.md`, _Publish state is per locale_), never
  `publishAllLocales`, which publishes languages nobody finished. Then read every other locale back and
  check that it did not change.
- **Compare JSON without its key order.** Postgres reorders the keys of a `jsonb` column.

## Warnings by script

- **`create-manager.ts`** — ⚠ **the only way to bootstrap an empty `managers` table**: Payload's
  `create-first-user` is `Forbidden` under `disableLocalStrategy` (#840), and `admin.autoLogin`
  needs a row that already exists. Every manager after the first belongs in the admin panel.
- **`backfill-region-points.ts`** — fills `latitude` / `longitude` for Mapbox-identified regions
  that have none, `isoCode` for countries and states that have none, and `bbox` for every place but
  a venue (what the Regions `fillRegionPoint` hook does on a save). ⚠ **A dry run until
  `--apply`.** Run against production only on the owner's go-ahead: `--apply` goes through the
  Local API, so each write runs the collection's hooks — except a row needing only its box, which
  is written below them and purges no edge cache. ⚠ The dry run asks Mapbox too, a request per
  Mapbox-identified row, so a first run over every row costs two passes. `--skip <id>` leaves out a region whose
  `mapboxId` names another place, which would otherwise take that place's code.
- **`localize-event-addresses.ts`** — names every published offline class's street and town in
  every locale, as `localizeEventAddress` does after a save. ⚠ **A dry run until `--apply`**, and
  the dry run asks Mapbox nothing: it prints the request count. Run against production only on the
  owner's go-ahead — each write is a permanent geocode (#893).
- **`localize-region-names.ts`** — names every region not yet named per locale, as a save giving
  a region its place does (`nameRegion`), keeping each region's English name. ⚠ **A dry run until
  `--apply`**, and the dry run asks Mapbox nothing: it prints the request count, one per region
  but venues and manual places. Run against production only on the owner's go-ahead — each write
  is a permanent geocode (#893). It writes below the hooks, so it purges no edge cache.
- **`clean-event-auto-titles.ts`** — re-saves every published class after its copy moved into
  translation rows: drops a stored auto-title, restamps `label` and the quality count, and lists
  every class offered in more than one language with the language its copy was filed under. ⚠ **A
  dry run until `--apply`**; run against production only on the owner's go-ahead. ⚠ **A draft is
  left alone, and `updateEventBookkeeping` is not a way around that** — the ⚠ on the script says
  why, and the copy migration is what names a draft's blank `label`.
- **`build-region-shapes.ts`** — writes `src/collections/Regions/shapes/`, the outlines the Regions
  `shape` field reads, from Natural Earth admin-0/admin-1 files. Touches no database: commit its
  output. ⚠ A file read off disk at runtime ships only because `next.config.ts` traces that
  folder; a new runtime file elsewhere needs its own entry there.
- **`signin-link.ts`** — ⚠ **production's break-glass entry** when email delivery is down (#840).
  A script, not a route, so it grants nothing without `DATABASE_URL` and `PAYLOAD_SECRET`.
- **`redeem-signin-link.ts`** — the way to authenticate a remote seed run (`seeds/AGENTS.md`). ⚠
  It spends the link and saves nothing: the session expires within hours. `--seed` runs
  `pnpm seed` and nothing else, so an allow rule on this script's prefix grants no other command.
- **`lib/cloudflare.ts`** — ⚠ throws on a `200` carrying `success: false`, so a caller that needs a
  refusal as a _value_ has to catch `CloudflareError` itself.
- **`mailpit-transport.ts`** — every `preview-*-emails` script sends through Mailpit's HTTP API,
  because a Claude routine cannot reach Mailpit over SMTP (#807).
- **`get-railway-preview-url.ts`** (run by `ci.yml`) — ⚠ healthy is not caught up: a PR pushed to
  twice in quick succession answers from the previous build, so it waits for this PR's head commit.
  ⚠ An answer with no `commit` key at all is a build older than that field, so the error names a
  stale branch head, never Railway (#1124). Which endings exit non-zero is decided in
  `railway-preview-status.ts` and its spec (#661).
- **`preview-domain.ts`** — ⚠ **never builds a Railway host**, it takes one as an argument: Railway
  appends a random suffix to some generated domains, so a constructed host turns #661's loud
  failure into a 502. ⚠ The nightly sweep is load-bearing, not hygiene: a zone holds 100 Custom
  Domains. ⚠ Deleting one does **not** remove the Advanced Certificate it generated — that is
  residue to clear by hand.
- **`preview-sleep.ts`** — ⚠ every check in `previewEnvironments` keeps production out: a settings
  update given a non-fork environment applies to every non-fork environment, so production is
  re-read before and after every write. It deploys fresh, never redeploys, because a redeploy
  reuses the old settings snapshot.
- **`select-unit-specs.mjs`** — ⚠ **`.mjs`, not `.ts`**: the hook imports it under whatever plain
  `node` the session has, with no loader. Node strips types unflagged from 22.18, so a `.ts` would
  load under this repo's floor — and would tie the hook to that floor to carry no types at all.
- **`hook-run.mjs`** — the hooks' logic lives in `scripts/` rather than `.claude/`, a protected
  path, so an unattended run can change it (#993). ⚠ **`CLAUDE_PROJECT_DIR` names the workspace for
  a session started there**, so a hook addressed through it alone was not found in a worktree.
  `.claude/settings.json` falls back to `git rev-parse --show-toplevel` when the project holds no
  hook — never the other way round, which would run any checkout's script the session wandered
  into.
- **`migrate-create-pty.py`** — ⚠ **Python, not `.ts`**: Node has no pty in its standard library.
  Allowlisted by literal prefix in `.claude/settings.json`, so renaming it strands unattended runs.
  See `src/migrations/AGENTS.md`.
