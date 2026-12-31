# Which tool does each job

The builder's ladder and the scout read this before code is written. Each row is a job with one
owner here that a builder could write a second time.

- A row stays where lint holds it too: this table is read before the code exists, and lint after.
- A ban on a syntax lives only in lint, with its reason in the message (`eslint.config.mjs`).
- A job that a path-scoped guide owns is one line pointing at the guide.

## Held by lint

`OWNED` in `eslint.config.mjs` refuses the import, the global or the property outside its owner.
Two bans are blocks beside it, because each is scoped to one folder rather than to all of `src/`:
`no-console` and the admin panel's own `fetch`. Every ban's owners are listed there with the reason
each cannot use the owner — a list that may shrink and never grows without one.

| Job                                           | Use                                                                                   | Not                                                                                                              | Example                                      |
| --------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Signing or verifying a token                  | `signToken`, `verifyToken`                                                            | `jose` at a call site                                                                                            | `src/lib/utilities/signedToken.ts`           |
| A timezone list or check                      | `@/lib/timezones`                                                                     | `@vvo/tzdb`. `Intl.supportedValuesOf` varies with the host's ICU                                                 | `src/lib/timezones/index.ts`                 |
| Countries and their regions                   | `@/lib/geography`                                                                     | `country-region-data`, a hand-kept list                                                                          | `src/lib/geography/index.ts`                 |
| An audio file's duration                      | `extractAudioDuration`                                                                | `music-metadata` at a call site                                                                                  | `src/lib/audio/duration.ts`                  |
| Object storage: R2, Cloudflare Images, Stream | the adapters in `src/plugins/storage` (`docs/rules/storage.md`)                       | an `@aws-sdk/*` client elsewhere                                                                                 | `src/plugins/storage/storagePlugin.ts`       |
| Sizing an uploaded image                      | a Cloudflare Images variant (`docs/rules/storage.md`)                                 | `sharp`, which draws the email icon PNG only                                                                     | `src/plugins/storage/urlFields.ts`           |
| A document slug or an anchor                  | `@/fields/slugify`                                                                    | A second slugifier. The `slugify` package spells an ASCII storage key only                                       | `src/fields/slugify.ts`                      |
| Dates, recurrence, timezones                  | `@js-temporal/polyfill`, `rrule-temporal` (`src/fields/AGENTS.md`)                    | `rrule`, offset arithmetic on `Date`                                                                             | `src/lib/schedule/icsBuilder.ts`             |
| Code one job needs                            | the job's own folder; `src/lib` once two owners need it (`src/AGENTS.md`)             | an import into `@/jobs/<Job>/` from outside `src/jobs`                                                           | `src/jobs/Digests/buildDigest.ts`            |
| A log line                                    | `payload.logger` on the server, `clientLogger` in a client component                  | `console.*`                                                                                                      | `src/lib/logger/clientLogger.ts`             |
| An environment value on the server            | `serverEnv` from `@/lib/env`; a platform value from `@/lib/env/deploymentEnvironment` | `process.env.X`. A browser read is the one exception, as a literal `process.env.NEXT_PUBLIC_X` (`src/AGENTS.md`) | `src/lib/env/server.ts`                      |
| A date or time an English reader sees         | `@/lib/datetime` — an `en-GB` date, an `en-US` clock                                  | `new Intl.DateTimeFormat`, `toLocaleString`. A localized one is `@/lib/notifications/registrationDetails`        | `src/lib/datetime/index.ts`                  |
| An admin component reading or writing `/api`  | `payloadFetcher`, `sendJson`, `postAndReload`                                         | A bare `fetch` under `src/components/admin/`                                                                     | `src/components/admin/helpers/payloadApi.ts` |

## Held by this table only

| Job                                       | Use                                                                                    | Not                                                                 | Example                                 |
| ----------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | --------------------------------------- |
| A field's validation                      | The type's own validator from `payload/shared`, composed (`src/collections/AGENTS.md`) | A `validate` that replaces it                                       | `src/collections/Pages/parentField.ts`  |
| A type for stored data                    | `src/payload-types.ts` (`src/types/AGENTS.md`)                                         | A hand-written copy                                                 | `src/types/schedule.ts`                 |
| Reading or writing CSV                    | `csv-parse/sync`, `csv-stringify/sync`                                                 | A split or join on commas                                           | `src/plugins/eventImport/csv/upload.ts` |
| A translated string in server code        | `createTranslator` (`docs/rules/email.md`)                                             | A literal per locale                                                | `src/lib/translations/translator.ts`    |
| A call to another service                 | `fetch` with `AbortSignal.timeout`, retried by `p-retry` where a retry can help        | A call with no timeout, a hand-written retry loop                   | `src/lib/mapbox/geocoder.ts`            |
| Reading another service's answer          | A zod schema, `safeParse`d where the body arrives                                      | A cast to a hand-written interface, which checks nothing            | `src/lib/mapbox/feature.ts`             |
| The same work over many records           | `p-map` with a `concurrency`                                                           | An unbounded `Promise.all` over a collection                        | `src/plugins/eventImport/rows.ts`       |
| Geocoding an address or a place           | `geocodeLocation`, `lookupMapboxPlace`                                                 | A second Mapbox call                                                | `src/lib/mapbox/geocoder.ts`            |
| A bounding box: build, grow, test a point | `@/lib/geography/bbox`                                                                 | `LngLatBounds` from mapbox-gl, a second antimeridian check          | `src/lib/geography/bbox.ts`             |
| Comparing two spellings of a name         | `comparableText`                                                                       | A `toLowerCase().normalize()` chain; `slugify`, which keeps accents | `src/lib/utilities/comparableText.ts`   |
| A language's name or code                 | `iso-639-1`, and `@/lib/locales` for the locales we publish                            | A hand-kept list                                                    | `src/lib/locales/languageOptions.ts`    |

⚠ **One reader is outstanding against _Reading another service's answer_.** `src/lib/turnstile/verifyTurnstile.ts` casts Cloudflare's siteverify body, so a renamed key reads as a rejected visitor rather than a failed gate (#1472). A client answering `unknown` satisfies the row where its consumer parses and nothing reads the body in between — `TranscribeRecording/lemonfoxClient.ts` into `normalize.ts`, `eventImport/sycenters/api.ts` into its own callers.

## Owned by a guide

| Job                                                                        | Guide                     |
| -------------------------------------------------------------------------- | ------------------------- |
| A custom endpoint: the handler, registration, auth, OpenAPI                | `docs/rules/endpoints.md` |
| An email: the sender, templates, localized copy, icons                     | `docs/rules/email.md`     |
| An admin component: Payload's own components first, styling, access gates  | `docs/rules/admin-ui.md`  |
| A scheduled job: its queue, `autoRun`, and what each job's code cannot say | `src/jobs/AGENTS.md`      |
