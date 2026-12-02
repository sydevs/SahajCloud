# Database Migrations

**Development** uses Postgres with `push: true` (Drizzle auto-syncs the
schema — no `pnpm db:migrate` step locally). **Production** applies
migration files automatically, in-process on server boot, via
`prodMigrations` in `src/payload.config.ts`
(`postgresAdapter({ prodMigrations: migrations })`). Point `DATABASE_URL` at
a running Postgres (Docker or Railway) for local dev.

> **History footnote.** This app moved from Cloudflare Workers + D1 (SQLite)
> to Railway + Postgres (infra #466). The 36 old D1 migrations were
> deleted — they imported `@payloadcms/db-d1-sqlite` and do not apply to
> Postgres. Only the **data** migrated 1:1, via a one-off ETL script that
> has since been deleted (#1169). The schema restarted from a fresh
> Postgres baseline, `20260606_050852_initial_schema.{ts,json}`. This is the
> only place this history is recorded — do not re-add it elsewhere. Postgres
> migrations are real transactional DDL (every statement in a migration
> commits or rolls back together, foreign keys can defer, `ALTER TABLE`
> renames/retypes a column directly). The old SQLite/D1 constraints no
> longer apply.
>
> **Second squash (2026-11-17).** The 137 Postgres migrations that followed
> collapsed into one baseline, `20261116_181127_merge_main_snapshot_10.{ts,json}`
> — the name of the newest migration that was on `main`, on purpose (see
> "Squashing the chain"). The old files, and the worked examples cited below,
> are in git history: `git show c70081c0:src/migrations/<name>.ts`.

## Creating a migration

`pnpm db:migrations:create` aliases `pnpm payload migrate:create` (see
`package.json`). Pass the name as the first argument.

**Try it non-interactively first. Hand off to the user only if it would
become interactive.** It has exactly two interactive prompts (verified
against Payload 3.86.0 / drizzle-kit 0.31.7):

1. **Blank-migration confirm** — fires only with no schema changes.
   `--skip-empty` suppresses it (a no-op when changes exist).
2. **Rename-vs-create prompt** — fires on an ambiguous column change (a
   drop+add that looks like a rename). No flag bypasses it, and either way
   no files are written. It reads raw keypresses from a **terminal**, not
   from stdin, so a pty answers it where a redirect cannot — see below.
   How it ends depends on what stdin is: with no stdin at all it **hangs
   indefinitely** and only a timeout catches it, while `< /dev/null` is an
   EOF it reads as an abort, so the command exits **0** having printed the
   prompt and written nothing. Both outcomes are in the table below.

Run:

```bash
timeout 300 pnpm db:migrations:create <name> --skip-empty < /dev/null
```

(No `--` separator — pnpm forwards args as-is, and a literal `--` reaches
Payload and breaks its flag parsing.)

⚠ **The bound must clear the command's own boot time, or exit 124 stops
meaning anything.** This command boots the whole Payload config before it
looks at the schema. Measured at **2m08s** in a cloud sandbox, twice, exit 0
both times. Below that, a slow boot returns 124 and the table below reads it
as the drizzle prompt. 300s is the current bound, about 2.3× the measured
boot. If a run exceeds it, **raise the bound**. Never revert to a shorter one
and read the resulting 124 as a hang.

⚠ **The number is part of the permission string. Change both, attended.**
`.claude/settings.json` allows one literal prefix — `Bash(timeout 300 pnpm
db:migrations:create:*)` — so a bound changed here and not there matches no
rule. An unattended run then waits on an approval prompt it cannot answer:
a hang with no exit code at all. `.claude/` is under Protected Paths, so that
edit needs an attended session, in the same pass as this one.

⚠ **It needs no database.** It diffs the config against the newest `.json`
snapshot in this folder. So it runs, and is worth running, wherever the repo
is checked out. A missing Postgres is not a reason to skip the contract.

Then classify the outcome:

| Outcome | Signal | Action |
| --- | --- | --- |
| Migration created | exit 0, new `.ts` + `.json` pair | Read the DDL first (false positive below), validate (migration-validator skill), check for duplicate DDL (snapshot trap below), commit both files |
| No schema changes | exit 0, no new files, newest `.json` already has the column | Report it. Not an error |
| Silent CLI death | exit 0, no files, no output, column **absent** from the snapshot | The CLI died silently — see below. Do **not** conclude "no changes" |
| Prompt refused | exit 0, no files, the rename-vs-create prompt visible in the output | The same as an interactive hang: re-run it with `python3 scripts/migrate-create-pty.py <name>`. `< /dev/null` is an EOF the prompt's TUI can read, so it exits before the timeout rather than hanging — measured on #999's second rename |
| Interactive hang | exit 124, no new files | Re-run it with `python3 scripts/migrate-create-pty.py <name>` (below). Hand the command to the user only if that still cannot answer the prompt |
| Partial write | exit 124, lone `.json` (no `.ts`) | Delete the orphaned `.json`, then hand off as above |
| Other error | exit ≥ 1 with output | Surface the error. Do not retry blindly |

### A table rename crashes drizzle-kit — the patch is already applied

`Cannot read properties of undefined (reading 'columns')`, exit ≥ 1, no files
written, whenever a migration renames a table that also has altered columns —
which is every collection rename. `applyPgSnapshotsDiff` hands
`preparePgAlterColumns` the raw pre-rename snapshot, so the table is looked up
under its new name and comes back undefined.

`patches/drizzle-kit@0.31.7.patch` fixes it, wired through `patchedDependencies`
in `pnpm-workspace.yaml`. Still unfixed upstream through 0.31.10, and
`@payloadcms/db-postgres` pins drizzle-kit to exactly 0.31.7 — which is why
`payload` and `@payloadcms/db-postgres` carry exact versions, not carets. Floating
either onto a release with a different drizzle-kit leaves the patch matching
nothing, and this crash returns.

⚠ **The whole Payload family carries exact versions for that reason, not just
those two.** `@payloadcms/next`, `richtext-lexical`, `ui`, the plugins and
`typescript-plugin` all carry the same exact version as `payload`. Payload does
not support a mixed-version family, so leaving the rest on carets meant one
`pnpm update` could put `@payloadcms/next` a minor ahead of a pinned `payload`
— a break with no patch involved. Bump them together, in one commit, and
re-check the patch key against the drizzle-kit that release pins.

The patch does not remove the rename-vs-create **prompt**, which is answered as
below rather than handed off.

### Answering the rename-vs-create prompt without a person

The prompt reads keypresses from a controlling terminal, so `< /dev/null` and a
piped newline both leave it unanswered — but `pty.fork()` gives it one, and
`\r` then takes the highlighted default. The default is `create column` for
every column, which is the right answer whenever the change really is a drop
plus an add. **Read the generated DDL before you commit it**: a prompt answered
wrongly writes a `RENAME COLUMN` that carries the old column's data into the
new one.

`scripts/migrate-create-pty.py` is that driver:

```bash
python3 scripts/migrate-create-pty.py <name>    # --timeout 300 by default
```

It always passes `--skip-empty`, and exits with pnpm's own status, or 124 at
its deadline, so the outcome table above reads it unchanged. The prompt fires
once per ambiguous column, for the UP statements and again for the DOWN ones —
four times for #968's one added and three dropped columns — so the driver
answers every prompt, each after a quiet period rather than a fixed delay. It
ends by printing how many it answered.

⚠ **`.claude/settings.json` allowlists it as `Bash(python3
scripts/migrate-create-pty.py:*)`.** Run it in exactly that form — `cd … &&`,
`timeout`, or `python3 -I` in front matches no rule, and an unattended run
then stalls on an approval prompt. The deadline is a flag, not part of the
prefix, so raising it needs no attended edit. Renaming the script does.

### "Migration created" has a false positive too — read the DDL first

A migration whose every statement drops and recreates the five `*_tz` enum types
changes no table and no column — it only reorders the `SupportedTimezones`
members. `src/lib/timezones/index.ts` imposes a stable order and
`tests/unit/timezone-options.spec.ts` pins it, so a reorder nobody asked for
turns that spec red first (#722).

**A widening looks exactly like a reorder**, so still check. Adding one zone
also drops and recreates all five enums, and deleting a widening is the
crash-loop this file exists to prevent. Compare the member list the new `.ts`
writes against the newest committed `.json` snapshot, as **sets**:

- Same set, different order — a reorder. Do not commit it until you know why the
  list moved.
- Any member added or removed — a real change. Keep it, and update the pin in the
  same commit. Usually a `@vvo/tzdb` bump — but confirm that from the lockfile. A
  **shorter** list with no dependency change means the module fell back to a
  host-dependent source. That is a bug in this checkout, never a schema change,
  and must not be committed.

### Shrinking an enum needs two hand edits, and both are load-bearing

Removing a value from a Postgres enum is the one generated migration that
cannot be committed as emitted. `migrate:create` writes the rebuild —
`SET DATA TYPE text`, `DROP TYPE`, `CREATE TYPE` without the value, then
`SET DATA TYPE <enum> USING "value"::<enum>` — and both halves of it are wrong
for a database that holds the value:

- **`up` needs the rows gone first.** That final cast throws
  `invalid input value for enum <type>: "<value>"` on any surviving row, which
  aborts the boot migration and crash-loops the deploy. Put the `DELETE` (or the
  `UPDATE` to the replacement value) **above** the rebuild, while the column is
  still the enum, so the literal is still a valid member to compare against.
- **`down` must rebuild, never `ALTER TYPE … ADD VALUE`.** The generator emits
  the `ADD VALUE`, which is legal in a transaction — but Postgres refuses to let
  the *same* transaction use the value it added (`unsafe use of new value`,
  `New enum values must be committed before they can be used`), and a migration
  runs in one. So a `down` that re-inserts rows carrying the value has to create
  a fresh type instead, exactly as `up` does.

Both were measured against a throwaway database, not reasoned about.
`20261102_213524_derive_atlas_roles.{ts,json}` is the worked example (squashed away; read it at `c70081c0`).

### "Exit 0, no new files" is ambiguous — check the snapshot

It means either *no schema changes* or *the CLI died silently* (exit 0, zero
bytes on stdout and stderr — `payload/bin.js` runs `void start()` with no
`.catch()`). Trusting the wrong reading ships a schema change with no
migration — a prod crash-loop on boot, not a silent no-op.

Disambiguate against the newest snapshot (the schema the *next* migration
diffs against). If your new column is missing from it, no migration
captured it:

```bash
python3 -c "import json,pathlib,sys;print(sorted(json.loads(pathlib.Path(sys.argv[1]).read_text())['tables']['public.<table>']['columns']))"   "$(ls -t src/migrations/*.json | head -1)"
```

If it is absent, escalate: preload the env and redirect stdout to a file
(piping through `tail`/`grep` loses the output), and if that still shows
nothing, drive `payload.db.createMigration()` directly from `node --import
tsx/esm` with an `unhandledRejection` handler. Both worked in PR #642 where
`dangerouslyDisableSandbox` alone did not — see the
`payload-cli-dies-silently-in-sandbox` memory for the full ladder (this trap
is shared with the `payload-cli` skill).

## Running locally

```bash
pnpm payload migrate          # apply pending migrations to DATABASE_URL
pnpm payload migrate:down     # roll back the last migration
```

Never pipe through `| tail` or run in the background — you lose visibility
into progress and any interactive prompts.

## Production workflow

1. Run `pnpm db:migrations:create` locally. Commit both files.
2. On the next deploy, Railway boots the app. `prodMigrations` applies
   pending migrations before the server starts.

No separate migration step exists — build, start, and migrate happen in one
process.

## File requirements

Both files are required per migration: `.ts` (the migration logic) and
`.json` (the Drizzle schema snapshot, used for rollback). For a **data-only**
migration (no schema change), copy the previous migration's `.json` and
rename it to the new timestamp — this keeps the snapshot chain intact.

## Reviewing generated migrations

Before deploy, scan each new `.ts` against the **whole applied chain**, not
just the pending batch (see the snapshot trap below). A repeated `CREATE
TABLE`/`CREATE INDEX`/`ADD COLUMN` for schema already introduced earlier
means: stop, then trim or regenerate. `IF NOT EXISTS` only recovers from a
replay — it is not a substitute for a clean delta.

### "Unmerged" does not mean "unapplied" — Railway deploys every push

A migration is **applied somewhere** the moment its branch is pushed —
Railway runs `prodMigrations` on every PR preview's boot. So regenerating a
migration (deleting it and reissuing under a new timestamp) is safe only
**before the branch has ever deployed**.

Do it later, and the preview keeps the old migration's *columns* but no
`payload_migrations` row naming the new one — the new migration then
re-runs and fails on its first `ADD COLUMN`, crash-looping the app on boot
(#633: canonical migrations were regenerated after four pushes had already
deployed them). **A clean-database test cannot catch this** — it needs a
database that ran the *old* migration.

To reshape a migration that already deployed, pick one:

- **Reset the environment** (`railway environment delete
  SahajCloud-pr-<n> --yes`) — the next push recreates it from prod.
  Preferred: no hand-edited schema.
- **Stack a new migration** instead, and accept the add-then-change churn.

Never reach for `ADD COLUMN IF NOT EXISTS` to paper over this — it ships
weaker DDL to production for one disposable preview.

**Reading a failed preview deploy.** A Railway *project* token only sees
`production`. The CLI's own user session can read PR-environment logs
(`~/.railway/config.json` → `user.token`, against
`backboard.railway.com/graphql/v2`, `deploymentLogs(deploymentId, limit)`).
The deployment id is in the Railway check's URL on the PR.

### Never generate a migration (or types) with `E2E_TEST=true`

That flag disables several plugins, including the usage plugin (`trackUsage`
/ `resetUsage` tasks). A migration generated under it produces a schema
**missing those tasks**. The next real `migrate:create` then diffs against
the gap and emits `ALTER TYPE … ADD VALUE 'resetUsage'` for a label that has
existed since the initial schema — which throws `enum label … already
exists` and aborts the boot migration on deploy (#633).

Symptom: a generated migration adds an enum value you did not introduce.
Cross-check it against the whole chain — `grep -ln resetUsage
src/migrations/*.ts` shows where it was really created. Use a different flag
if you need to skip an unrelated check. This one corrupts the artefact you
are generating.

### `generate:types` silence means "no change," not "done"

It writes nothing when it believes the output already matches disk, so a
genuinely new field can be missing from `src/payload-types.ts` after an
apparently successful run. Force it when in doubt:

```bash
rm src/payload-types.ts && pnpm payload generate:types
```

### The out-of-order snapshot trap (duplicate re-emission)

`migrate:create` diffs against the **newest-by-filename-timestamp** `.json`
snapshot, not the last entry in `index.ts`. Migrations authored on parallel
branches can merge out of timestamp order, leaving the newest-by-timestamp
snapshot **stale** — the next `migrate:create` then re-emits DDL that is
already applied, and replaying it fails and aborts the boot migration on
deploy (#566).

- If a generated migration contains DDL you did not just cause, suspect
  this: grep the repeated table/column names across `src/migrations/*.ts`
  to find the earlier migration that already ships them.
- A freshly generated migration's snapshot reflects the full current
  schema, so once one lands with the highest timestamp, the chain heals.
- After merging parallel branches that both add migrations, verify the
  highest-timestamp snapshot contains both branches' schema before
  generating the next migration.

**Healing it: keep the snapshot, empty the DDL.** When every statement the
run emitted is already applied — check each one against the whole chain, not
a sample — the `.ts` is worthless and the `.json` is exactly what the chain
needs, because it was generated on the merged tree. Replace `up`/`down` with
empty bodies, say in a docblock which migrations already ship the DDL, and
keep the file's timestamp so the snapshot stays newest.
`20260914_175014.{ts,json}` is the worked example (squashed away; read it at `c70081c0`). Then prove it healed:
`timeout 300 pnpm db:migrations:create <probe> --skip-empty < /dev/null`
must write no files.

⚠ **One heal is enough, however many times the branch merges `main` after it.**
`migrate:create` reads the newest snapshot alone, so an earlier heal's own
snapshot is never diffed against again. Delete it and keep the newest rather
than stacking one heal per merge — each carries a full snapshot, and three of
them put about 59,000 lines in one review (#1261).

⚠ **CI cannot catch a duplicate-DDL migration.** `push: !isProduction` in
`src/payload.config.ts` means dev and the test lanes sync the schema with
Drizzle push and never replay this chain. Only a Railway boot runs
`prodMigrations`, so a green CI run is silent about the whole folder.

When adding a required relationship field to an existing table, keep the SQL
column nullable unless the migration also backfills every row before
enforcing `NOT NULL` — old rows may still be hydrating after deploy.

If a field is added and renamed before deploy, check the generated rebuild:
Drizzle can emit `SELECT new_column FROM old_table`, which fails because the
old table only has the previous name. Prefer a guarded `ALTER TABLE ...
RENAME COLUMN` for that narrow case.

## Squashing the chain

**When.** The chain is painfully long (the 2026-11 squash replaced 137 files and
a 3.8 MB tree), and only then. It is a cleanup, never a prerequisite. Do not
squash to hide a bad migration: a database that already applied it keeps its
effect.

### The failure this design prevents

Production's `payload_migrations` table holds the **names** of every migration
it applied. `migrate` runs any file whose name has no row. A baseline under a
new name therefore looks pending in production, tries to `CREATE TABLE` tables
that exist, and the boot-time `prodMigrations` run aborts: a crash-loop on every
restart. Nothing in CI catches it, because CI and every test lane build the
schema with `push`, and a PR preview boots an empty database.

### The naming rule

**The baseline's file name is exactly the name of the newest migration on `main`
at the moment of the squash**, `.ts` and `.json`, and `index.ts` lists only it.
Production (and any database fully migrated on `main`) already holds that name,
so it sees nothing pending and never runs the baseline. A fresh database has no
row and runs the baseline whole. Never give the baseline a new timestamp, and
never rename it later — its own `down` guard compares against that name as a SQL
literal, so a rename disarms the guard silently.

### Procedure

1. **Settle the facts first.**
   - Production has applied the newest migration on `main`: read it, never write
     it (`SELECT name, batch FROM payload_migrations ORDER BY id DESC LIMIT 5`,
     over the public proxy in a `default_transaction_read_only=on` session). Also
     compare the full list of names to `ls src/migrations/*.ts`.
   - `gh pr list --state open` and the files of each: list PRs that add a
     migration (see merge timing).
   - Check the old chain for data inserts (`grep -l -E 'INSERT|UPDATE|DELETE'`),
     then dump the data of a freshly migrated database. Only `payload_migrations`
     rows means the baseline is DDL only. Anything else must be reproduced in
     `up`.
2. **Generate, do not hand-write.** In a worktree off `origin/main`: `git rm` every
   migration `.ts` and `.json`, set `index.ts` to `export const migrations = []`,
   run `pnpm db:migrations:create baseline --skip-empty < /dev/null` against a
   throwaway database, then rename the two new files to the newest old name and fix
   the three names in `index.ts`. The generated `.json` must equal the old newest
   snapshot except for `id`.
3. **Keep the `down` guard.** A rollback of the baseline on a database that applied
   the old chain would drop its whole schema and leave 136 stale rows. The baseline's
   `down` refuses when `payload_migrations` holds a non-dev **name older than the
   baseline's**. ⚠ Not a row count: `migrate:refresh` reverses `getMigrations`'
   `-batch,-name` order, so it runs the baseline's `down` **first**, deleting no row
   beforehand — a count then refuses a healthy post-squash database as soon as a
   second migration exists.
4. **Delete what imported the old files**: an integration spec that imports a
   one-shot migration's `up` goes with it, and `migration-down-cascade.spec.ts`
   only asserts there is at least one file.

### What must hold before it merges

Each against a throwaway database, dropped afterwards. CI proves none of them:
every lane builds the schema with `push`.

- **Same schema.** `pg_dump --schema-only` of a fresh database migrated on
  `origin/main` and of one migrated on the baseline. Normalise statement order
  and the column order inside each `CREATE TABLE` first — an `ADD COLUMN`
  appends where a baseline lists the final order. Only an old table rename's
  leftover object names may differ; explain any other line.
- **An old-chain database sees nothing pending.** `migrate:status` lists the
  baseline as `Yes`, `migrate` runs nothing, and a `NODE_ENV=production` boot
  (the real `prodMigrations` path) logs no `Migrating:` line.
- **No drift.** `pnpm db:migrations:create probe --skip-empty < /dev/null` writes
  no files.
- **A fresh boot works**, and the preview fixture loads on it with zero failures
  (`NEXT_RUNTIME=nodejs`, a non-production `RAILWAY_ENVIRONMENT_NAME`).
- **The guard fires where it should and nowhere else.** `migrate:down` refuses on
  an old-chain database and leaves the schema; `migrate:down` then `migrate`
  round-trips on a baseline-built one.

### Merge timing (the rule that makes this safe)

1. **Merge only after production has applied the newest migration on `main`**,
   and the baseline's name is that migration. If `main` gained a migration since
   the branch was cut, redo the squash: the name is stale.
2. **No other migration-adding PR may merge between this PR's base and its
   merge.** The baseline holds exactly the schema as of its base. A migration that
   lands in between is not in the baseline's DDL or its `.json`, so the merge
   either conflicts in `index.ts` or, resolved by keeping both, leaves a fresh
   database running the baseline and then that migration against a snapshot that
   never saw it: the next `migrate:create` re-emits its DDL. Redo the squash on the
   new `main` (and its newest name).
3. After merging, an open PR that adds a migration must rebase: delete its
   old-chain context, keep its own migration, and regenerate its `.json` against
   the baseline (`pnpm db:migrations:create`) so the snapshot chain starts from the
   baseline. Reset its preview (below).

### Environments that applied only part of the old chain

A database that holds some old names but **not the baseline's name** sees the
baseline as pending and crashes on its first `CREATE`. Who can be in that state:

| Database | State | What to do |
| --- | --- | --- |
| Production | Has the newest name (verified before merge) | Nothing |
| A Railway PR preview whose branch was cut before the squash and has deployed | Holds an older subset | Reset it: `railway environment delete SahajCloud-pr-<n> --yes`; the next push recreates it empty, and the fixture reloads |
| A preview of a PR that adds its own migration, after it rebases onto the squash | Holds old names plus its own | Same reset |
| A local dev database built by `push` | Holds only the `dev` row (batch -1), no names | Nothing; it never applied migrations |
| A local database built by `pnpm payload migrate` | Holds the old names | Fully migrated on `main`: nothing. Behind `main`: drop and recreate it, then `pnpm payload migrate` |
| Test databases (`payload_test`, CI) | `push`, never migrations | Nothing |

### How Payload treats `payload_migrations` rows with no file (3.93)

Read from `payload/dist/database/migrations` and `@payloadcms/drizzle/dist`, and
run against a database that applied the old chain:

| Command | After the squash |
| --- | --- |
| boot (`prodMigrations`), `migrate` | Walks the **files** only. A row with no file is ignored; nothing errors |
| `migrate:status` | Lists the files only. Orphan rows are invisible |
| `migrate:create` | Reads only the newest `.json` here. Rows play no part |
| `migrate:down` | ⚠ Takes the latest **batch** and runs `down` newest name first. Without the baseline's guard it would drop the entire schema, then throw `Migration <x> not found locally.` for the next orphan row. The guard refuses first |
| `migrate:refresh` | Exits 1 at the oldest orphan row (`not found locally`) before changing anything |
| `migrate:reset` | Reaches the baseline's `down`, which the guard refuses |
| `migrate:fresh` | Works: drops the database, then runs the baseline. Use it to reset a local database |

Never run `migrate:down`, `migrate:refresh` or `migrate:reset` against production.

## Augmenting generated migrations

**Default: don't.** Hand-editing has repeatedly caused FK / table-rebuild
bugs (polymorphic FK renames, `_rels` rebuilds, versioned-table companion
drift). A clean post-deploy resync is cheaper than a broken migration.

Augment only when the migration fails without the edit, or the user has
explicitly asked for it. If a spec calls for a data backfill inside the
migration, surface the trade-off to the user rather than deciding it
yourself — backfills-in-migration have historically caused FK issues. A
post-deploy sync/job is often safer.

⚠ **A translation key change needs no migration at all** — since #1317, not
only an addition. `reconcileEnglishDefaults` carries a `renamedFrom` key's words
across, fills an absent default (a plural key's forms included) and replaces
English that still holds the default a previous boot wrote. It runs from `onInit`
on every boot, after the migrations. A **retired** key needs nothing at all: the
validated shape is open, so it is left where it is
(`src/fields/translationsField.ts`). Writing any of this by hand is the
convention #1218 and #1317 retired between them — three near-identical copies in
48 hours started it. `src/globals/AGENTS.md` owns the three steps and their
guards.

⚠ **One ordering trap, and the answer is a deploy boundary rather than a
migration:** a `renamedFrom` whose old column the same deploy **drops**. The
migrations run first, so the column the rename would read is gone before
`onInit` — and locally `push: !isProduction` drops it before `onInit` too,
whatever the chain says. So **never drop a retired group's column in the deploy
that retires it.** Leave the column, let that boot's rename read it, and drop it
in a later deploy. The snapshot keeps the column until that deploy, which is what
makes `db:migrations:create` emit the drop then. Past that deploy the
declaration outlives the column, which is why the pass checks
`information_schema` before it selects one.

⚠ **A new leaf _group_ is still DDL**: it is one jsonb column on both
`<global>_locales` tables, which `push` adds locally and only a generated
migration adds in production. Run `db:migrations:create` for it.

⚠ **A hand-written migration imports from `@/lib/migrations/` and nowhere else
in `src/`.** A file here is frozen once it merges, so shared SQL cannot live
beside the first migration that needed it. `src/AGENTS.md` owns that rule.

⚠ **No backtick may appear inside the SQL, a `--` comment included.** The whole
statement block is a JavaScript template literal, so one backtick closes it and
`tsc` reports `TS1005: ',' expected` on a line that reads as valid SQL. Name a
column in double quotes, and write "the down migration" rather than quoting a
symbol.

When you do edit, change only what is necessary — no defensive NULL-ing, no
cleanup the FK cascade already handles. Design features so an unpopulated
new column degrades gracefully until a follow-up job hydrates it.
