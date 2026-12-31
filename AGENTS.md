# AGENTS.md

This file guides AI coding agents working in this repository.

**Supported agents**: Claude Code, OpenAI Codex, Cursor, and other AGENTS.md-compatible tools.

> `CLAUDE.md` is a symlink to this file, for Claude Code. Every nested guide below is paired the same way. Claude-specific features (hooks, skills, commands) stay in `.claude/`.

## Documentation

Subsystem guidance loads two ways, by whether its scope is one directory:

- **Nested `AGENTS.md` guides** — for a subsystem that is one directory subtree. It loads when an agent reads a file there (a `CLAUDE.md` symlink sits beside each one). Run `find src tests scripts seeds -name AGENTS.md` for the inventory.
- **`docs/rules/*.md`** — for a pattern that spans directories. Each file has `paths:` frontmatter and loads on a matching file. `.claude/rules/` holds symlinks to these files, not copies: a write under `.claude/` triggers Claude Code's Protected Paths guard and stalls an unattended run. Run `ls .claude/rules/` for the inventory.
- @docs/code-style.md — global code style, loaded every session. ⚠ An `@` import loads only outside backticks: inside a code span it is plain text.
- **`docs/environment.md`** (environment variables, Railway configuration), **`docs/architecture.md`** (storage, collections, the Payload config, and where each subsystem's guide lives) and **`docs/stack.md`** (which tool does each job) — read on demand; none loads on its own.
- **`.claude/skills/`** — local workflow skills. Run `ls .claude/skills/` to list them.
- **[DEPLOYMENT.md](DEPLOYMENT.md)** — deployment documentation.

## Overall Instructions

- Ask before you edit or close a GitHub PR or issue, and before you create or edit an issue. `gh api` is pre-approved and no permission rule guards `issues/`, so nothing prompts you: ask anyway. A new PR needs no prior approval. An unattended loop run has nobody to ask, so it routes what it finds by the `workflow` plugin's `start-run` rules instead, and those win there.
- After a previous session: state what was already decided, check the context, then proceed only once the intent is clear.
- Use a specialized tool for research: `mcp__cloudflare-docs__*`, `mcp__sentry__*`, and `gh api` for GitHub. Use WebFetch only where none covers the site.
- **Payload docs**: check the `payload` skill first. Otherwise call `mcp__payloadcms-docs__list_doc_sources`, then `mcp__payloadcms-docs__fetch_docs`. Never fetch `payloadcms.com` directly. For research over 3+ pages, dispatch an `Explore` subagent so the main thread fetches only the synthesized answer.

## Admin Access

Admin panel: `http://localhost:{PORT}/admin/login`, once the dev server runs.

**A manager has no password.** `loginPlugin` sets `auth.disableLocalStrategy` on `managers` (#840), so `POST /api/managers/login`, the reset, the verify and the unlock routes all answer 403 — Payload closes them, not us. A human signs in with an emailed link, requested at `/admin/login` — the plugin replaces Payload's login view with `src/components/admin/SignIn`, which also confirms every delivered link.

**Local dev needs no link either.** `src/payload.config.ts` auto-logs in as `CONTACT_EMAIL` (`contact@sydevelopers.com` unless set) outside production and E2E runs. `admin.autoLogin` lives inside the JWT strategy, so it never touches the login operation and survives the switch. If you still see the login form, that manager is missing: the dev-server script creates it with a worktree's new database (`devServer.onFirstStart` in `.claude/workflow.json`); anywhere else, create it as **A fresh database has no manager** says below.

**To use the local admin as somebody else**, start the server with `NEXT_PUBLIC_CONTACT_EMAIL=<their email>`, for example the fixture's region manager `rafael.quintero@fixture.invalid`. ⚠ That run writes the address into `src/payload-types.ts`: `git checkout -- src/payload-types.ts` before you commit.

⚠ **That auto-login also shadows a local API-client read.** The dev server authenticates every request as the auto-login manager, whatever credential it carries, so a `clients` key sent at `localhost` is read as a manager and a client-contract check there proves nothing — the client `select` gate never fires. Send `DisableAutologin: true` beside the API key to be read as the client (`docs/rules/api-clients.md`).

**Signing in on a Railway PR preview or in production** (including break-glass when mail is down): the `admin-access` skill.

**Support can sign in as a manager in production** to debug their access: the admin whose email is `CONTACT_EMAIL` gets a "Sign in as this manager" button on any active manager's page, and a banner with Exit while it lasts (`src/plugins/login/impersonation/AGENTS.md`).

**A fresh database has no manager to invite the first one.** `pnpm tsx scripts/create-manager.ts <email>` writes one through the local API, which the closed routes do not gate. Payload's own `create-first-user` is `Forbidden` like every other password route.

## Essential Commands

The `/workflow:start-*` and `/workflow:continue-pr` commands below give each worktree its own server, port and database, and show you a change running there. By hand, `pnpm dev` takes port 3000. Override with `PORT=4000`. `SAHAJCLOUD_URL` derives from `PORT`.

- `pnpm test:unit` — the unit lane, no Payload bootstrap. About 78 s for the whole lane, so name one spec while editing (`tests/PERF.md`).
- `pnpm format:check` — Prettier. `pnpm lint` checks no formatting, so the lean gate and CI run both.
- `pnpm knip` — files nobody imports, exports nobody uses, dependencies nobody needs. A CI gate,
  not part of the lean gate. **Delete** the code, or **drop the `export` keyword** where the name
  is read only inside its own file. Where the reader is outside this compile, say which kind:
  a whole file that is copied into a consumer repo takes an `ignoreIssues` entry in
  `knip.jsonc`, **with its reason beside it**; one symbol takes a `@public` JSDoc tag naming its
  reader — another repo, or a migration nobody has written yet. Never a folder, and never a
  file written by hand only for this repo.

Locally, run lint, `pnpm test:unit`, and the integration spec for the area you changed. Let CI run the full suite. See `docs/rules/testing-reqs.md` for the tier policy and the CPU rules (never run test commands, or a test and a build, in parallel).

Wrap a slow command in `timeout` only when needed. Other values trigger a permission prompt: `timeout 600 pnpm build`, `timeout 300 pnpm test:*`, `timeout 120 pnpm generate:*`.

## Code Editing

See `docs/code-style.md` for the naming table, and `src/types/AGENTS.md` for type organization.

## Quick Reference

- **`src/payload-types.ts`** is generated — never edit it (`pnpm generate:types` rewrites it).
- **Seed scripts** — see [seeds/AGENTS.md](seeds/AGENTS.md).
- **Migrations** — `src/migrations/`, see its `AGENTS.md`. **Operator scripts** — `scripts/`, see its `AGENTS.md`.

## Development Workflow

To add a migration: create it locally, commit it, and it auto-applies on the next deploy. Run `timeout 300 pnpm db:migrations:create <name> --skip-empty < /dev/null` first. This suppresses the blank-migration prompt and catches drizzle's rename-vs-create prompt, which hangs on non-TTY input. On exit 124, classify by the outcome table in `src/migrations/AGENTS.md` before retrying: with nothing written, re-run it as `python3 scripts/migrate-create-pty.py <name>`, which answers that prompt over a pty; with a lone `.json` left behind, delete that orphan first. Read the DDL for a stray `RENAME`. That table also says why the bound is 300 and not lower.

### Git Commands

- Run git commands from the project root. Avoid `git -C <path>` for paths inside this project. Sibling repos in `~/Documents/WeMeditate` are exempt: `git -C <sibling>` and `cd <sibling> && git …` are fine for cross-repo work.
- Commits use [Conventional Commits](https://www.conventionalcommits.org/): `<type>(<scope>): <subject>` — e.g. `feat(lectures): split into Lectures + LectureClips`. Match recent `git log` style when unsure.

## PR workflow (3 phases)

Batch CI runs: do not push, and so retrigger CI, on every small change.

1. **Start** — `/workflow:start-change` for a small change, a ticket or a bug; `/workflow:start-feature` for anything larger; `/workflow:continue-pr` for an open PR. Each shows you the change running before it pushes.
2. **Adjust** — commit each follow-up change locally as you go, and push them together in step 3. This is the one exception to "commit only when asked".
3. **Finalize** — `/workflow:finalize-pr` ships the batch and opens or refreshes the PR. See the finalize-pr skill in the `workflow` plugin for the exact pipeline.

These skills come from the `workflow` plugin (`sydevs/claude-workflow`), enabled in `.claude/settings.json`. Per-repo variation — the lean gate, the contract step, security-review trigger paths, the autonomy allowlist — lives in `.claude/workflow.json`.

**Before pushing**: run the Tier 2 lean gate plus the integration spec(s) you touched. See `docs/rules/testing-reqs.md` for the tier policy. Run `.claude/skills/pr-prep/check.sh` — the `leanGate` in `.claude/workflow.json`, which `/workflow:finalize-pr` runs as its gate step. Its `--full` flag runs Tier 3's full suite and the build locally, for debugging a red CI run. Otherwise let CI run the full suite and the build.

## Continuous Integration

### A conflicted PR runs no CI

If `main` moves and your branch conflicts, GitHub silently schedules zero CI runs for it (#632, #653). Diagnose first, before you wait on a run that will never come:

```bash
gh pr view <n> --json mergeable,mergeStateStatus
```

`CONFLICTING` / `DIRTY` means: resolve the conflict before CI can run. Merge `origin/main` in, resolve, then push — never close and reopen the PR, and never push an empty commit. (why: sydevs/claude-workflow docs/why.md#a-conflicted-pr-schedules-zero-ci-runs)

## Deployment

See [DEPLOYMENT.md](DEPLOYMENT.md) for the full documentation.

- **Deploy**: push to the branch. Railway builds and deploys it. Migrations apply in-process on Payload's first boot, via `prodMigrations` in `src/payload.config.ts`.

## Project Structure

Standard Next.js + Payload layout under `src/`. One directory sits outside it: **`preview-proxy/`**, the Cloudflare Worker in front of every Railway preview, deployed by hand and never from CI — the pull request shipping a change to it gates its own preview, so a broken Worker deployed from inside that PR could not be fixed from inside it. See **`src/AGENTS.md`** for the `src/` layout and where new code belongs (`plugins/` vs `jobs/` vs `lib/` vs an owner's folder). Tests live under `tests/` — see **`tests/AGENTS.md`** for the lanes and where a new spec belongs.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
