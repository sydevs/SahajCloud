# Testing

Rules for writing and running tests in this codebase.

## What to test (and what not to)

**Do test**: custom hooks (`src/collections/<Name>/hooks/`), storage utilities (URL field
factories, R2 filename sanitization), access control (`hasPermission`,
`createAccessConfig`, document-level manager access), custom field logic
(virtual fields, computed values, custom validators), document-level
permissions, business-critical workflows (usage tracking, API auth),
custom collection relationships and joins, locale-specific custom logic
(e.g. the Meditations locale filter).

**Do not test** (PayloadCMS internals): basic CRUD, field validation
(required, type checks), slug generation, localization fallback behavior,
email/auth flows, file upload mechanics, `minRows`/`maxRows` array
validation.

## Test lanes (Vitest projects)

| Lane            | Files                                              | Speed                                                                                                                          | When                                                                                                                               |
| --------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| **Unit**        | `tests/unit/**/*.spec.ts`                          | ~78 s for the whole lane; 1–3 s for one named spec, under 9 s for the specs one edit can break (4 cores — see `tests/PERF.md`) | Pure functions, no Payload bootstrap. **No** `globalSetup`/`setupFiles`.                                                           |
| **Integration** | `tests/int/**/*.int.spec.ts`, `seeds/**/*.test.ts` | bootstrap-heavy per file (full-schema push. See `tests/PERF.md`)                                                               | Calls `createTestEnvironment()`, exercises hooks/access/virtual fields/relationships. Files run in parallel (`vitest.config.mts`). |
| **Smoke (E2E)** | `tests/e2e/**/*.e2e.spec.ts`                       | Playwright (REST)                                                                                                              | Tier-3 smoke against the Railway PR preview (`pnpm test:smoke`). See below.                                                        |

