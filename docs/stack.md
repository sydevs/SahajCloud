# Which tool does each job

Read before you write code for one of these jobs. Each row names what the repo already uses, so a
builder reaches for it instead of writing its own.

A row is added after a review correction, or where the repo has two ways and prefers one. A row a
linter can hold becomes a lint rule and leaves the table.

| Job                                             | Use                                                                                    | Not                                                                                                                             | Example                                              |
| ----------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| A field's validation                            | The type's own validator from `payload/shared`, composed (`src/collections/AGENTS.md`) | A `validate` that replaces it                                                                                                   | `src/collections/Pages/parentField.ts`               |
| A JSON column's shape                           | Zod, inline at the field, through `jsonField` (`src/collections/AGENTS.md`)            | A `.refine` in that schema — `z.toJSONSchema` drops it silently, so it never runs on a save, where `.regex()` becomes `pattern` | `src/fields/jsonField.ts`                            |
| A type for stored data                          | `src/payload-types.ts` (`src/types/AGENTS.md`)                                         | A hand-written copy beside it                                                                                                   | `src/types/schedule.ts`                              |
| Reading or writing CSV                          | `csv-parse/sync`, `csv-stringify/sync`                                                 | Splitting or joining on commas                                                                                                  | `src/plugins/eventImport/csv/upload.ts`              |
| Dates, recurrence, timezones                    | `@js-temporal/polyfill`, `rrule-temporal` (`src/fields/AGENTS.md`)                     | `rrule`, offset arithmetic on `Date`                                                                                            | `src/lib/schedule/icsBuilder.ts`                     |
| A slug                                          | `@/fields/slugify` — the one slugifier for a document slug or an anchor                | A second slugifier. The `slugify` package is for an ASCII storage key alone                                                     | `src/fields/slugify.ts`                              |
| A translated string in server code              | `createTranslator`                                                                     | A literal per locale                                                                                                            | `src/lib/translations/translator.ts`                 |
| An admin component reading or posting to `/api` | `payloadListFetcher`, `postJson`                                                       | A bare `fetch`, which answers a refusal with a status code                                                                      | `src/components/admin/helpers/payloadListFetcher.ts` |
