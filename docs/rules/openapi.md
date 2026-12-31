---
paths:
  - src/plugins/openapi/**/*.ts
  - src/lib/openapi/**/*.ts
  - src/app/(payload)/api/openapi.json/**/*.ts
---

# OpenAPI / Scalar API Docs

Interactive REST API docs combine [`payload-oapi`](https://github.com/janbuchar/payload-oapi) for spec generation with a custom Scalar plugin for the UI.

## Endpoints

| Endpoint                              | Description                                    |
| ------------------------------------- | ---------------------------------------------- |
| `/api/openapi.json`                   | Filtered OpenAPI 3.1 spec (hides internal ops) |
| `/api/openapi.json?project=<project>` | Project-filtered spec                          |
| `/api/openapi-raw.json`               | Raw spec — everything visible                  |
| `/api/docs`                           | Scalar UI, We Meditate branding                |
| `/api/docs?project=<project>`         | Project-filtered Scalar UI                     |

## Plugin registration (`src/payload.config.ts`)

```typescript
import { openapi } from 'payload-oapi'
import { openapiOptions, scalarPlugin } from '@/plugins/openapi'

plugins: [
  openapi({ ...openapiOptions, specEndpoint: '/openapi-raw.json' }),
  scalarPlugin({ specEndpoint: '/openapi.json', docsUrl: '/docs' }),
]
```

`openapiOptions` (`openapiOptions.ts`) is shared with the filtered route, which calls the generator itself, so the two documents cannot be generated differently. Its `adjustGeneratedSpec` adds the custom endpoints' component schemas and corrects one upstream defect (below).

## Scalar plugin (`scalarPlugin.ts`)

- We Meditate coral theme (`#F07855`), with light and dark mode.
- A project-selector dropdown filters visible endpoints by project.
- The logo swaps per selected project (sahaj-cloud, wemeditate-web, wemeditate-app, sahaj-atlas).
- HTTP client filtering shows only JS, Node, Dart, and Python.
- Critical CSS and blocking dark-mode detection sit inline in the head, to stop a flash on load.

## Spec filter (`specFilter.ts`)

```typescript
import {
  filterSpec,
  ALWAYS_HIDDEN_COLLECTIONS,
  EXCLUDED_OPERATIONS,
  ALLOW_POST_FOR,
  type FilterOptions,
  type OpenAPISpec,
} from '@/plugins/openapi/specFilter'

filterSpec(rawSpec) // union of all client collections
filterSpec(rawSpec, { project: 'wemeditate-web' }) // single project

// Root endpoints (`config.endpoints`) belong to no collection, so declare them
// explicitly or the project tiers hide them — see the root-path note below.
filterSpec(rawSpec, {
  project,
  rootEndpointPaths: rootEndpointPathsFrom(rootEndpoints),
})
```

**Always-hidden collections** (system collections, never visible): the access collections `managers` and `clients`, the system collections `images` and `files`, and every Payload internal collection (`payload-kv`, `payload-jobs`, `payload-locked-documents`, `payload-preferences`, `payload-migrations`, `payload-job-stats`).

**Excluded operations**: `DELETE` and `PATCH` are always hidden.

**`ALLOW_POST_FOR`** lists the collections that may accept POST in the public spec: `user-submissions`, the one public intake.

**An `ALLOW_POST_FOR` create is published to every project**, even though `user-submissions` is in none. It sits in no project on purpose — membership would grant that project's roles implicit read of the personal data it holds — so the project tier exempts only its base `POST`; its reads stay `x-internal`. `tests/unit/openapi-custom-endpoints.spec.ts` pins both.

**Project-based filtering.** With a project specified, only its collections show. Otherwise the union of all client-role collections shows. This uses `getProjectCollections()` and `getRoleOptions()` from `@/plugins/access` — not duplicate helpers.

## Route handler (`src/app/(payload)/api/openapi.json/route.ts`)

1. Parse the `?project=` query param.
2. Validate the project via `isValidProject()` from `@/plugins/access`.
3. `generateFilteredSpec` (`filteredSpec.ts`): generate through `payload-oapi` internals (this avoids a self-referential fetch), then apply `filterSpec()` with `rootEndpointPaths: rootEndpointPathsFrom(rootEndpoints)`.
4. Return the spec with caching headers (Cloudflare caches it at the edge).

## Documenting a custom endpoint (`custom.openapi`)

payload-oapi documents a Payload endpoint — on a collection, a global or the config root — when it carries an OpenAPI 3.1 operation under `custom.openapi`, at `/api/<slug><path>` with `:param` written `{param}`. Each endpoint here declares that operation in its own file, as `const openapi = { … } satisfies CustomEndpointDocumentation`, above the endpoint that carries `custom: { openapi }`. An endpoint without one is left out of the document, which is how a manager-only endpoint stays out (`openapi-endpoint-coverage.spec.ts` holds the list of those).

- **Building blocks** live in `@/lib/openapi/operations` (`errorResponseDoc`, `jsonResponse`, `refResponse`, `docsResponse`, `idListParam`, `fromZod`, `queryParameters`, …) and `@/lib/openapi/clientReadParametersDocs`. Its `errorResponseDoc` is not the runtime `errorResponse` from `@/lib/endpoints`; both often sit in one file.
- **Component schemas** a response names by `$ref` live in `endpointSchemas.ts`: payload-oapi has no per-endpoint home for a component, so `adjustGeneratedSpec` adds them.
- ⚠ **A `$ref` to a generated component takes the name payload-oapi gives it, which comes from the collection's `labels.singular`, not its slug** — `#/components/schemas/MeditationFrame` for `frames`. Two hand-written refs named the slug and dangled unnoticed. `sanitized-config-rules.spec.ts` now generates the real document and resolves every `$ref`.
- **Tags and `operationId`** default to the slug and a camelized path; every operation here sets its own, which replace them. ⚠ **A collection endpoint's tag is its collection's plural label, verbatim** — payload-oapi tags the generated operations with that label, so anything else gives the endpoint a section of its own. `openapi-endpoint-coverage.spec.ts` fails a tag the labels no longer spell.
- **`summary` is a short verb-first phrase**, like the generated operations' ("Retrieve the atlas sitemap for Wix"). **`description` opens with the use case** ("Use this to …"), then only what a caller needs to call it correctly — no mechanism, no history.
- **A query parameter the handler parses with Zod is published from that schema** (`queryParameters(querySchema.pick({ … }))`, the description via `.describe()`), so its bounds cannot drift from the parser's.

| Custom path                                  | Handler                                            | Response schema                                                                                |
| -------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `GET /api/frames/by-narrator/{narratorId}`   | `Frames/endpoints/byNarrator.ts`                   | paginated `#/components/schemas/MeditationFrame` (generated)                                   |
| `GET /api/audiences/for-user`                | `Audiences/endpoints/forUser.ts`                   | `#/components/schemas/AudienceIdList`                                                          |
| `GET /api/lectures/for-audience`             | `Lectures/endpoints/forAudience.ts`                | `#/components/schemas/LecturePlayerData` (hand-authored)                                       |
| `GET /api/app-cards/for-audience`            | `AppCards/endpoints/forAudience.ts`                | `#/components/schemas/AppCard` (generated)                                                     |
| `GET /api/meditations/{id}/related-lectures` | `Meditations/endpoints/lectures.ts`                | `#/components/schemas/LecturePlayerData` (hand-authored)                                       |
| `GET /api/lectures/{id}/related-meditations` | `Lectures/endpoints/relatedMeditations.ts`         | `#/components/schemas/MeditationCardData` (hand-authored)                                      |
| `GET /api/events/geojson`                    | `Events/endpoints/geojson.ts`                      | `#/components/schemas/EventFeatureCollection` (hand-authored)                                  |
| `GET /api/events/calendar/{file}?locale=…`   | `Events/endpoints/calendarFeed.ts`                 | `text/calendar` as `{ type: 'string' }` — no schema entry; **no API key accepted**, see below  |
| `GET /api/atlas/seo`                         | `src/endpoints/atlas/seo/` (root endpoint)         | `#/components/schemas/AtlasSeoResponse` (hand-authored)                                        |
| `GET /api/atlas/sitemap`                     | `src/endpoints/atlas/sitemap/` (root endpoint)     | `#/components/schemas/AtlasSitemapResponse` (hand-authored)                                    |
| `GET /api/atlas/wix/route`                   | `src/endpoints/atlas/wix/route/` (root endpoint)   | `#/components/schemas/AtlasWixRouteResponse` (from Zod)                                        |
| `GET /api/atlas/wix/sitemap`                 | `src/endpoints/atlas/wix/sitemap/` (root endpoint) | an array of `#/components/schemas/AtlasWixSitemapEntry` (from Zod)                             |
| `POST /api/clients/report`                   | `Clients/endpoints/report.ts`                      | `#/components/schemas/ClientEmbedReportResponse` (hand-authored) — **`x-internal`**, see below |

The two `/api/atlas/wix/*` paths are Wix-shaped serializers over the same resolution `/api/atlas/seo` and `/api/atlas/sitemap` answer, and their `description` says so: a non-Wix host wants the published shapes, not these. They are documented rather than `x-internal` because a Wix site's own backend is a third-party integration surface like any other — the router that calls them is generated by the CMS, but the volunteer pasting it can read what it does.

**Their schemas and query parameters are generated, not hand-written.** `src/endpoints/atlas/wix/contract.ts` declares both bodies and both queries in Zod once: the handlers parse with it, the response types are inferred from it, and `fromZod` / `queryParameters` (`@/lib/openapi/operations`) publish it as JSON Schema 2020-12 (what OpenAPI 3.1 speaks), so the documented shape cannot drift from the served one. `POST /api/clients/report`'s request body follows the same pattern, from `embedReportBody` in the handler. Every remaining schema is hand-authored; move one across when it is next touched.

`POST /api/clients/report` is the one custom endpoint deliberately hidden from `/api/docs`: its operation declares `'x-internal': true` itself, which no project tier can clear. That is intended — it is the first-party Atlas widget's telemetry channel, not a third-party integration surface, and advertising it only invites forged reports. It still appears in `/api/openapi-raw.json`, and a pinned test case in `tests/unit/openapi-custom-endpoints.spec.ts` stops a future filter change from publishing it by accident.

`GET /api/events/calendar/{file}` is documented despite taking no API key, and that is the distinction: it serves a machine-readable document at a stable URL to third-party calendar services, which is an integration surface whoever subscribes needs to be able to read about. Its signed path token is the whole access control, so the entry says so rather than leaving a reader to infer a missing gate. `{file}` is the token plus `.ics`: the endpoint matches `:file` and splits the extension itself.
`locale` names the class's own language and is clamped to one, never `all` — the maps a `locale=all`
read answers have no spelling in a calendar document. `registrationsCsv` stays out because it is admin-panel only.

`GET /api/atlas/challenge` (`src/endpoints/atlas/challenge/`, #1072) carries no `custom.openapi`, so it is absent from the document rather than `x-internal`: it answers HTML to a frame navigation, takes no API key, and its only consumer is the Atlas widget, whose `use-turnstile.ts` hook (sydevs/SahajAtlasWeb) holds the other half of the protocol.

### Root-level endpoints have no collection to key visibility off

`filterSpec` derives project visibility from a path's first segment (`getCollectionFromPath`). A **root** endpoint (registered on `config.endpoints`, not a collection) has a segment that looks like a slug but names no collection, so every project tier reads it as "not in this project" and hides it.

The route handler closes the gap with a `rootEndpointPaths` option, built by `rootEndpointPathsFrom(rootEndpoints)`: those paths stay visible in every project's spec, since a root endpoint is project-agnostic by nature (`/api/atlas/seo` answers for any client app's route).

**Derived from `rootEndpoints`, so there is no second list to keep in sync** — joining that array is the only edit needed. ⚠ **Not from the sanitized `payload.config.endpoints`**: sanitize adds Payload's own root routes there, and since payload-oapi 0.3 documents `/api/access`, reading it would publish that route to every project. The option defaults to `[]`, so an omitted call keeps the old hiding behavior. `tests/unit/openapi-custom-endpoints.spec.ts` pins both directions.

`filterSpec` marks a POST `x-internal` only for the **auto-generated base-collection create** (`POST /api/{collection}`), unless the collection is in `ALLOW_POST_FOR`. A custom POST subpath is never marked by this rule (`isBaseCollectionPath` guards this); whether one is published is its own operation's choice. The same spec file is the regression guard for both the Atlas paths and this POST rule.

`/api/audiences/for-user` documents five required query params in its own file: four progress fields (`pathProgress`, `meditationsPerWeek`, `totalMeditationsViewed`, `totalLecturesViewed`) plus `country`. The three data endpoints (`/lectures/for-audience`, `/app-cards/for-audience`, `/meditations/{id}/related-lectures`) instead take one pre-resolved `audiences` ID list, mirroring `audiencesQueryParamSchema` in `src/lib/audiences/audiencesQueryParam.ts` (#340).

## Known limitations (payload-oapi 0.3.1)

- **API-key header format** — the plugin models OAuth2 password flow, not the `Authorization: clients API-Key <key>` shape this app uses in production. `filterSpec` swaps the scheme for `API-Key`, and ⚠ **rewrites every operation's own `security` too**: payload-oapi names its scheme on nearly every operation, and an operation's requirement replaces the spec-wide one, so dropping the scheme alone left them requiring one the document did not define.
- **`GET /{collection}/{id}` is documented with the write envelope** (`{ message, doc }`), but `findByID` returns the bare document. `restoreFindByIdResponses` (`openapiOptions.ts`) puts back the shape 0.2.5 documented, and stands down once upstream does.
- ⚠ **Component names collide across collections, globals and blocks, and a collision now fails the whole document.** Names come from labels, and three globals were each labelled "Configuration", three "Translations" — one per project, told apart only by the admin's nav group. 0.2.5 kept the last of each, so the document described two of every three globals with another's shape; 0.3 throws. Each now carries its project in its own label ("Atlas Configuration", "App Translations", …), which is upstream's stated remedy. A new entity labelled like an existing one fails `sanitized-config-rules.spec.ts`, not production.
- **`/api/health` and webhook routes** are intentionally omitted — infrastructure, not part of the public client API.
- **`select` / `populate` / `depth` / `limit` / `page` / `locale`** are missing from the generated spec for auto-generated CRUD endpoints. `injectClientReadParameters()` in `specFilter.ts` fixes this: it registers definitions from `clientReadParametersDocs.ts` under `components.parameters` and `$ref`s them onto every collection list and findByID GET, skipping globals and custom subpaths (which have their own params). Added in #419, after #294 shipped with no documented bracket-notation contract. `locale` joined it in #718, which is where `locale=all` and the per-locale `_status` map are documented — a custom endpoint's own `locale` parameter says nothing about them (`docs/rules/api-clients.md`).

Review payload-oapi quarterly for fixes to these.

## Testing

Every guard is **unit** (no Payload boot):

- `tests/unit/openapi-custom-endpoints.spec.ts` — the documented operations (built from the raw configs with payload-oapi's own `generateCustomEndpoints`, `tests/utils/openapiDocs.ts`) and component schemas, `filterSpec` POST visibility and security rewrite, and `restoreFindByIdResponses`.
- `tests/unit/openapi-endpoint-coverage.spec.ts` — every client-callable endpoint carries `custom.openapi`. The other direction needs no check: a document cannot name an endpoint the config does not declare.
- `tests/unit/sanitized-config-rules.spec.ts` — the **generated** document, from the sanitized config with no database: every `$ref` and security scheme resolves, by-id reads document the bare document, `/api/access` stays internal, and the root-path exemption in both directions. Its `operationsOf()` helper, like `op()` in `openapi-custom-endpoints.spec.ts`, asserts the operation **exists** before reading `x-internal` — without that, a path missing from the spec reads as `undefined` → falsy → "visible", and every visibility assertion passes vacuously.
- `tests/unit/openapi-endpoint-auth.spec.ts` — the `DOCS_PASSWORD` basic-auth gate on `/openapi-raw.json` (passes through unset, 401 on a wrong password).

`tests/int/api-explorer.int.spec.ts` was **deleted** in the #434 audit — it only covered Payload/plugin built-ins (see `tests/COVERAGE.md`).