⚠ **Unit and int both run in `Asia/Tokyo`**, pinned by `sharedTestEnv` in `vitest.config.mts`.
Production and CI are UTC, where code reading the host clock renders the same text an instant
would — so the whole class of defect is invisible unless the lane sits somewhere else (#1158). An
expected timestamp is therefore written as the UTC instant it should be, never copied from a run's
own output.

### When to put a test in `tests/unit/`

Put it there when it has no `createTestEnvironment()` call, doesn't touch
`payload.*` or collection operations, and is a utility, helper, factory, or
schema validator. Examples already in the codebase: rule evaluation, color
utilities, weighted sampling, the locale builder, duration extraction,
schedule RRULE/DST computations, Lexical block migration helpers,
`filterAvailableLocales`, seed pagination helpers,
unify-index-blocks migration transforms.

### Walking a convention over the admin components

A spec that enforces a convention across every registered `Cell:` or `Field:`
component takes `registeredComponents`, `resolveSpec` and `reaches` from
`tests/utils/adminRegistrations.ts` — from there, never from `importGraph`,
whose header carries both reasons. ⚠ **Assert the walk's `unresolved` is
empty**: a registration that resolves nowhere leaves the population silently
and still satisfies any floor placed under its size (#1247).

### Mounting an admin component in the unit lane

The lane is node by default. A spec that needs a DOM opts in per file with a
`// @vitest-environment jsdom` docblock on line 1 — `playbackTimeStore.spec.ts`
for a `window` listener, `preview-target-component.spec.ts` for a mounted
component. Mount with `createRoot` plus React's exported `act`; there is no
Testing Library here, and adding one is not the fix for an awkward assertion.

**Reach for it only when the behaviour lives between mounts.** Extract the pure
part first — `composeTargetUrl` is a spec with no DOM at all — and keep jsdom
for what that cannot express: what a component does on unmount, or when one
instance hands over to the next. Mock the Payload provider at the boundary
(`vi.mock('@payloadcms/ui')`), reproducing only the behaviours the component
relies on, and say in the file which ones and where you read them.

### When to put a test in `tests/int/`

Put it there when the test calls `createTestEnvironment()`, the code under
test takes a `Payload` instance as a parameter, or you need hooks, access
control, or actual collection state.

### Pattern for env-var swapping (unit lane)

Use `vi.resetModules()` + a dynamic `await import(...)` to swap env vars
between cases. Inject dependencies (`fetchFn`, `logger`) as function
arguments instead of stubbing globals, to keep tests state-clean.

Examples: `tests/unit/storage-utils.spec.ts`,
`tests/unit/cloudflare-stream-webhook.spec.ts`.

## Keeping specs cheap to change

A spec that restates what the source already says is edited every time the source grows, in
commits that never touched its subject. These rules keep that cost down.

1. **Never pin a count or a list the source already enumerates.** Derive the expected value from
   the source export (`LOCALES`, `CACHE_TTLS`, `buildDefaultNotificationPreferences()`), or assert
   a floor or containment. _Exception:_ a security allowlist, where an extra entry is the bug —
   the wired auth routes in `login-plugin.spec.ts`, `PUBLIC_CREATE_PATHS`, the cacheable globals —
   uses `toEqual` against a literal and says why in a comment.
2. **No doc quotes lane counts, and no spec pins them.** File and test counts live only in
   `tests/PERF.md`, recorded with a measurement. A PR that adds a spec edits no doc for it.
3. **Assert copy once.** In an email or document spec, keep at most one wording assertion per
   template, where the wording is the contract. Elsewhere assert structure: the href, the locale
   picked, a value present. A URL passed in as a fixture is neutral (`https://cloud.test/x?t=1`),
   not a real route.
4. **One home for a matrix.** A pure function's edge cases live in one unit spec. A mounted
   component, a second unit spec, or an int spec proves the wiring with one or two cases and does
   not re-run the matrix.
5. **A structural check needs both directions.** Replacing per-item cases with one derived check
   covers the direction it asserts and no other. Documented ⊆ registered catches a stale entry;
   registered ⊆ documented catches a missing one, and only the second is why the per-endpoint
   cases existed. State which direction each case holds.
6. **Absorb shape changes in one place.** When a spec calls its subject in more than about ten
   places, wrap the call in a local helper (`renderHtml` in the email specs). When you delete a
   module, delete its spec in the same PR, and treat a module only tests import as dead code.

### The usage-meter cases: which are regression tests, and which are contract pins

`tests/int/usage-tracking-dedup.int.spec.ts` enumerates every client-reachable read route. Which
of its cases would catch a regression was **measured**, by reverting each half of the fix — so it
is not re-derivable from the file, and lives here.

- **Remove the per-request cell** and seven go red, at 2, 2, 2, 4, 4, 2 and 6: related-lectures,
  related-meditations, by-narrator, sitemap, the seo region route, the `webPath` read, and the
  cell case itself.
- **Remove the two root endpoints' `countClientRead`** and exactly one goes red, at 0: the seo
  **root** route. The sitemap's own reads count it anyway, so its call is a floor rather than the
  only count.
- Five of the eleven route cases pass under **both** reverts: `/songs`, both `/for-audience`
  feeds, `/for-user`, and `geojson`. With these fixtures each reaches exactly one metered read,
  and `geojson` is meant to. They are **contract pins**, not regression tests: they go red if a
  route ever counts 0 or 2, which is why the file names every route rather than only the ones
  that were wrong.

Two client-reachable routes are absent, for opposite reasons. `POST /api/clients/report` counts
nothing by design, because `clients` is excluded from the usage plugin. A client's registration
`POST /api/user-submissions` counts 1, through the gate's own events lookup, and is a write path
the spec's reads do not cover (`docs/rules/api-clients.md`).

## Running tests locally

**"Tests no tests" on a file you just edited means the spec doesn't
parse** — not that no case matched. Vitest reports a syntax error in a
spec as an empty file, which reads like a config problem. Re-run without
piping through `grep` to see the real error, or run `pnpm exec tsc
--noEmit -p tsconfig.test.json`. (The real cause once: an unescaped
apostrophe inside a single-quoted test name — `it('renders keys in the
collection's order', …)`.)

Reserve the full `pnpm test:int` / `pnpm build` for reproducing a red CI
check. See `docs/rules/testing-reqs.md` for the local-vs-CI split.

## Checking "coverage gap" claims

When an issue or PR description claims behavior is under-tested, **check
the claim before writing the test**. Grep the existing suite — a
surprising share of "gaps" are already covered, and writing redundant
tests is the #1 form of scope creep on test-audit work.

```bash
rg -l "RRuleTemporal|DST|timezone" tests/
rg -l "filterMeditationsByLocale|locale.*filter" tests/
grep -E "^\s*(it|describe)\(" tests/unit/schedule-hooks.spec.ts
```

If existing cases already cover the claim, document that finding in the PR
description and move on. Add a test only when you can point to a specific
behavior the existing suite does not assert.

Real example from #281: the claimed schedule-DST gaps were already
covered by `schedule-hooks.spec.ts`. The actual gap was OpenAPI
DELETE/PATCH filtering across every content collection.

## Writing Payload-backed tests

Use `createTestEnvironment()` from `tests/utils/testHelpers.ts`. **Call it
only once per file** — multiple calls cause Payload global-state conflicts
(`TypeError: Cannot read properties of undefined`). Use nested `describe`
blocks to organize cases inside a single environment.

## Typed fixtures

Fixtures must be typed against the real schema for `pnpm typecheck:tests` to
catch anything, so `tests/utils/testData.ts` exports two helpers. Prefer
them over `Record<string, unknown>`, a bare object literal, or `as any`:

| Use                         | For                                             |
| --------------------------- | ----------------------------------------------- |
| `createData<'slug'>({ … })` | Anything you hand to `payload.create` as `data` |
| `FixtureOverrides<Doc>`     | The param type of a spec's own fixture helper   |

```typescript
import { createData, testData, type FixtureOverrides } from '../utils/testData'

const createRegion = (data: FixtureOverrides<Region>) =>
  payload.create({
    collection: 'regions',
    data: createData<'regions'>({ level: 'country', label: 'Region', ...data }),
  })

createRegion({ level: 'center' }) // TS2322 — 'center' was renamed to 'venue' (#605)
```

Each is needed for a different reason:

- **`createData`** — Payload derives the create `data` type from the
  _output_ doc, so fields it fills itself (`slug`, …) are still demanded
  on input. Omit one and `tsc` falls through to the draft-create overload
  and reports `Property 'draft' is missing`, which points nowhere near the
  real problem.
- **`FixtureOverrides<T>`** — every field is optional at _every_ depth.
  `Partial<T>` relaxes only the top level, so passing a group would
  otherwise oblige you to fill in its `defaultValue`-backed subfields.
  Unknown and mistyped properties still error at any depth, which is the
  part worth keeping.

Two more shared helpers: `runTaskHandler(task, { payload, … })`
(`tests/utils/taskRunner.ts`) invokes a job task without the queue and
returns its generated output type — don't hand-roll
`Parameters<typeof Task.handler>[0]`, which can't compile because
`handler` is `string | TaskHandler`. And `idOnlySelect()`
(`tests/utils/testHelpers.ts`) is the minimal `select` an API-client read
can pass. `select: {}` is **not** equivalent — the client gate rejects an
empty select with a 400.

⚠ **`testData.createManager`'s result is not an authenticated user.** It is the
create response, so its `managedPages`, `managedRegions` and `managedEvents` joins are empty —
and the derived roles are read off exactly those, so a manager listed on a
region _after_ the fixture was built holds no role as far as that object is
concerned, and the case passes for the wrong reason. `testData.authUser(payload,
manager)` re-reads them the way Payload's JWT strategy does. Use it whenever a
spec decides access for a listed manager (`docs/rules/access.md`).

A third, for one narrow job: `storeInvalidEvent(payload, id, patch)`
(`tests/utils/storeInvalidEvent.ts`) puts an event into a state its own
validators refuse, which no `payload.create` or `payload.update` can reach.
It seeds the main row **and** the `latest: true` version row, because
`updateByID` loads the document it is about to change from that version —
seed only the main row and the case passes for the wrong reason.

A fourth: `setLifecycleState({ payload, collection, id, data })`
(`tests/utils/lifecycleFixtures.ts`) puts a document at a lifecycle state
beneath the hooks. Each lifecycle's guard refuses a state change that names no
writer (#1121), and most states a case needs to **start** from are nobody's to
write twice — a reviewer's own decision, or a ladder step the job reaches over
weeks. ⚠ **Setup only.** A case asserting that a writer may make a move has to
make the move, through that writer's own path, or it asserts nothing about the
guard; where the writer is what the case stands in for, name it with
`withActor` (`@/lib/stateMachine/actor`) on the write's own `context` instead.
⚠ **A `create` cannot use it, and needs `withActor` instead.** Only a machine's
`opensAt` — `verified` for a class, `pending` for a submission — opens to a
create that names nobody, so a fixture authoring any other state names
`import`, the actor for a file that decides. `testData.createEvent` already
does; a spec's own create helper declares it once, where its own creates do.
⚠ It cannot seed an array column — Payload generates each row's own id — so a
case needing both splits into an ordinary update for the array and this for the
state.

A fifth, and the only one for raw SQL: `withSchema(payload, (tx) => …)`
(`tests/utils/withSchema.ts`) runs a statement against this suite's own schema.
⚠ **Every raw statement in this lane goes through it.** A spec that qualifies a
table itself, or sets `search_path` outside a transaction, lands on whichever
pooled connection answered — so it reads `public`, where the suite has no
tables, and the case passes having changed nothing. It returns the body's
value, so an assertion reads a row back the way the code under test wrote it.

A sixth, for which pages a service reads: `placePages(payload, service, { pages, tags })`
(`tests/utils/servicePages.ts`) sets a configuration's Page tags and names pages in its first
list of pages, beneath validation. ⚠ **Setup only**: it proves what placement derives, never the
configuration's own validation or the cache purge on its save. A website or app key reads no page
until a suite places some.

### Driving the REST API from the integration lane

`createRestClient(env)` (`tests/utils/restRequest.ts`) issues authenticated
requests through `handleEndpoints` — Payload's public REST entry point, the
same one `@payloadcms/next`'s `REST_GET` calls. Reach for it **only** when
the behaviour under test lives in the REST layer and nowhere else. The
local API is faster and is right for everything else.

`createRestClientAs(env, manager)` does the same as any manager, and the
returned caller takes `(path, { method, json })` for a POST or DELETE.
**A third thing lives only in the REST layer: how `req.locale` is DERIVED.**
A spec that builds `req` by hand and hardcodes `locale: 'en'` cannot see a
request that names no locale at all — Payload then resolves the _default_
locale, and per-locale role gates deny anyone whose roles live elsewhere.
That is #701, and `frames-by-narrator` / `user-submissions-review` cover it
by authenticating a French-only manager and varying `?locale=`.

`createAnonRestClient(env)` sends no credential, and `createRestClientWithAuth(env, headers)`
sends whatever one you hand it — a `Cookie`, for what a magic-link redirect
returns. ⚠ Anonymous is a **property under test** for the two `managers`
magic-link routes, the opposite of the warning below: authenticating there
would hide exactly what the spec asks. Every client returns the response's own
`headers`, so a spec can read a 302's `Location` and `Set-Cookie`.

Two things live only there, and both are why this exists (#684): **root
`afterError` hooks** (`databaseErrorPlugin`) run inside
`payload/dist/utilities/routeError.js`, which the local API throws
straight past — `payload.find()` surfaces the raw `DrizzleQueryError`, not
the 400. And the **`config.debug` redaction** that decides whether an
error body is the real message plus a stack, or `Something went wrong.`

`createTestEnvironment({ debug })` selects that flag (default `false`,
i.e. production's value) and returns the suite's `config`, which the
client needs. The helper marks the suite admin `_verified` and mints it a
session with `createSession` (`@/plugins/login`) — the
JWT strategy's `_verified` gate yields no user otherwise, and access
control answers **403 before any query runs**, so an anonymous request
never reaches Postgres at all. **Nothing under `tests/` calls `payload.login`,
and nothing can**: `loginPlugin` sets `disableLocalStrategy` on `managers`
(#840), so that operation answers `Forbidden` to everyone.
`manager-passwordless.int.spec.ts` is where that refusal is asserted; every
other suite authenticates with `createSession`.

⚠ **One environment per file still holds, and here is what violating it
looks like.** `getPayload` caches per config, so a second
`createTestEnvironment()` in the same file returns the **first**
instance — a pair of suites meant to compare two `debug` values would
silently assert one of them twice. It surfaces as the second call failing
to create its admin (`The following field is invalid: email`), because it
lands in the first suite's schema. Use two spec files, as
`error-disclosure.int.spec.ts` and `error-disclosure-debug.int.spec.ts`
do.

## Test file organization

Check `collections-smoke.int.spec.ts` (one reachability canary per content-bearing collection) before writing a dedicated `[collection].int.spec.ts`. A new file is only for collection-specific custom behaviour — never duplicate smoke coverage.

## Common testing patterns

### Upload collection filename assertions

Payload appends numeric suffixes to prevent collisions. Match with regex,
not an exact string:

```typescript
// ❌ Exact match — fails when a collision suffix is added
expect(song.filename).toBe('audio-42s.mp3')

// ✅ Regex pattern allowing an optional suffix
expect(song.filename).toMatch(/^audio-42s(-\d+)?\.mp3$/)

// For filenames with dots in the name
const escapedName = format.name.replace('.', '(-\\d+)?\\.')
expect(song.filename).toMatch(new RegExp(`^${escapedName}$`))
```

### An image a meditation will name comes from `createMeditationThumbnail`

A plain `createMediaImage` leaves it untagged, so the gate refuses the create and the suite's
`beforeAll` dies with it (#1329).

### Upload fixtures pass a raw `Buffer`, never a `Uint8Array` view

`payload.create`'s `file.data` reaches parsers that call `Buffer`-only methods.
`probeImageSize` measures SVG, BMP, ICO, TIFF and JXL with `readUInt32BE` and
`toString(encoding, start, end)`, and `validateISOBaseMediaFile` sniffs an
`audio/mp4` or `audio/x-m4a` container the same way. A view throws
`TypeError: data.readUInt32BE is not a function`, surfaced as Payload's generic
`FileUploadError`, so it reads as a broken fixture file rather than a wrong type.

PNG, JPEG, GIF and WebP survive a view because Payload hands those to
`image-dimensions`, which accepts one. That is why `createMediaImage` passed a
view for years without anyone noticing (#871).

Declare the content type a browser would send, too — `image/${extension}` gives
`image/svg` and `image/jpg`. `IMAGE_MIMETYPES` in `tests/utils/testData.ts`
holds the `images` spellings, pinned to that collection's allowlist by
`tests/unit/image-fixture-mimetypes.spec.ts`. Payload overwrites the declared
value with the type it sniffs, so a wrong entry is invisible to every upload
assertion — pin a fixture's claims in the unit lane or not at all.

### Mock user objects for visibility tests

The bypass function checks `user.collection === 'managers'` before
`user.type === 'admin'`. A mock user **must** include `collection`:

```typescript
// ✅ bypass recognizes admin
const mockAdmin = { collection: 'managers', type: 'admin', currentProject: 'wemeditate-web' }
expect(hiddenFn({ user: mockAdmin as any })).toBe(false)

// ❌ bypass won't grant admin access — missing collection
const mockAdmin = { type: 'admin', currentProject: 'wemeditate-web' }
```

### PayloadCMS field sanitization

PayloadCMS sanitizes field configs during initialization — `localized:
true` is removed when the parent is already localized, or when
localization is disabled. That affects how you test:

```typescript
// ❌ Direct check on sanitized config — the property has been removed
const field = payload.globals.config.find((g) => g.slug === 'my-global')?.fields[0]
expect(field.localized).toBe(true) // FAILS

// ✅ Functional test — proves localization works
await payload.updateGlobal({ slug: 'my-global', locale: 'en', data: { field: 'English value' } })
await payload.updateGlobal({ slug: 'my-global', locale: 'cs', data: { field: 'Czech value' } })
const en = await payload.findGlobal({ slug: 'my-global', locale: 'en', fallbackLocale: false })
expect(en.field).toBe('English value')
```

Unit tests on raw config output (e.g. `buildTranslationTabs()`) can check
`localized: true`, because they run **before** sanitization. Integration
tests accessing `payload.globals.config` cannot.

The test environment in `testHelpers.ts` must configure `localization`
for localized-field tests to work.

## PayloadCMS field-behavior gotchas

| Scenario                             | Wrong assumption                                 | Correct behavior                                                                                                                                                                                                                                      |
| ------------------------------------ | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hasMany` select, no values          | `null` / `undefined`                             | `[]` (empty array)                                                                                                                                                                                                                                    |
| Join field at `depth: 0`             | `{ id: number }[]`                               | `number[]` (raw IDs)                                                                                                                                                                                                                                  |
| `payload.create()` + relationship    | Returns the raw ID                               | Returns a populated object                                                                                                                                                                                                                            |
| `filterOptions` fallback             | Return `{}`                                      | Return `true`                                                                                                                                                                                                                                         |
| Mixed-collection response assertions | `.docs.map(d => d.id)` uniquely identifies a row | Each collection has its own auto-increment, so `lectures.id=3` and `lecture-clips.id=3` both exist. Filter by discriminator first (`d.type === 'lecture'`) or match on `title`/slug — a raw numeric id against a mixed pool silently false-positives. |

```typescript
// hasMany select with no values
expect(tag.timings).toEqual([]) // not toBeFalsy() / toBeNull()

// Join at depth: 0
const childIds = children.docs.map((c) => (typeof c === 'number' ? c : c.id))

// payload.create() auto-populates
const child = await payload.create({ collection: 'tags', data: { parent: parentTag.id } })
const parentId =
  typeof child.parent === 'object' && child.parent !== null ? child.parent.id : child.parent
expect(parentId).toBe(parentTag.id)
```

## Meditations locale filtering in tests

The Meditations collection has a `filterMeditationsByLocale`
beforeOperation hook that reads `req.locale` and adds `{ locale: {
equals: req.locale } }` to `find`/`count`. In local API calls, `req.locale`
defaults to `'en'`.

When testing a non-English meditation query, you **must** pass `locale`
to `payload.find()` — otherwise the hook's implicit `locale: 'en'` filter
conflicts with your explicit where clause:

```typescript
// ❌ req.locale defaults to 'en', conflicts with where locale='cs'
const result = await payload.find({
  collection: 'meditations',
  where: { locale: { equals: 'cs' } },
})
// Returns empty — no doc matches locale='en' AND locale='cs'

// ✅ pass locale so req.locale='cs'
const result = await payload.find({
  collection: 'meditations',
  locale: 'cs',
  where: { locale: { equals: 'cs' } },
})
```

## Smoke specs (`tests/e2e/`)

The Tier-3 **smoke specs** are Playwright tests that exercise the REST API
of a **deployed** environment — they do not boot a local app or own a
database.

> **They need no browser, and CI must not install one.** Every spec uses
> only the `request` fixture (`APIRequestContext`), which is plain Node
> HTTP — nothing launches Chromium, despite the `chromium` project name in
> `playwright.config.ts`. CI used to run `playwright install --with-deps
chromium`. That took **18 minutes**, blew the job's `timeout-minutes`, and
> the job reported as _cancelled_ rather than failed, which reads as
> unexplained. Verified by running the whole suite with
> `PLAYWRIGHT_BROWSERS_PATH` pointed at an empty directory: every spec
> issued real requests. If a future spec needs a page, install the browser
> in that spec's own job rather than the shared one.

#### A per-PR preview holds the fixture, and only that

Railway forks service **configuration and variables**, never volume data, so
a PR environment boots empty and then loads `src/fixture/` into itself
(#1168). CI's `Wait for the preview's fixture` step holds this lane until
`/api/health` reports `fixture: loaded`, so every pinned fixture row exists
before a spec runs.

So a spec that only needs a row to exist names it by its fixture id —
`src/fixture/ids.ts` and `src/fixture/content-ids.ts`, imported by relative
path — and a spec that tests a create or an upload makes its own row through
`tests/e2e/_helpers/fixtures.ts`. A spec must still **never** read a list and
skip when it comes back empty: that let `lectures`, `songs` and `meditations`
assert nothing for their whole lives before the fixture existed.

**Import `test` from `_helpers/smokeTest.ts` in any spec that creates a
record.** Its `trash` fixture empties in fixture teardown, which Playwright
runs even when the 60 s timeout abandons the test body — a spec cleaning up
in its own `finally` would leak rows, and Cloudflare Images uploads, on
exactly the runs that went wrong. Fixture bodies are typed against
`@/payload-types`, so `pnpm typecheck:tests` catches schema drift in seconds
rather than five minutes into a preview run.

**A skip is a failure, not a pass** (`failOnSkipReporter.ts`). With
`PREVIEW_URL` set a deployed environment answered, so nothing is
legitimately skippable, and the reporter turns the run red. Without one it
stands down: the two `error-disclosure` specs skip on purpose, because the
`localhost:3000` fallback is a development server where `debug` is on by
design. An absent preview is the CI job's `::warning` to report, below.

**`lectures` reaches a third party, deliberately.** Its parent full
lecture cannot exist without `populateFromNirmalaVidya` fetching
`mapi.nirmalavidya.org` — there is no bypass. The spec creates the clip
with `nirmalVidyaVimeoUrl` so one create covers `resolveClipParent` too,
and reports an NV failure as an NV failure rather than as a Lectures
regression. Point it at another lecture with `SMOKE_LECTURE_VIMEO_URL`
when the one it names stops being served — and take that ID from a
production full lecture, never from an embedded page video, which NV
mostly 404s. The spec's
own comment carries the two unkeyed checks that tell a dropped video apart
from a dropped route.

**A skipped smoke lane is not a passing one.** When
`get-railway-preview-url.ts` finds no preview, it exits cleanly and both
smoke steps skip, leaving the job green — so "Lint, Test & Smoke: pass"
can mean smoke never ran. CI now emits a `::warning` in that case. Read it
before trusting the check. Discovery budgets up to 12 min for the deploy
plus 5 min for health, so a slow Railway build can consume most of the job
on its own.

**A deploy that publishes no URL fails the job instead** (#661). Railway
can report `success` while the service has no domain, and that is a missing
domain, not an absent preview — so it must not skip quietly. The script
exits non-zero on the first such poll, and CI fails. `RAILWAY_RUNBOOK.md`
names which domain can be missing and what clears each. Discovery also
returns as soon as the status is terminal, so a healthy PR costs seconds,
and only a genuinely absent status still spends the full budget.

Records are namespaced by `runId()` (`SMOKE_RUN_ID` in CI). A preview
database is per-PR, but successive runs — and Playwright's own retries —
share it, so the prefix keeps a leaked record from blocking the next
attempt on a unique column.

There is no `pnpm test:e2e` script or local-boot E2E config — the old
dedicated-`e2e`-schema / port-4567 setup was removed (#499 §4).
