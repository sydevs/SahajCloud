---
paths:
  - src/plugins/usage/**/*.ts
---

# API Client Authentication, Rate Limiting, Usage Tracking

REST authentication for third-party clients lives in the `Clients` collection plus the `usagePlugin`, which auto-applies hooks and registers one scheduled task, `resetUsageTask`. GraphQL is disabled — all client access is REST-only.

The `clients` record itself — its key, canonical ownership and embed verification, per-region `webUrl` ownership, and the mailing list — is in `docs/rules/clients.md`, which loads for `src/collections/Clients/`.

## Authentication flow

A client sends `Authorization: clients API-Key <key>`, plus an optional `X-User-ID`. Payload authenticates the encrypted key, Cloudflare's edge rate-limiting rules have already run, access middleware enforces read-only RBAC, and `usageTrackingBeforeOperationHook` counts **one** request per client request — skipping relationship-population sub-reads (#559) and, through a per-request cell, every later read of the same request (#891), as "One request, one count" below explains.

### A key that authenticates nothing is reported as its own signal (#734)

A key matching no `clients` row is denied, correctly — but it used to be reported exactly like an anonymous read, so a dead integration looked like background noise for three months. Such a denial now reaches Sentry at `error` level under its own fingerprint: search by the `key_fingerprint` tag to find every request from one credential. `keyFingerprint` is a truncated SHA-256, never the key. An anonymous 403 is unchanged.

