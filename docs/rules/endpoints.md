---
paths:
  - src/collections/*/endpoints/**/*.ts
  - src/endpoints/**/*.ts
---

# Custom Endpoint Rules

Rules for custom PayloadCMS collection endpoint handlers.

## File structure

Endpoints sit beside their collection, one handler per file:

```
src/collections/Frames/
├── Frames.ts                     # Collection definition
└── endpoints/
    └── byNarrator.ts             # Frames endpoint (exports framesByNarrator)
```

## Handler pattern

Each file exports one `Endpoint` object from `payload`:

```typescript
import type { Endpoint } from 'payload'

export const myEndpoint: Endpoint = {
  path: '/my-path/:param',
  method: 'get',
  handler: async (req) => {
    const param = req.routeParams?.param as string
    if (!param) {
      return Response.json({ error: 'Param required' }, { status: 400 })
    }

    const result = await req.payload.find({ collection: 'my-collection', ... })

    return Response.json(result)
  },
}
```

## Root-level endpoints (the exception)

Almost every endpoint belongs to a collection and lives in its `endpoints/` folder. A resource that belongs to **no** collection goes in `src/endpoints/` and registers on the config root instead, by joining `rootEndpoints` in `src/endpoints/index.ts`. A spec reads that array to hold the OpenAPI document to it, and the spec filter reads it to decide which root paths to publish, so an endpoint registered any other way escapes both:

```typescript
// src/endpoints/index.ts — payload.config.ts spreads `rootEndpoints` into `endpoints`
export const rootEndpoints: Endpoint[] = [
  atlasSeo,
  atlasSitemap,
  atlasChallenge,
  atlasWixRoute,
  atlasWixSitemap,
]
```

