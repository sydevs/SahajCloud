# Which tool does each job

The builder's ladder and the scout read this before code is written. Each row names what the repo
already uses for a job, so nobody writes a second answer to it.

A row is added after a review correction, or where the repo has two ways and prefers one. A row a
linter can hold becomes a lint rule and leaves the table.

| Job                                             | Use                                                                                    | Not                                                                        | Example                                              |
| ----------------------------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------- |
| A field's validation                            | The type's own validator from `payload/shared`, composed (`src/collections/AGENTS.md`) | A `validate` that replaces it                                              | `src/collections/Pages/parentField.ts`               |
| A type for stored data                          | `src/payload-types.ts` (`src/types/AGENTS.md`)                                         | A hand-written copy                                                        | `src/types/schedule.ts`                              |
| Reading or writing CSV                          | `csv-parse/sync`, `csv-stringify/sync`                                                 | A split or join on commas                                                  | `src/plugins/eventImport/csv/upload.ts`              |
| Dates, recurrence, timezones                    | `@js-temporal/polyfill`, `rrule-temporal` (`src/fields/AGENTS.md`)                     | `rrule`, offset arithmetic on `Date`                                       | `src/lib/schedule/icsBuilder.ts`                     |
| A document slug or an anchor                    | `@/fields/slugify`                                                                     | A second slugifier. The `slugify` package spells an ASCII storage key only | `src/fields/slugify.ts`                              |
| A translated string in server code              | `createTranslator` (`docs/rules/email.md`)                                             | A literal per locale                                                       | `src/lib/translations/translator.ts`                 |
| An admin component reading or posting to `/api` | `payloadListFetcher`, `postJson`                                                       | A bare `fetch`                                                             | `src/components/admin/helpers/payloadListFetcher.ts` |
