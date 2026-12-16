# Globals

PayloadCMS Global Configs hold centralized configuration per project. Each
global lives in its own PascalCase folder under `src/globals/`, named after
its TypeScript export — no per-project group folders. Only the master
barrel (`src/globals/index.ts`) imports from these folders.

## Config globals (per project)

**WeMeditate Web** (admin group: System) — `homePage` (relationship to
pages, required), `featuredPages` (hasMany 2–3), `featuredArticles`
(hasMany, required, min 2 — article pages for the header dropdown),
`classPages` / `knowledgePages` / `infoPages` (hasMany, max 5).

⚠ **The `homePage` document keeps the slug `''`, never NULL.** WeMeditateWeb
reads its per-locale status with `where[slug][equals]=<homePage.slug>`, and an
empty value matches `''` alone, so a NULL home slug silently drops `/`'s
hreflang cluster. `blankAllowed` on the `pages` slug lets the home page store
`''` where every other page gets NULL or a refusal. Nothing moves `''` when
`homePage` changes: clear the old home's slug, or give it one, first.

**WeMeditate App** (admin group: WeMeditate App, tabs: First Meditation) —
`availableLocales` (above the tabs, #709),
`selfRealizationMeditation` (localized relationship to meditations),
`postRealizationLecture` (localized relationship to lecture-clips),
`vibeCheckTracks` (localized array. Each item has an `identifier` select
plus required `audio`/`subtitles` uploads).

**Sahaj Atlas** (admin group: System) — `availableLocales`,
`canonicalFallbackClient`, `reportIssueForm` (the contact form the widget
renders behind "Report an issue", filtered to `actionType: 'contact'`. Nullable:
unset hides that path in the widget), `defaultMapCenter` group (required
`latitude`/`longitude`), `defaultZoomLevel` (1–20).

**WeMeditate Web** also carries `availableLocales`, after `homePage`.

**Both We Meditate configs carry `pageTags`**, a `select` each declares inline. A page belongs to a
service when any page field of that config names it or it carries one of these tags, and a
client reads no other page (an app key also reads the website's) — `docs/rules/access.md`, "Which
pages a client reads". A page field added to either config places its pages automatically.

### `availableLocales` — the language set, gated on machine coverage

`availableLocalesField({ translationsSlug, description })`
(`src/fields/availableLocalesField.ts`) is the **source of truth for which
languages a project offers** (#645, mounted on all three config globals by
#709): the SEO endpoint and the sitemap read it for the languages an atlas page can be listed in
(`src/endpoints/atlas/AGENTS.md`).

Two invariants, both enforced in the field because a stored value that
breaks either is a wrong `hreflang` on every page:

1. **`en` is always available.** Every other locale falls back to it.
2. **A locale can only be offered once code translates it** — a committed
   machine file for that project's translations global
   (`hasMachineTranslations`, `src/lib/translations/AGENTS.md`). Publishing a
   locale only releases its editors' overrides, so it no longer opens the
   gate: a locale with no override reads as its machine text, never blank.

The check reads code, not the database, so it needs no context flag and no
published row: a seed, a spec or a fresh preview can save any covered locale.

**An unconfigured column answers `['en']`** (`readAvailableLocales`,
`src/lib/translations/availableLocales.ts`). A `defaultValue` never
backfills an existing global row, so the fallback is what a row that
predates the field shows. A wider one would tell a crawler languages have
pages before an operator offered them.

> ### ⚠ Never name a global's field `locales`
>
> A global's sub-table is named `<global_table>_<field>`, and Payload
> already uses the `_locales` suffix for a localized document's value
> table. A field called `locales` on `sy-atlas-config` generates
> `sy_atlas_config_locales`, collides with that convention, and makes
> **every read of the global** fail in Drizzle's relation builder with
> `Cannot read properties of undefined (reading 'referencedTable')` — a 500
> on `GET /api/globals/<slug>`, not a build-time schema error.
>
> Reproduced on payload 3.86.0 + db-postgres, with `select` and `hasMany`,
> as a plain array, and as a localized array. **Renaming the field is the
> fix** (`languages`) — the field's shape is unrelated. The same trap
> applies to any suffix Payload reserves for a generated table: prefer a
> name that reads as the domain concept (`languages`) over one that echoes
> a framework term (`locales`).

## Translation globals (per project)

All translations globals share a tab-based structure, built by
`buildTranslationTabs()` from a `translationsSchema.json` co-located with
the global. Versions: max 10. A global's tabs are the top-level keys of its
own `translationsSchema.json`.

⚠ **Storage holds overrides only.** A key's English is its schema `default`,
every other locale's text is a committed machine file, and one resolver merges
override → machine → English for every reader. How keys are read, saved,
reviewed, pruned and machine-translated is `src/lib/translations/AGENTS.md`;
what follows is the schema and the admin.

> ### ⚠ Two of these schemas are not ours to edit
>
> Since #1317 a site owns the keys it reads, and its declaration is copied here
> on each of its merges (`contractSync` in sydevs/claude-workflow's
> `loop-config.json`, whose `command` curls each producer's `main`, and
> a contract check in CI refuses a hand edit):
>
> | Copy                                                | Declared in                                                 |
> | --------------------------------------------------- | ----------------------------------------------------------- |
> | `SahajAtlasTranslations/widget.schema.json`         | sydevs/SahajAtlasWeb, `src/config/translations/schema.json` |
> | `WeMeditateWebTranslations/translationsSchema.json` | sydevs/WeMeditateWeb, `lib/i18n/schema.json`                |
>
> **So a key either site reads is added, reworded, renamed or removed in that
> site's repo, never here.** An editor's override in this admin wins in every
> language, English included; the weekly English sync proposes an English
> override back to the site that declares the key.
>
> ⚠ **`widget.schema.json` is the whole atlas declaration, and this server
> declares no atlas key of its own** (#1324). The five groups only it reads —
> `emails` (`@/lib/translations/emailStrings`), `event.auto_title`
> (`@/lib/eventTitle/autoTitle`), `seo` and
> `common.chrome.widget_label` (`src/endpoints/atlas/seo/`), and `submit` — are
> declared upstream like the rest, each node marked `reader`. That mark is
> SahajAtlasWeb's own: it keeps those keys out of the widget's bundle, key type
> and `select`. Here it is unread, because this admin renders every declared
> group alike, and `src/fields/translationsField.ts` holds it back from the
> emitted JSON Schema with every other extension keyword.
>
> So **a second fragment, a composition and a clash report are all gone**, and
> with them the question of which home won a key both declared. A key this
> server needs is added in SahajAtlasWeb, marked, and arrives on its merge.
> `tests/unit/atlas-translations-schema.spec.ts` holds the part still ours: that
> the five groups are present, and that the three whose keys mirror code here
> still match it.

The Atlas set is **one tab per widget view** (#706), and the key inside it
belongs to the component that owns it, not to whichever view reads it
first. There is deliberately no Region tab: `RegionView` owns no key of its
own. The catalogue itself lives in the widget
(`sydevs/SahajAtlasWeb`), so a key added there needs a home here before the
widget can read it — Appendix A of #706 is the old-to-new mapping, kept as
the cross-repo record of what each key was called.

`Seo` and `Emails` are the two exceptions to that rule: no widget view
reads either. `Seo` is the atlas landing page's `<head>` copy, read by
`GET /api/atlas/seo` (#739). `Emails` is registrant mail, read by
`resolveEmailStrings()`. Both are server-read, so a key added to either
needs a server consumer, not a widget one.

The Web tabs are in the site's **reading order**, not grouped by data type —
a translator works down a page. Most declare a single `general` sub-group;
`navigation` and `footer` stay flat. The `general` level is kept because
flattening it would rename every column (`<tab>_general`).

⚠ **No translations global declares a screen-reader-only string.** A string
only a screen reader speaks — an `aria-label`, an `sr-only` span — lives in
the site that renders it, machine-translated there and read at
`<tab>.a11y.<key>`: WeMeditate Web's `lib/i18n/a11y/`, Sahaj Atlas's
`src/config/a11y/`. Neither reads one from this API, so one declared here
would cost translators a row no site renders. A string both seen and spoken
stays here.

`tests/unit/translations-no-a11y.spec.ts` holds that, by group name and by
description, so **describe a spoken-only string "Not shown on screen."** The
description is the only one of the two checks that sees a spoken-only key
under a group named for its view, which is the shape `sy-atlas-translations`
had.

**`%{count}` is reserved for the number that selects the plural form.** A
string needing a second number uses its own name — `map.classes_shown` is
`%{shown}` of `%{count}`, and only `%{count}` picks one/other.

Three things are true of **all three** translations globals — #705 brought
them to `sy-atlas-translations` and `wm-web-translations`, #709 to
`wm-app-translations`:

- **Per-locale publish status.** Each sets
  `versions.drafts.localizeStatus: true` (the object form — `drafts: true`
  sanitises the flag back to `false`), and `payload.config.ts` sets the
  root `experimental.localizeStatus`. Payload forces the flag off per
  entity without that root flag, so a test config that forgets it runs
  every global with one status for all locales. The admin then offers
  "Publish in \<Locale\>", "Publish all locales" and "Unpublish in
  \<Locale\>"; from the local API it is
  `updateGlobal({ locale: 'fr', publishSpecificLocale: 'fr', data: { _status: 'published' } })`.
  A locale's status gates only its overrides: an unpublished locale still
  reads as its machine text, which is why these globals skip the access
  layer's published-only clause and gate in their read hook instead.
- **One resolver for every reader** (`src/lib/translations/read.ts`). An API
  client's read is filled by an `afterRead` hook, key by key, override →
  machine → English; a manager's read, and a client's with `?merge=false`, is
  storage as it is, so the admin shows what an editor typed. Server readers
  (registrant emails, auto-titles, the atlas `<head>`) call `readTranslations`
  directly. ⚠ `GET /api/atlas/seo` passes `english: false`: an untranslated
  English sentence in a `<head>` is worse than none.
- **`_locales` is a reserved suffix, and it is matched exactly.** Drizzle
  keys the localized-values table on the literal `<table>_locales`, never
  on a suffix, so `sy_atlas_config_available_locales` and its two
  siblings are safe. The `⚠` box below is still the rule for naming a
  field.

A new translations global adds its slug to `TRANSLATIONS_SLUGS`
(`src/lib/translations/machineFiles.ts`), which makes `TRANSLATIONS_SCHEMAS` in
the globals barrel fail typecheck until it names the schema too, and takes
everything else from `translationsGlobalParts`:

```typescript
import type { TranslationsSchema } from '@/lib/translations/catalog'
import { translationsGlobalParts } from '@/lib/translations/globalParts'
import translationsSchema from './translationsSchema.json' with { type: 'json' }

export const myTranslationsSchema = translationsSchema as unknown as TranslationsSchema
const parts = translationsGlobalParts('my-translations', myTranslationsSchema)

export const MyTranslations: GlobalConfig = {
  slug: 'my-translations',
  versions: { max: 10, drafts: { localizeStatus: true } },
  custom: parts.custom,
  endpoints: parts.endpoints,
  hooks: parts.hooks,
  fields: parts.fields,
}
```

### Schema → tabs

`translationsSchema.json` nests objects. Each top-level property becomes a
tab. Each leaf group emits:

- One localized JSON field, named after the leaf slug (e.g. `welcome` or
  `onboarding_welcome`), holding every `string`-typed key as flat `{ key:
value }` pairs. `TranslationsRow` renders each key as its own row.
- One localized `richText` field per `richText` key, named
  `<leafSlug>_<key>`, rendered by `TranslationsRichTextField` beside its
  English and the text code supplies.

Each tab also opens with a review bar (`reviewBarField`): counts by review
state, an "unreviewed only" filter, and "Mark all reviewed". Above the tabs,
`translationsProgressField` shows a bar of every key reviewed, and on each tab
a count of the keys still owed a look.

A top-level group may also declare `preview` — where the Live Preview panel
points while that tab is open (`{ path?, params?, autoOpen? }`, or
`{ adminPage }` for a page this admin hosts — see `previewTargetField`). The builder injects it as the tab's first field, so a
translator edits each string against the screen it appears on. It is read on
a **top-level** group only: a sub-group is a collapsible, and a collapsed one
still mounts its fields. A group with no `preview` leaves the panel on the
global's own URL. Rules and traps: `docs/rules/admin-config.md`.

**Why JSON-per-leaf-group, not a column per key**: Postgres caps a function
call at 100 arguments (`FUNC_MAX_ARGS`), and Drizzle hits this building
`json_build_array()` to aggregate a global's localized columns.
`wm-app-translations` has around 480 leaf keys — a column-per-key design
would exceed that cap on `findGlobal`. Per-leaf-group JSON keeps the
per-row UX inside it.

```json
{
  "type": "object",
  "properties": {
    "common": {
      "type": "object",
      "description": "Common UI strings",
      "properties": {
        "loading": { "type": "string", "description": "Loading indicator text" }
      },
      "additionalProperties": false
    }
  },
  "additionalProperties": false
}
```

### Translation key naming

Lowercase only. Use `_` between words (`about_meditation`, not
`aboutMeditation`). No dots — the nested schema handles grouping. Keep keys
descriptive.

### The JSON column declares its own shape

Each leaf group's JSON field carries a `jsonSchema` built by
`stringsSchema` (#705), so Payload generates a named
`<Global><Parent><Leaf>Strings` interface instead of the
`{ [k: string]: unknown } | … | null` union, and Ajv enforces the shape on
write.

- **A `validate` here must COMPOSE the built-in, never replace it.** Supplying
  one replaces Payload's built-in `json` validator — the one bound to
  `jsonSchema` — so a hand-rolled rule switches every shape check off silently.
  `createStringsJsonField` adds one check (an array, which the built-in
  short-circuits past because `[]` counts as an "empty" value) and then
  delegates to `json` from `payload/shared`.
- **Every property is optional.** Payload validates a stored column on
  every save of its document, so a `required` key would strand a locale
  that predates it, on a save that never touched translations.
- ⚠ **A retired key is left where it is, and the shape is open so that it can
  be.** `stringsSchema` emits `additionalProperties: true` for every leaf group,
  whatever the group declares — the producers' `additionalProperties: false` is
  theirs, not this server's, and deleting a key from a `translationsSchema.json`
  leaves every stored value holding it.
  Closed, the merge above validated the stored column and refused the write:
  Payload reported `The following field is invalid: <Tab> > <Group>` against a
  tab the editor never opened, and only a write that replaced that whole group
  escaped it, so the retired key's own tab was the one place that looked fine.
  #1317 opened the shape rather than sweeping. The next save of a locale drops
  an undeclared key (`onlyDeltas`), so an unread key lasts only until then.
  ⚠ **A frozen migration that dropped such a key still runs**, and its guards
  are still its guards: `jsonb_typeof(<col>) = 'object'`, because `jsonb - text`
  raises `cannot delete from scalar` and on an array removes the matching
  element instead. ⚠ **`? '<key>'` does not stand in for that**: it is true for
  a string scalar equal to the key, and true for an array holding one, so it
  excludes neither shape. `20261118_231500_wm_web_a11y_landmark_keys.ts`'s
  `dropKey` guards on `?` alone, so a `migrate:down` through it can abort.
  Import from `@/lib/migrations/englishKeyBackfill`, which carries both guards,
  rather than re-typing the nearest predecessor. A retired key needs no
  migration; a renamed one needs `renameTranslationKey` (`src/migrations/AGENTS.md`).
- **A key's English is declared beside it, as `default`, and read from code.**
  Nothing writes it into storage, so a new or reworded key reaches every
  reader on deploy with no migration. An English value stored in the admin is
  an override and wins over it.
  ⚠ **A plural key declares an object, not a string** (#1317): `{ "one": …,
"other": … }`, one value per CLDR form. English needs those two — `few` and
  `many` resolve to `other` at render. A bare string beside `plural` is ignored.
  ⚠ **A richText key's `default` is Markdown**, converted to Lexical on read.

- **Only standard JSON Schema keywords may appear.** Payload runs Ajv 8 in
  strict mode, where an unknown keyword throws at _validate_ time, not at
  boot — so `plural`, `preview`, `screenshot` and `strict` must never reach
  the emitted schema. A plural key contributes its expanded CLDR family.
  `default` is a standard keyword and is still held back: Ajv writes a declared
  default into the data it validates under `useDefaults`, so emitting it would
  make a save store copy nobody typed.

### Sub-groups render as collapsibles

A tab with sub-groups still wraps them in a Payload `group` named after the
tab (API path `tab.sub.key`, column `<tab>_<sub>`), but each sub-group is a
`collapsible`, not an inner tab. Tabs inside tabs hide every sub-group but
one. Every collapsible starts open. This is presentational only — the data
path and column name are unchanged, so no migration is involved. Mixing leaf
keys and sub-groups at one level is deliberately unsupported: declare an
explicit `general` sub-group.

A sub-group's label, like a tab's, is its slug in title case (`page_tags` →
"Page Tags"), so name a slug in words.

### Per-key character limit (`maxLength`, and `strict`)

A `string` leaf may carry an optional `maxLength` — a limit for its
on-screen UI slot (a status chip, an action label). It threads schema →
`admin.custom` → `TranslationsRow`, which counts the text a reader gets —
the machine text where nothing is saved — against the limit, and adds a
warning icon once over. **Advisory by default** — an over-limit string
still saves. The comparison lives in `lengthStatus`
(`src/components/admin/TranslationsRow/lengthStatus.ts`, unit-tested),
which counts Unicode code points. Budget generously for keys with `%{...}`
placeholders — the raw stored string is measured, and the placeholder
expands at render.

Add **`"strict": true`** beside it to make the limit block the save. The
limit is then emitted into the field's JSON Schema, so Payload refuses the
write, and the row says it will not save, in error colours, instead of
warning. Reach for it where an over-length string breaks a
layout rather than merely looking untidy. Turning an existing advisory
limit strict can make keys already over it unsaveable — check first.

```json
"online_cta": {
  "type": "string",
  "description": "Call-to-action button label for joining an online class.",
  "maxLength": 28
}
```

### Plural keys (`plural: true`)

Mark a quantity-varying key `plural: true` instead of hand-declaring the
CLDR forms. The field builder expands it for storage —
`sessions_count_one`/`_few`/`_many`/`_other` (English uses one/other.
Russian, Ukrainian, Czech add few/many). The admin renders one grouped row
of per-category inputs, showing only the categories the edited locale uses,
sharing one `maxLength` counter.

```json
"sessions_count": {
  "type": "string",
  "plural": true,
  "maxLength": 18,
  "description": "Session count appended to a course's schedule. `%{count}` = number of sessions."
}
```

A reader selects the form at render time through i18next, by
`Intl.PluralRules` — `createTranslator` for registrant mail (see
`docs/rules/email.md`), and each site's own i18next — never in the CMS.
A machine file carries exactly the forms its language uses
(`pluralCategoriesFor`).

## A client read of a global is edge-cached, metered, and purged (#710)

`GET /api/globals/<slug>` is edge-cacheable for the six client-read globals
(600s, tagged with the slug), runs the usage plugin's three gates, and purges
on write — including on `publishSpecificLocale`, since a client read is
merged from published overrides, machine text and English. `wm-app-status` is excluded from
caching: it is an operator report over cookie auth.

Two consequences when you add a global:

- **A new global gets the three gates automatically**, so a client reading it
  must send `select`. It gets **no** caching until you add its slug and TTL to
  `CACHE_TTLS.globals` (`src/plugins/cache/policy.ts`), which `CACHEABLE_GLOBALS`
  derives from — DYNAMIC is the fail-safe direction.
- **Caching also needs a Cloudflare Cache Rule term**, already covering
  `/api/globals/` as a prefix. See `DEPLOYMENT.md`.
- **`CACHEABLE_GLOBALS` is the only set.** The Cloudflare edge is the one cache
  this app invalidates, so there is nothing else to add a slug to. A consumer
  holding its own copy beyond the edge invalidates it itself, or drops it —
  never by a call from here.

Rules for the client contract: `docs/rules/api-clients.md`.

## ⚠ A `filterOptions` on a global's field needs the write to carry a user

Payload does not thread a global update's `overrideAccess` into
`validateFilterOptions`, which falls back to `overrideAccess ?? false` and reads
the related collection on the request's own authority. So a write carrying
`overrideAccess: true` and **no user** — a seed, a script, a spec — reads as
anonymous, finds nothing, and is refused as an invalid selection for every value
the filter narrows. Pass `user`. Measured on `wm-web-config.indexPages`, payload
3.93 (#1250); `tests/int/pages-nesting.int.spec.ts` carries the note.

## Project visibility

Globals are assigned to projects in `src/plugins/access/config/projects.ts`
and shown or hidden automatically by `accessPlugin`, based on the manager's
`currentProject`. Do not set `admin.hidden` by hand on a global — let the
plugin do it.