**Both denial paths report it** (#743). Payload's error hook covers everything that throws; `requireActiveClient` covers the custom endpoints that deny by _returning_ a 403, which no hook ever sees. `source` says which one denied, and the message is one string on purpose: two spellings would split the log query. Mute the volume with a Sentry-side rule on `auth_outcome`, never in this process. Detail: `src/plugins/sentry/AGENTS.md`.

## Security

Access is permission-based via `accessPlugin` (`docs/rules/access.md`): a client needs an explicit permission for everything and gets **no delete access, ever**. Only an active client can authenticate, and keys are encrypted with `PAYLOAD_SECRET`.

### Every public write path requires Turnstile

`writeGuardPlugin` runs anti-spam checks on **client-originated** writes. `turnstile: true` in `DEFAULT_WRITE_GUARD_POLICIES` requires a solved token in the **`x-turnstile-token`** header, kept out of the document shape. The gate could only turn on once the Atlas widget sent the header (#629, sydevs/SahajAtlasWeb#182), so the two shipped in that order.

| Outcome                                                                | Status | `errors[0].code`      | Client action                                 |
| ---------------------------------------------------------------------- | ------ | --------------------- | --------------------------------------------- |
| Missing, forged, expired, or **replayed** token                        | 403    | `captcha_failed`      | Reset the challenge, retry with a fresh token |
| Our secret unset, Cloudflare unreachable, or a verdict we cannot parse | 500    | `captcha_unavailable` | Retry later — never a pass                    |

**A client that proxies the create server-side sends the visitor's address as `x-client-ip`** (#808), since siteverify's `remoteip` would otherwise name the proxy. Any key holder can set it, so it is a scoring hint, not a binding. ⚠ Whether siteverify refuses a `remoteip` that did not solve the challenge is **unverified**: Cloudflare's always-passes test secret cannot answer it. Settle it against a preview holding a real key pair, and record the `errorCodes` here.

⚠ **Tokens are single-use** — a replay is refused exactly like a forgery, so retrying with the _same_ token after any error gets a second 403.

⚠ **The gate fails closed on our own misconfiguration, on purpose.** A captcha that silently disables itself on a missing secret is worse than none, since nothing would surface the misconfiguration. There is no dev/test bypass — point `TURNSTILE_SECRET_KEY` at Cloudflare's always-passes test key locally.

**The Atlas widget's token is minted here too, on `GET /api/atlas/challenge`** (#1072), a page the widget frames because Turnstile checks the hostname of the document that renders it, so both halves of the key pair live in this service. The page renders only for a `parent` origin its allowlist admits and posts every message to exactly that origin, so a token cannot reach a page we do not serve. The endpoint's docblock carries what that allowlist holds, and why none of it is `frame-ancestors`.

### `POST /api/user-submissions` — the unified intake

One collection accepts every public write, discriminated by `type` (#723). Turnstile, the disposable-email check and the URL scan apply to all four types — the guard runs before anything reads `type`, so a policy relaxed for one type would be reachable by claiming to be that type.

Two 400 refusals are specific to it, each naming what to fix: `submission_data_invalid` for an unrecognised `type` or a `submissionData` pair this type does not accept, and `submission_type_mismatch` where the `type` disagrees with the form's `actionType` — the form being the authority on what a submission against it is.

⚠ **`senderEmail` is an input, not a stored field.** The intake turns it into the row's Registrant (`user`) and reads it back from there, which a client cannot read — so a create response carries no `senderEmail`. A new consumer should keep the address it sent rather than expect it echoed.

Every per-field refusal names the input that tripped it in `errors[0].data`. The write guard and the intake hook raise the same codes with the same shape, so a client never has to tell which of the two refused it; `captcha_failed` and `captcha_unavailable` carry no `field`, since they judge the request rather than an input.

`urls_not_allowed` also reaches `submissionData`, with two deliberate exemptions: the issue-report fields, because such a report names the page it happened on, and an answer to one of the form's **email** questions, which is validated as an address instead and so refused as `invalid_email` or `disposable_email` (#899). The exemption keys on the authored block type, so it follows whatever the operator named the field. An address's domain half is not a link in any scanned field, so `visitor@gmail.com` passes while a value carrying both still fails (#921).

A **proposal**'s `proposed` patch is scanned at screening rather than at create, so a link in it never reaches a response: the row is binned `spam` asynchronously, and nothing re-screens it. Every Events column that exists to hold an address or a link is exempt there, read off the Events config rather than listed (#920). Free text beside them is refused exactly as `submissionData` is.

Clients hold **create only**, with no update of any kind and no read at any depth or scope.

**A client cannot date its own row.** `createdAt` and `updatedAt` are dropped from every guarded write, not refused — Payload writes both itself, and a caller echoing a row back is not an attack. A backdated row would otherwise fall outside the 24h spam history and age into retention early. The strip is `writeGuardPlugin`'s, so it reaches the next client-writable collection the day a policy names it.

### What happens after the 201

A create returns `status: pending`; screening and then delivery run on the queue. A client is never told the outcome — there is no status endpoint and no callback — and the row's `activityLog` is the record a manager reads in the admin.

A **second registration from the same address for the same event updates the first** rather than adding a row (`mergeRepeatRegistration`). The 201 names that row, so a client re-sending a signup gets the identifier it got the first time, which is what keeps one calendar entry. It never folds into a `spam` or `rejected` row: each is a verdict a fresh signup must neither hide behind nor overturn. The row keeps the key it arrived on, so a repeat through a second host site does not re-attribute it.

⚠ **That `id` still answers whether a row existed.** Ids are serials and a merge names the surviving row, so a caller that notes the id of its own signup can tell an earlier row from a fresh one. It stays because it is the identifier a re-sent signup keys on; what is gone is the precise answer the timestamps gave.

⚠ **The address is matched normalized and never verified**, so that write is reachable by anyone holding a key, for any address they can name — a forged signup replaces a registrant's answers and session and has a fresh confirmation mailed to them. Overwriting a registration somebody had already confirmed therefore reports to the operators, where no caller can reach it, fingerprinted on the row at `warning`, and the row's own `activityLog` carries what was replaced. Both records expire, so a restore is only possible while they hold it.

A **registration** carrying `subscribe` in its `submissionData` spawns a linked subscribe-type row in the same request. That row is the consent record, with its own status, screening and retries — there is no `mailingListSubscribedAt` timestamp, because a timestamp recorded that somebody had consented and delivered nothing. **One row per `(user, event)`**, so re-sending an opt-in is safe and adds nothing. Offer the opt-in only where the event's `offersMailingList` is true: that is the list the row will be delivered to (`docs/rules/clients.md`), and it resolves on a single-event read only.

A new-event **proposal** is placed from its Mapbox feature ids, which intake matches against `regions.mapboxId` so its review email reaches that region's manager (#1021). An online class has no address, so its city goes in `location.placeId`. The ids are the only location input a client writes; `region` and `routingRegion` are system fields.

⚠ **Those ids are Geocoding v6's** (#893). An id picked through Search Box matches nothing, and a **venue** carries the id of its address, because v6 holds no POI layer — so a proposal naming a POI falls through to its city, which is the hook's own fallback.

## A region's own point is `latitude` / `longitude`, for every region

A client may `select` `latitude` and `longitude` on `regions` and read the region's own point, whatever its level: the coordinates a manager typed, or the point Mapbox gives its `mapboxId`, which `fillRegionPoint` (`src/collections/Regions/hooks/`) looks up on create, on an id or level change, and on any save that finds a coordinate empty.

⚠ **Null still means "no point yet", never "no such place".** A failed lookup does not block the save — the region is stored without a point and the failure is reported at `warning` — so a reader falls back instead of treating null as an error. `scripts/backfill-region-points.ts` fills the rows that predate the hook, and retries any that failed.

## A region's own extent is `bbox`, for every level but a venue

`[west, south, east, north]`: Mapbox's box for its `mapboxId`, or the box round a manual region's circle, grown to a floor so a search is never scoped to a dot. The atlas narrows its place search to it; a venue's page takes its city's. ⚠ It is the box of the place the `mapboxId` names, so a grouping that carries a wider place's id ("North of England" carries England's) has that place's box. ⚠ A missing box alone asks Mapbox nothing on a save — an address has none, and a cascade would look up a whole country's subtree — so null means "none yet or none at all", and a reader falls back to a wider scope.

## A region's `name` is what visitors see; its `label` is the editors' own

`name` is Mapbox's name for the region's place in the requested locale, English included. Where
Mapbox has none — a venue, a manual place — English is the `label`, and every other locale reads
English. Nobody writes `name`: a save giving a region a new place, making or unmaking a venue, or
relabelling a place Mapbox does not name writes it beneath the hooks. A client shows `name`.

## A global read is a client read (#710)

`GET /api/globals/<slug>` now carries everything a collection read does: the four `beforeOperation` gates, edge-cache headers, and purge-on-write. Before #710 a global read was unmetered, outside origin enforcement, and exempt from the `select` gate — while every atlas widget boot and every WeMeditateWeb request reads its config and its translations from one. For a client it now counts against the daily quota, must send `select`, and is origin-enforced, exactly as a collection read is.

`usagePlugin` registers the same four gate bodies on both surfaces, rather than a second copy — two copies would let origin enforcement or the select gate drift apart. There is no adapter and no cast: the gates are typed as `ClientReadGate`, the argument shape both of payload's `beforeOperation` signatures satisfy, so `tsc` checks each registration. The global surface wraps each in `onlyOnCallerAuthority`, the one exemption a global needs.

### ⚠ The global surface's `overrideAccess` exemption

A collection hook skips an internal read through the numeric `currentDepth` payload attaches to relationship population. **A global read has no such signal**, and this codebase makes several internal global reads that forward the caller's `req`. Ungated, each would be metered twice, and the ones passing no `select` would be refused 400 — which for the translations resolver is caught and logged, silently serving storage alone to every client.

`overrideAccess` separates the two exactly. Payload's REST handler for a global never passes it, so a client's own read arrives `false`; the local API defaults it to `true`, so every `payload.findGlobal()` in our server code arrives `true`. It cannot be set by a caller over REST, which is what makes it sound for the origin gate as well as the meter.

**A spec exercising these gates must therefore pass `overrideAccess: false`** — unlike the collection specs, where it is a convenience that changes nothing. Omit it and every gate correctly skips, leaving assertions that pass for the wrong reason.

⚠ **Reproducing that value is not pinning it.** A spec that supplies the flag proves the adapter and says nothing about what payload hands it on a real request, so a default of `undefined` after a payload bump would no-op all three gates with the whole suite green. `tests/int/globals-client-reads.int.spec.ts`'s `the REST default for overrideAccess` cases close that, driving `handleEndpoints` with the client's API key and supplying nothing — the only place the gates are observed reaching a real client request. Keep them when the spec is reorganised.

Caching and purge for the same reads are in `DEPLOYMENT.md`; the cacheable set is `CACHEABLE_GLOBALS` in `src/plugins/cache/policy.ts`.

## Query parameter validation

An API client read must declare its data needs: `select` on every read, and `populate` whenever effective `depth > 1`. `validateClientQueryParamsHook` enforces this before usage tracking, so a malformed read is never counted. Managers, admin UI requests and writes are unaffected; a global read is not (#710, above).

⚠ **"Writes are unaffected" has a consequence inside this service** (#1093). A client may send `select` on a **create**, and nothing validates or bounds it. Payload applies it to the `afterRead` projection it then hands every `afterChange` hook, so `POST /api/user-submissions?select[id]=true` leaves that `doc` as `{ id }` and any hook gating on `doc.<field>` returns at its first guard. Three did at once. A hook on a client-writable collection therefore reads its guards from `data`, the input, and `src/plugins/formBuilder/AGENTS.md` carries the rule.

### `limit` and `page` bounds (#887)

The same gate bounds the two numbers that reach SQL: a client may send `limit` up to **2000** and `page` up to **10000** (`MAX_CLIENT_LIMIT` / `MAX_CLIENT_PAGE` in `src/plugins/usage/constants.ts`, which the OpenAPI parameter docs also read), and either outside `0 … its ceiling`, or not a whole number, is refused **400** naming the bound. ⚠ **"Not a whole number" includes a value that is not a number at all**, which it did not until #889: `parseParams` coerces these two only when payload's own `isNumber` passes, so `?limit=abc` and a bare `?limit=` arrive as strings and used to be skipped — reaching the driver as a non-integer `LIMIT` and answering 500. Only an **absent** value passes. A global read carries neither, so nothing changes there.

**Clients only, deliberately** — a manager, the admin UI and an internal read are trusted with their own numbers. The bound runs _ahead_ of the `asTrustedReq` and live-preview bypasses, though, unlike the `select` gate: those relax a shape policy, and this one keeps a number out of the driver.

Both ceilings are headroom, not a budget: our own largest paginated read asks for 1000, and the largest any consumer sends is 100. They exist because unbounded, **each one alone returns 500** — the driver overflows on a 20-digit `limit`, and on the `(page - 1) * limit` offset a 20-digit `page` produces. Bounding `limit` alone leaves the second door open, and a negative `page` reaches the same 500 as `OFFSET -20`.

### No unbounded read (#889)

A client gets no whole-table read. Payload resolves `pagination` and `limit` into one effective limit, and the drizzle adapter emits no `LIMIT` clause for `0`, so **the refusal keys on the effective limit, not on a parameter**. Exactly two shapes are refused **400**: `limit=0`, and `pagination=false` with no limit beside it.

⚠ **`pagination=false` with a non-zero `limit` is bounded and stays allowed.** It only skips the `COUNT(*)`, and three internal reads use exactly that shape on purpose. Refusing the parameter rather than the effective limit would break them.

**This check sits _after_ the `asTrustedReq` and live-preview bypasses** — the opposite of the range bounds above, and the difference is the point. A range bound keeps a number out of the driver, so it runs ahead of every bypass; this one is a policy about what a _client_ may ask for, and internal reads forward `limit: 0` through `asTrustedReq`.

⚠ **SahajCloud's own forwarded reads had to be fixed first, in the same change.** The gate reads its arguments, not the URL, so it cannot tell a client's `pagination=false` from one this codebase wrote on the client's own `req`. `loadRegionTree` and both `GET /api/atlas/sitemap` reads are unpaginated on purpose, and now forward `asTrustedReq(req)`. The sitemap's events read ANDs `notFinishedWhere` itself as a result, because `excludeFinishedEvents` stands down for a trusted req.

⚠ **A fourth such read is deliberately left refused**, and the asymmetry is the point. `wm-app-status`'s readiness fields fan their `afterRead` out into unpaginated **collection** reads on a copy of the caller's `req`, so a client selecting one is refused from inside. That global is an operator report over cookie auth, and wrapping those reads would relax the select gate too. Whether the fields should carry a read lock, closing it by construction rather than by that accident, is open.

### Expected REST format (bracket notation)

Payload's REST layer parses query strings into **nested objects** via `qs-esm`, and the hook checks `typeof args.select === 'object'` — so only bracket notation passes, the format the [official docs](https://payloadcms.com/docs/queries/select) describe, and `select=title,slug` is a 400. With no relationship traversal needed, pass `depth=1` (or `0` for raw IDs); omitting `depth` uses the server default, so `populate` is still required.

On rejection the hook logs the offending shape at WARN — never the full payload or a secret. Filter `railway logs` by `clientId` to see whether a param arrived as a string, an empty object, or was missing. The full contract is pinned in `tests/int/client-query-validation.int.spec.ts`.

### Internal-endpoint bypass

A trusted internal handler forwarding a client `req` to `payload.find`/`findByID` should wrap it via `asTrustedReq()`, so it need not enumerate `select` while usage tracking still sees the authenticated client. Honour the flag in a hook shaping the **client-facing result** (`excludeFinishedEvents` exempts a trusted req so registration can answer 409 instead of 404), but never in a security gate — `validateClientOriginHook` does not honour it.

⚠ **The flag relaxes two of the three query rules**: it skips the `select`/`populate` shape gate and the unbounded-read refusal (#889), while the `limit` and `page` range ceilings still apply (#887). **So wrapping a read is also taking responsibility for its size.** Say at the call site why the corpus it reads is bounded, as `loadRegionTree` and `GET /api/atlas/sitemap` do.

### One request, one count (#891)

**The counters are an abuse signal, not an invoice.** Nothing charges a client for a read — `usage_daily_requests` exists so an unusual volume crosses `HIGH_USAGE_THRESHOLD`. That is why a route counting 5 for one request is a defect and not a rounding error.

A shaped endpoint issues several forwarded reads, and each one is a `read` the meter sees — Payload's only internal-read signal, a numeric `currentDepth`, is set for relationship population and nothing else. So `countClientRead(req)` is idempotent per request, through a **mutable object** on `req.context`:

- ⚠ **An object, not a boolean.** `asTrustedReq` spreads `req.context` into a new object, so a boolean written through one copy is invisible to the next. That is the mechanism #559's commit message describes and never had. A nested object is copied by reference, so every copy mutates one cell.
- ⚠ **Seeded before the spread.** `asTrustedReq` creates the cell on the `req` it is copying _from_, which is what makes the copies share one.
- ⚠ **The count lands inside the first read, after that read's own gates**, so an origin-denied or malformed read costs no quota. A handler counting before its first read would let a misconfigured host page drain a client's daily quota while being refused 403 every time — a collection endpoint has no origin check of its own, because enforcement happens in the forwarded read.

So **a collection endpoint needs nothing**: its own reads count it, exactly once. **A root endpoint calls `countClientRead(req)` itself**, because it runs no collection `beforeOperation` hook and may read no metered collection at all. **A write is not counted for itself, but its own forwarded read still counts**, so a registration create costs 1.

`tests/int/usage-tracking-dedup.int.spec.ts` pins the count for every client-reachable route, and asserts a number rather than "fewer than before" — a route counting 0 is as wrong as one counting 5.

### System writes: `asSystemReq`, and why `overrideAccess` isn't enough

`asSystemReq(req)` returns the same request with **no user** — reach for it when a client-triggered write isn't on the caller's own authority. `overrideAccess: true` alone is not enough: it skips collection access but **not** `filterOptions`, which Payload validates against `req.user`, so a write touching an owner-scoped picker would 400 for a caller entitled to trigger the operation but not to perform it directly. Only the authority changes; `asTrustedReq` keeps the user and relaxes the query-shape gate instead, and the two compose.

### Live preview bypass

Admin live preview opens a consumer site with a short-lived Ed25519 token on the URL, which the consumer forwards back in `x-sahajcloud-preview-secret`. Since such a request renders the whole document, `validateClientQueryParamsHook` skips it via `isLivePreviewRequest(req)` — the same helper the access layer uses to unlock drafts. Rate limiting and usage tracking still apply.

**The header name is unchanged, its contents are not.** It used to carry a long-lived symmetric secret that also rode in the panel's URL, where browser history, `Referer`, session replay and an analytics script that posts `location.href` all read it; a public bundle could never verify it either, since holding it means being able to mint it. The name stayed because the Cloudflare Cache Rule matches on it and the CORS allowlist names it.

⚠ **The verdict is resolved once, ahead of the gates that read it.** Verifying a signature is asynchronous; three of the four readers are synchronous. `resolveLivePreviewHook` runs first in the `beforeOperation` chain and stamps the answer on `req.context`, which is safe because Payload awaits every `beforeOperation` hook before resolving access. It returns synchronously when the header is absent, which is almost every request, and leaves those unstamped. An unstamped request reads as **no preview** — failing closed is the only safe default for a flag whose job is to unlock drafts.

## Client read contract: finished events (#603)

A **finished** event stays `published`, since its Atlas page must keep resolving for an old link — but it drops out of public _feeds_:

| Read                        | Finished events                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------- |
| `GET /api/events`           | Excluded by default. An explicit `where` on `schedule.lastDate` opts out              |
| `GET /api/events/geojson`   | Always excluded, no opt-out                                                           |
| `GET /api/events/{id}`      | Returned normally                                                                     |
| `GET /api/atlas/seo`        | A region listing excludes them. A single-event read returns it                        |
| `GET /api/atlas/sitemap`    | Excluded — the page still resolves, but a sitemap shouldn't ask a crawler to index it |
| Admin / manager / job reads | Unaffected                                                                            |

"Finished" means `schedule.lastDate` is in the past — an event running today stays listed until midnight in its own timezone. A NULL `lastDate` and an `inactive` event are never finished. One definition, two expressions: `shouldFinish` in memory, `notFinishedWhere` as SQL, pinned to agree by `tests/unit/schedule-status.spec.ts`.

The default is applied by the `excludeFinishedEvents` beforeOperation hook on Events. The opt-out is a `where` naming `schedule.lastDate` by **dotted path only** (Payload rejects the nested-group form). A `type: registration` create on `user-submissions` refuses a finished event with **409**, since the published-only access filter no longer catches it. That clients see fewer docs is deliberate, and published on the geojson operation's OpenAPI `description` — the generated `/api/events` path has no description seam to annotate.

## Client read contract: which languages a document is published in (#718)

`pages` and `app-cards` set `versions.drafts.localizeStatus`, so `_status` is stored **per locale** and publishing German says nothing about French. One read answers which languages a document is live in:

```
GET /api/pages?locale=all&select[_status]=true
→ { "docs": [ { "id": 12, "_status": { "en": "published", "de": "draft" } } ] }
```

Read it by one rule: **a locale is published only when it says `published`.** A locale that was never translated is **absent** from the map, and absent is not published. Do not derive the answer from the site's locale set, or from which locales have _any_ version.

- **`locale=all` is what makes it a map.** A single-locale read resolves `_status` through the English fallback, so an untranslated locale reports itself published — wrong in the permissive direction.
- **It costs no extra query**, since the Postgres adapter joins `_locales` unfiltered on every localized read. That is why there is no `publishedLocales` field: a collection `afterRead` computing one would have to re-read each row at `locale: 'all'`. Pinned by `tests/int/pages-localize-status.int.spec.ts`.
- **`payload-types.ts` still types `_status` as a single string**, the resolved shape rather than the `locale=all` one, so a consumer reading the map casts.
- **The published-only filter is now per locale.** The filter is SQL, so it sees rows, not the fallback the first bullet describes: an unpublished translation is unreachable, and so is a locale that was never translated, because it has no row for the filter to match.
- ⚠ **That second case fires on existing data, not only on a deliberate unpublish — and it is intended.** The migration copies each document's old status into every locale row that _exists_, and an untranslated locale has none, so a page published in English alone returns nothing at `?locale=de` where Payload's English fallback used to serve it. **Decided on #765: an unpublished locale should 404, and a page must not serve English text under a German URL.** Do not add a fallback, here or in a consumer. A consumer that wants to link the locales a page _is_ live in reads the map above ([WeMeditateWeb#81](https://github.com/sydevs/WeMeditateWeb/issues/81)).
- ⚠ **A `locale=all` read returns every locale's content, unpublished locales included.** The filter matches _documents_ and does not narrow the locales in the response, so a cross-locale read is not a publish gate: read one locale at a time when the answer must respect publish state. Deliberate (#765) — content here is not sensitive to read, and write, edit and delete are what the roles guard.

## Client read contract: which pages a key reads

A key reads only the pages its service's configuration places — "Which pages a client reads" in
`docs/rules/access.md` is the rule and its exemptions. What a client sees of it: a page outside
that set answers 404 and arrives through a relationship as its bare id. To put a page in a
service, name it in that configuration or give it one of its Page tags; never filter downstream.

## Origin / Referer enforcement

`validateClientOriginHook` runs **first** on every non-excluded collection, ahead of the query-param gate and rate accounting. It covers standard client reads and the custom Atlas endpoints, whose internal calls forward the client `req`.

The rule itself lives in `assertClientOriginAllowed(req)`; the hook is a thin wrapper adding the `currentDepth` exemption. An endpoint whose handler touches no collection runs no beforeOperation hook, so it must call the assertion itself — the atlas root endpoints do, through `requireClientAccess`, which is that call and the active-client guard in one. Don't lean on an incidental collection read to trigger it instead: `clients` is excluded from the plugin, so reading the caller's own record wouldn't fire it either.

**Rule**: runs only when `req.user?.collection === 'clients'`. The allowlist is `siteHosts`, over `site.domain` for a website and over `SAHAJATLAS_URL` for an app (`docs/rules/clients.md`). A request whose `Origin` — or `Referer`, the fallback — names a host outside it is **403**. A website with no domain allows any origin. **No `Origin` or `Referer` at all is allowed**, for either type: the API key is the gate there, so a server-to-server caller and a WebView carrying none both pass.

⚠ **"No domain" and "a domain naming no host" are separate answers, and the gate asks both.** `siteHosts` is empty for a service with no domain _and_ for one holding a wildcard that raw SQL wrote past `siteDomainValidate`. Reading the two alike turns the gate **off** for the second: a key restricted to `*.sahajayoga.ca` would be accepted from every origin on the web. `hasSiteDomain` is the second question, and a domain that names no host is refused **403** for every origin, a server-to-server read included.

⚠ **The challenge page reads the same domains with one difference: a client with none contributes nothing there.** "Empty allows any origin" is safe for reads because the key is the gate, but `GET /api/atlas/challenge` is anonymous, so treating empty as "any" would let one unfilled client turn the page into a token minter for every site on the web (#1072). A client whose embed host is no service's domain can show its atlas but take no registration or issue report, and the widget's console names the host to check.

**Matching** (`originEnforcement.ts`): both sides normalize to a bare host — scheme, userinfo, port, path and trailing dot stripped, lowercased — which SahajAtlasWordpress mirrors rather than re-derives. An exact host matches only itself. A `*.` wildcard matches any subdomain but not the apex, and blocks the injection `evil-example.org` against `*.example.org`.

**Bypasses**: a valid live-preview token, or an internal relationship-population read, which reuses the top-level origin already validated. `asTrustedReq()` does **not** bypass this — its flag is a query-shape opt-out, not a security one.

**CORS** is wildcard, because a preflight is anonymous — the browser omits `Authorization`, so the server can't return a per-client allowlist at that point — and the real per-domain gate is this hook plus the API key. Payload omits `Access-Control-Allow-Credentials` for wildcard origins, so cookie-based admin sessions stay protected. The `headers` list **appends** to Payload's defaults (#575), so the live-preview header still clears preflight. Guarded by `tests/int/cors-config.int.spec.ts` and `tests/e2e/cors-preflight.e2e.spec.ts`.

Tests: `tests/unit/origin-enforcement.spec.ts`, `tests/int/client-origin-enforcement.int.spec.ts`, `tests/int/globals-client-reads.int.spec.ts`.

## Usage monitoring

Tracking is **in-request**, not queued: `countClientRead` issues one atomic `UPDATE` on the adapter's pool, outside the request transaction, at most once per request (#891). It fails open, so a tracking outage never refuses a read. `resetUsageTask` is the only part on the queue, running daily at midnight UTC: a day over `HIGH_USAGE_THRESHOLD` adds one to `highUsageDays`, and the first such day and the tenth are reported to Sentry.

## Rate limiting (Cloudflare edge)

Per-user rate limiting runs at the Cloudflare edge, in front of Railway, so a request that fails it gets a 429 before it ever reaches Railway. The app has no limiter of its own.

⚠ **Whether that stays the home is still #466's open question** — edge rules, or a Railway Redis limiter keyed on `(client, IP, user)`. The hook that carried this breadcrumb was deleted as a no-op, so this line is the only place the decision is recorded. Anything the edge cannot see needs its own in-app bound meanwhile: the sign-in throttle (`src/plugins/login/magicLinks.ts`) is one, because the edge keys on IP and cannot read the email in a request body.

| Setting | Value                                 |
| ------- | ------------------------------------- |
| Limit   | 500 requests                          |
| Period  | 60 seconds                            |
| Scope   | per `(client, IP)` tuple, at the edge |

`X-User-ID` (`^[a-zA-Z0-9-_]{8,64}$`) still travels for log identification, but the edge does not rate-limit on it, and it is visible to the app but not privacy-enforced. Monitor via Cloudflare Analytics, Sentry, and Pino (`clientId`, IP, timestamp).