The bar is high. Five endpoints clear it, over three resources. `GET /api/atlas/seo` takes a **route** that may name a region or an event, so no single collection owns it. `GET /api/atlas/sitemap` spans regions and events for the same reason, and its real unit is the **client's ownership** — a `clients` fact, not either collection's. `GET /api/atlas/wix/route` and `GET /api/atlas/wix/sitemap` (#1055) are Wix-shaped **serializers** over those same two resolutions, so they inherit the same answer: a Wix Velo router needs JSON-LD as objects, the crawlable body as HTML, and `description`/`robots` as `metaTags` rows, each of which would break a current reader of the published shapes. ⚠ **A resolution therefore carries what every shape needs, and each shape serializes its own way out** — `resolveAtlasSeo` answers `AtlasSeoDocument`, with the JSON-LD as a graph, and `GET /api/atlas/seo` is the one surface that escapes it into a string. Pushing a serialization into the resolution makes the other shape parse it back out. They clear the bar because they serialize an ownerless resource, not because a second shape is reason enough for a second endpoint — a new shape over a **collection's** resource still belongs in that collection's folder. `GET /api/atlas/challenge` (#1072) is an HTML document the Atlas widget frames to render its captcha, gated by every active client's domain at once rather than by one row.

⚠ **The challenge page is the one root endpoint with no client guard, no meter and no OpenAPI entry**, all for one reason: a frame navigation carries no `Authorization` header, so it is anonymous by construction, and it is a page rather than an API a third party integrates. Its docblock says so, as the rule below requires.

A third case, `POST /api/contact-admin`, once justified itself as "stored nowhere, owned by nothing" — true only because it chose not to store anything. Once the feature needed spam screening, it needed a collection, so the endpoint was deleted and the intake became a plain create on a collection (#632, now `user-submissions`), recovering the origin checks and usage tracking it had skipped. Before reaching for a root endpoint, ask whether the resource is genuinely ownerless, or merely unpersisted. Prefer a collection endpoint whenever a collection plausibly owns the resource.

**The folder path mirrors the URL.** A single-file endpoint sits at `src/endpoints/<name>.ts`. One that needs supporting modules gets a folder whose path _is_ the URL, with the handler in `index.ts`:

```
src/endpoints/atlas/seo/        →  GET /api/atlas/seo
├── index.ts                       the Endpoint (exports `atlasSeo`)
├── atlasRoute.ts                  route parsing
├── atlasLocales.ts                the operator-owned locale set
├── rootStrings.ts                 the landing page's own copy
├── jsonLd.ts                      JSON-LD builders + escaping
└── seoDocument.ts                 the response shaper
```

Those supporting modules are single-owner code and belong here, not in `src/lib/` — `tests/unit/lib-boundary.spec.ts` fails a lib module with one consumer outside lib. `responseTypes.ts` stays at `src/endpoints/`: both Atlas endpoints share it, and client repos sync it from a stable raw GitHub URL, so moving it would break every one of them.

**A root endpoint loses the usage plugin's `beforeOperation` hooks**, since those only run on collection operations:

- **Origin enforcement.** The plugin's check has to be called by hand, and it throws rather than returning — so call **`requireClientAccess`** (`@/lib/endpoints`) in place of `requireActiveClient`: it runs the published-client guard, then `assertClientOriginAllowed(req)`, and maps the thrown `APIError` to the standard envelope. Don't hand-roll the pair; five handlers each carried their own copy of the try/catch before the helper existed. Don't rely on an incidental collection read to trigger the check either — `clients` itself is excluded from the plugin, so reading the caller's own record wouldn't fire it.
- **Usage tracking.** Nothing here counts the route, so call `countClientRead(req)` from `@/plugins/usage` once, after the gates **and after the query parse** — which is why `requireClientAccess` does not fold it in: counted at the gate, an unreadable query parameter would cost a quota unit. It is idempotent per request, so a forwarded collection read adds nothing — and a route that reads no metered collection at all (`GET /api/atlas/seo`'s root) would otherwise count nothing (#891). A **collection** endpoint needs no such call: its own reads count it. See "One request, one count" in `docs/rules/api-clients.md`.

Everything else still applies: the client gate as the first statement, and an OpenAPI entry — see the root-path note in `docs/rules/openapi.md`, since project visibility cannot be derived from a path segment naming no collection.

## Registration

Import the handler relatively from the collection's `endpoints/` folder and register it there:

```typescript
import { myEndpoint } from './endpoints/myEndpoint'

export const MyCollection: CollectionConfig = {
  slug: 'my-collection',
  endpoints: [myEndpoint],
}
```

### Registration by a plugin

A collection whose endpoints are wired by a plugin keeps its **definitions** here, beside the collection, and the plugin only registers them. `formsPlugin` does this because `user-submissions` is plugin-generated and has no `CollectionConfig` file.

`loginPlugin` is the deliberate exception: it **owns** its three endpoints (`src/plugins/login/endpoints/` — request, redeem, follow) and builds one set per collection its `collections` option names. They are one feature with a field and a migration, so a definition parked beside one collection would say the feature is that collection's when it is not.

Three things that wiring must get right, each of which deletes behaviour silently when it does not:

- **Append, never replace.** `Managers.ts` already declares `endpoints: [setProject]`, so `endpoints: [...(collection.endpoints || []), mine]` — the empty-array fallback matters, because a plugin runs **before `sanitizeConfig`** and `endpoints` may still be `undefined`. For the same reason `collection.auth` may still be the boolean `true` wherever a plugin reads it.
- **A slug option promises a collection-agnostic endpoint, so pay for the promise or do not make it.** A handler branching on one collection's enum, sender or template cannot keep it, and a bare list of slugs over such a handler is the worst shape: it accepts a second collection and mis-serves it. Either hard-code the target and say so in a comment (`formsPlugin`, `user-submissions`), or pay for it — generically where the plugin can (`src/plugins/login/mail.ts` renders the sign-in mail for every served collection), and as configuration beside the slug where it cannot. `LoginCollectionConfig` carries the eligibility predicate and the branding project for exactly that reason: both read a field only the collection knows the name of, which is also why it carries `select`. `requestPagePath` is the same shape of answer for a different unknown — the plugin serves the refusals but cannot know where a served collection asks for a fresh link.
- **The barrel stops short of the endpoint factories.** `loginPlugin` is their only caller, and exporting one would invite a collection to wire its own copy — the split the plugin exists to hold. It does export `issueMagicLink`, which is the request endpoint's **body**: the manager sign-in page runs it directly (#838), so the throttle bounding per-account link volume has one implementation rather than two that drift. `composeResponsibilityEmails` (#839) is the responsibility email's body for the same reason: the queue task and the preview script both run it. A handler's body is exportable when a second caller genuinely needs the same work; its wiring is not. `src/plugins/login/index.ts` points here.

## Key points

- One handler per file. Import it relatively in the collection definition, or register it from the plugin that owns the feature — there is no shared endpoints barrel.
- Use `req.routeParams` for URL parameters and `req.query` for query strings. Use `req.payload` for the database, not a separate import.

## Requirements: auth, OpenAPI, select/populate

Every new public (client-facing) collection endpoint needs all three. A PR that adds one without them is incomplete.

### 1. Authenticate the caller

Public endpoints serve **active API clients** (`Clients.enabled`). Gate every handler with `requireActiveClient` (from `@/lib/endpoints`) as its first statement, and short-circuit on a non-null return:

```typescript
import { requireActiveClient } from '@/lib/endpoints'

handler: async (req) => {
  const denied = requireActiveClient(req)
  if (denied) return denied
  // ...
}
```

`requireActiveClient` returns `403` unless the caller is an **active** `clients` user. Don't hand-roll the check — it is the single source for the guard's shape and message. A **root** endpoint calls `requireClientAccess` instead, which is this guard plus the origin check it owes (above). An endpoint that must skip it (internal or admin-only) needs a comment saying why.

⚠ **Hand-rolling it also costs you the rejected-credential signal.** A `403` this guard _returns_ never reaches Payload's `afterError` hook, so the guard reports a presented-and-rejected API key itself (#743) — see `docs/rules/api-clients.md`. A hand-rolled check is silent, and a dead integration hammering the endpoint stays invisible.

⚠ **A 5xx the handler RETURNS is just as invisible, and owes its own report.** The same hook never sees it, so a returned 500 reached nobody but the Railway log until #1182. Answer a failed read with `readFailureResponse` (`@/lib/endpoints`), which reports for every caller; a handler that builds its own 5xx reports it with `reportHandlerFailure` (`@/plugins/sentry/handlerFailure`) and then answers in its own shape (`src/plugins/sentry/AGENTS.md`). A 4xx stays silent either way, and the seam is what decides that from the status it is given — a caller's mistake is not an incident (#670).

⚠ **A permission is not a row.** An endpoint that proves a grant and then reads with `overrideAccess` carries none of the `Where` clauses the collection's access config would have applied, so every narrowing that collection relies on is gone at that door — the locale scope on `meditations` was, until `POST :id/transcribe` compared the row's own language itself (#980). Before adding such an endpoint, check `docs/rules/access.md` for what narrows the collection you are reading.

**An endpoint gated on a collection permission takes `requireManagerPermission`, or `requireCollectionPermission` when an API client is a legitimate caller too** — both from `@/lib/endpoints`, differing only in whether `requireActiveManager` runs first. ⚠ **Neither replaces `requireActiveClient`**: a client-facing endpoint still calls that first, or it loses the rejected-credential signal above and, as a root endpoint, the origin and usage calls anchored to it. Never spell the permission check out at the handler — the scope it passes is `roleScopeFromLocale(req.locale)`, and `tests/unit/endpoint-permission-gate.spec.ts` fails a call written out under `src/collections/**` or `src/endpoints/**` (#701, #969).

**A `/clients/:id` manager endpoint takes `requireManagedClient`** (`@/lib/endpoints`), which is `requireActiveManager` plus the row read that decides the rest: `findByID` at `overrideAccess: false` with the caller's own `req`, so the document-manager path answers, and a manager who does not manage the service gets the 404. It answers `{ ok: true, client }` or `{ ok: false, response }`. `verify-embed`, `email-preview` and `forget-page` share it — do not re-spell those twenty lines at a fourth handler.

### 2. Document it with `custom.openapi`

`payload-oapi` documents a custom endpoint only when it carries an OpenAPI operation, so a new one stays invisible in `/api/docs` until it has one. For every client-facing endpoint:

- Declare `const openapi = { … } satisfies CustomEndpointDocumentation` above the endpoint and set `custom: { openapi }` on it. Build it from `@/lib/openapi/operations` and `@/lib/openapi/clientReadParametersDocs`; a response schema it names by `$ref` goes in `CUSTOM_ENDPOINT_SCHEMAS` (`src/plugins/openapi/endpointSchemas.ts`).
- Document every path and query param, and match the response schema to the handler's return type exactly.
- Add a row to the custom-endpoint table in `docs/rules/openapi.md`.

A manager-only endpoint carries no `custom.openapi`, and is listed as such in `openapi-endpoint-coverage.spec.ts`. See `docs/rules/openapi.md` for the full contract.

### 3. select / populate — match the output model

**Passthrough endpoints** forward the query into a Payload read and return the docs (`GET /api/events/geojson`). These **must** accept and document `select`, `populate`, and `depth` — reuse `selectParameter`, `populateParameter` and `depthParameter` from `clientReadParametersDocs.ts` — or the whole list as `LIST_PARAMETERS` over `CLIENT_READ_PARAMETERS`, as `geojson.ts` does, so a parameter added there reaches the endpoint too — and enforce the client read contract: `select` required, and `populate` required when `depth > 1`.

⚠ **A passthrough coercing `limit` or `page` itself must forward an uncoercible value, not drop it.** Payload's `parseParams` runs on its own REST layer and nowhere else, so such a handler coerces qs's strings by hand — and dropping what it cannot read substitutes payload's default, leaving the client gate nothing to refuse. That is how `?limit=abc` answered 200 on the geojson feed while `/api/events` answered 400 (#889). `toBoundedNumber` there is the shape: coerce what coerces, forward what does not.

**A passthrough may still narrow the caller's `where`.** "Passthrough" does not mean the caller's `where` goes in untouched — a feed endpoint may AND its own predicate on top (geojson excludes finished events via `notFinishedWhere`). Two rules apply:

- Filter inside the read, never after it. ANDing onto `where` keeps `totalDocs` and pagination consistent with the returned docs. Dropping rows afterward corrupts both and breaks a paginating client.
- Decide, and document, whether an explicit `where` wins. A **feed** endpoint filters unconditionally, with no opt-out (`GET /api/events/geojson`) — say so in its OpenAPI `description`. A **collection list read** (a `beforeOperation` hook on `find`/`count`) filters by default but yields to a caller who names the filtered field (`excludeFinishedEvents` skips itself when `where` references `schedule.lastDate`).

Two Payload behaviors to know before writing such a hook:

- **`find` and `findByID` both arrive as `operation: 'read'`.** Guarding on `'find'` matches nothing. Distinguish the single-doc read by the `id` arg: `if ('id' in args) return args`.
- **Exempt an endpoint's own forwarded reads.** A hook or handler using `asTrustedReq` is doing its own lookup and needs the true state — the registration gate on `user-submissions` must tell "no such event" (404) from "this event has ended" (409). Check `isTrustedReq(req)` (from `@/plugins/usage/hooks`) and return early. Result-shaping hooks honour that flag. Security gates (`validateClientOriginHook`) deliberately don't.

**Shaped endpoints** return a fixed, hand-built structure (`GET /api/lectures/{id}/related-meditations`, `/related-lectures`). These take no `select` or `populate` — the field set is fixed — and publish the exact response schema instead. To trim a shaped response, add a **bounded** `select` over an explicit field allowlist (`GET /api/meditations/{id}/songs`), not a raw passthrough.

## Bound internal candidate-pool reads (the virtual-field N+1)

**Any internal `depth ≥ 1` read that fetches a pool of rows to shape must carry a bounded `select`.** A read without one runs every field's `afterRead` on every row, and an expensive one — a virtual/computed field, a native `join` — fires a per-row sub-query. One shaped endpoint then becomes an N+1 that scales with the pool size. This was #541: `related-meditations`, `related-lectures`, and `for-audience` each paid roughly 16 extra queries per candidate until their internal reads carried a `select`.

The client REST surface is already protected: `validateClientQueryParamsHook` rejects any API-client read with no `select` (see `docs/rules/api-clients.md`). The gap is **server-side reads that forward `asTrustedReq(req)`**, which bypass that gate — bound those by hand. ⚠ **That bypass relaxes two of the hook's three rules**, not one — the shape gate and the unbounded-read refusal (#889) — so a forwarded read is bounded by nothing but the `select` you give it. Which rules survive it is `docs/rules/api-clients.md`'s, under "Internal-endpoint bypass".

- **Co-locate the select with the shape helper.** Export a `FOO_CARD_SELECT` next to the function reading those fields, so the two stay in sync. The endpoint spreads it and adds any extra field its own sort or rank needs.
- **Co-select a virtual field's dependency.** An include-mode `select` strips unselected siblings before `afterRead` runs, so a computed field reads `null` unless its own dependency is also selected — miss one and the card silently drops, rather than just slowing down. **You no longer owe this.** A computed field declares its own stored inputs with `virtualFieldInputs(...)` on its `custom`, and `virtualFieldsPlugin` (`@/plugins/virtualFields`) mounts the `beforeOperation` hook that puts them back — so a reader's co-select is an optimisation, never the thing keeping the field non-null. That covers `url`→`filename` on all eight upload collections, which every caller used to owe by hand. A **new** computed field still owes its own declaration, and a field that reads an input the declaration omits is still null under a `select` (#1084). One inside a named group or tab names its inputs as dotted paths from the document root — `address.roomTranslations` — since that is where its own `select` sits.
- **`select` cannot narrow a relationship's fields** — it is boolean-only there. Two things can, and they are not interchangeable:
  - **`defaultPopulate` on the target collection**, for a field every hydration of that collection should skip (`Lectures.defaultPopulate: { clips: false }`). It only affects relationship hydration. Direct reads and the admin edit view are unaffected.
  - **The read's own `populate` option**, for a bound that belongs to _this_ read rather than to the target collection. `LECTURE_FEED_POPULATE` (`src/lib/lectures/lectureShape.ts`) is that case: the lecture feeds return a user-choice's `id` and `title`, so they populate those two and nothing else. `user-choices` is an upload collection with a virtual URL field and several localized fields, and no other reader of it wants them skipped — so narrowing it globally would be wrong. `id` always survives, which is what lets the related-lectures ranking loop keep comparing `uc.id`.

  Pair a `populate` bound with the `select` that admits the relationship, and keep the two next to each other for the same reason the select sits beside its shape helper.

- **Regression-test it flat, not fast.** Spy on `payload.find` and assert the per-row sub-query count stays at zero as the pool doubles. For native joins, assert the field is absent from populated docs. A timing assertion is flaky. A count assertion pins the behavior.

## Payload endpoint vs Next.js route

| Use case                                                                                                                      | Where                                                        |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| URL belongs under a collection, operates on that collection's docs, wants automatic Payload auth/access                       | `src/collections/<Name>/endpoints/*.ts` (this file)          |
| A webhook, health check, OpenAPI generation, seed trigger, multi-collection operation, raw request body, or Next.js streaming | `src/app/(payload)/api/**/route.ts` (`docs/rules/routes.md`) |

## Eliminating client-side race conditions

`usePayloadAPI` captures `initialParams` on first render via `useState`, so a chained client-side fetch using `setParams` is race-prone. A custom endpoint fixes this: join the data server-side, then call the endpoint from one `usePayloadAPI`.

```typescript
// ❌ Race-condition prone — two hooks chained via useEffect + setParams
const [{ data: parent }] = usePayloadAPI(`/api/parents/${id}`)
const [{ data: children }, { setParams }] = usePayloadAPI('/api/children')
useEffect(() => {
  if (parent?.type) setParams({ where: { type: { equals: parent.type } } })
}, [parent?.type])

// ✅ One endpoint, one fetch, no race
const [{ data, isLoading, isError }] = usePayloadAPI(
  narratorId ? `/api/frames/by-narrator/${narratorId}` : '',
)
```

Reach for a custom endpoint when you join data from several collections in a client component, filter on a related document's fields, or chain `useEffect`s to coordinate fetches.

## The custom endpoints this app serves

Where each lives is decided above (Payload endpoint, root-level endpoint) and in `docs/rules/routes.md` (Next.js route).

| Custom Payload endpoint | Path                                            | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `framesByNarrator`      | `/api/frames/by-narrator/:narratorId`           | frames filtered by narrator gender                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `audiencesForUser`      | `/api/audiences/for-user`                       | resolves eligible audience IDs from a user's progress data (4 required integers) and country. Returns sorted IDs. `max-age=300`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `lecturesForAudience`   | `/api/lectures/for-audience`                    | random lecture feed, filtered to an `audiences` overlap (OR). Each record carries its `userChoices`, so a consumer can filter one SSR-loaded list client-side. `max-age=600`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `appCardsForAudience`   | `/api/app-cards/for-audience`                   | published app cards for a `targetSection`, filtered by `audiences` overlap and weighted-random sampled. `max-age=600`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `meditationLectures`    | `/api/meditations/:id/related-lectures`         | lectures ranked by topical overlap with the meditation's frames. Optional `userChoice` adds tagged lectures first. Falls back to the audience feed when nothing matches. `max-age=600`.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `atlasSeo`              | `/api/atlas/seo?route=…&locale=…&page=…&home=…` | root-level. Everything a host page needs for one atlas route (title, description, canonical, hreflang, Open Graph, JSON-LD, body content) in one call. Keyed by the route's terminal segment, so stale ancestry still resolves. The root and bare view routes answer as `type: 'root'` (#739), but the asking page's home view answers `/` (#1384, sydevs/SahajAtlasWeb#667), the `home` it sends (empty for none) ahead of the stored one. The canonical is the owner's page in `locale`, else We Meditate's. A region, or a locale with no root copy, returns `description: null`, never invented text. No HTML crosses the wire. `max-age=300`. |
| `atlasSitemap`          | `/api/atlas/sitemap?page=…&home=…`              | root-level. Every canonical URL this client owns, `loc` matching `atlasSeo`'s `canonical` for the same `page` and `home`. Nearest-owner wins. An unowned client gets `{ urls: [] }`. Relies on `Vary: Authorization`. `max-age=300`.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `atlasWixRoute`         | `/api/atlas/wix/route?path=…&lang=…`            | root-level. The same resolution `atlasSeo` answers, in the shape a Wix Velo router hands to `ok()` / `redirect()` / `notFound()` (#1055). Always HTTP 200 — `status` describes the page, because the router must render something for every path Wix gives it. JSON-LD as objects, the crawlable body as escaped HTML, `description` and `robots` only in `metaTags`. A `sahaj-atlas-probe-*` path answers as the root with `noindex`, which `probeRouting` depends on. `max-age=300`.                                                                                                                                                             |
| `atlasWixSitemap`       | `/api/atlas/wix/sitemap?prefix=…`               | root-level. The same ownership `atlasSitemap` answers, as the bare array a Velo `*_SiteMap` returns: relative URLs carrying the router prefix, this client's own host only (#1055). `Vary: Authorization`, `max-age=300`.                                                                                                                                                                                                                                                                                                                                                                                                                          |

| Next.js app-router route              | Path                              | Purpose                   |
| ------------------------------------- | --------------------------------- | ------------------------- |
| `health/route.ts`                     | `/api/health`                     | liveness check            |
| `openapi.json/route.ts`               | `/api/openapi.json`               | filtered OpenAPI spec     |
| `seed/[script]/route.ts`              | `/api/seed/:script`               | seed trigger, SSE         |
| `webhooks/cloudflare-stream/route.ts` | `/api/webhooks/cloudflare-stream` | Cloudflare Stream webhook |
| `webhooks/resend/route.ts`            | `/api/webhooks/resend`            | Resend bounce webhook     |
