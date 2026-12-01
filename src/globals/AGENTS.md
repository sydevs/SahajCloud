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

### `availableLocales` — the language set, gated on published translations

`availableLocalesField({ translationsSlug, description })`
(`src/fields/availableLocalesField.ts`) is the **source of truth for which
languages a project offers** (#645, rewritten by #705, mounted on all three
config globals by #709): the SEO endpoint reads it for every atlas page's
`hreflang` cluster. It replaced `sy-atlas-config.languages`, an unvalidated
array of `{ code }` rows.

Two invariants, both enforced in the field because a stored value that
breaks either is a wrong `hreflang` on every page:

1. **`en` is always available.** Every other locale falls back to it.
2. **A locale can only be offered once that project's translations are
   published in it.** The field reads the translations global once per
   request at `locale: 'all'` and rejects any selection whose `_status` is
   not `published`.

⚠ **English is exempt from the publish gate, and that is not an oversight.**
It is mandatory rather than chosen, so gating it is a deadlock, not a gate:
Payload validates the merged document on **every** save of the global — not
only when someone edits this field — and the migration that adds per-locale
`_status` lands every locale as `draft`. Gating English would leave both
config globals unsaveable after deploy, with an error telling the operator to
publish the one locale they cannot deselect. The same holds for
`wm-app-config` since #709.

⚠ **`locale: 'all'` is load-bearing.** A single-locale read resolves
`_status` through the English fallback, so an untranslated locale reports
itself published and the gate opens for everything. Only the raw per-locale
map answers correctly.

`req.context.skipAvailableLocalesCheck` relaxes the publish check for the
**local API only** — seeds and specs that create a config row before
anything is published. `en` stays required with it set. It is unreachable
over REST: Payload hard-codes `context: {}` on every REST request.

⚠ **Every partial write to any of the three config globals must carry
`availableLocales`.** Payload merges the stored value into the field's
sibling data and validates it, so a `required` field with no stored value
refuses a write that never mentioned it. A seed importer and four
integration suites each needed a line for this. `['en']` alone needs no
`skipAvailableLocalesCheck` — the field returns early once the gated set is
empty, above the check that reads stored data.

**An unconfigured column answers `['en']`** (`readAvailableLocales`,
`src/lib/translations/availableLocales.ts`), not the ten launch locales the
deleted `ATLAS_DEFAULT_LOCALES` used to supply. A `defaultValue` never
backfills an existing global row, and production's row exists — so the
fallback is what production sees on deploy. A wider one would tell a
crawler nine languages have pages before an operator said any of them were
translated.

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
> site's repo, never here.** Wording in every language, English included, is an
> editor's in this admin — a `default` is only where a key starts.
>
> `SahajAtlasTranslations/translationsSchema.json` is still ours, and holds only
> what this server reads: `emails` (`@/lib/translations/emailStrings`),
> `event.title` (`@/lib/eventTitle/autoTitle`, `@/lib/eventQuality/titleTemplates`),
> `seo` and `common.chrome.widget_label` (`src/endpoints/atlas/seo/`), and
> `submit`. `schema.ts` composes the two, and a leaf both declare is a defect:
> the two homes are then free to disagree about that key's English, its length
> limit and whether it is plural. It is **reported, not thrown** — the
> composition runs at module load, where a throw takes the admin, the API, the
> CLI and `prodMigrations` down together. The first fragment wins, `onInit` logs
> the clash, and `tests/unit/atlas-translations-schema.spec.ts` is the gate that
> keeps one from merging.
>
> ⚠ **`submit` is ours only until SahajAtlasWeb declares it.** The widget reads
> that tab, so it belongs upstream; it stays here because a tab neither fragment
> declares is swept, and 61 keys of live copy would go with it.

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
  ⚠ "Publish all locales" includes empty ones, which `availableLocales`
  then accepts.
  ⚠ The migration that moves `_status` into `<global>_locales` adds the
  column with `DEFAULT 'draft'`, so **every locale lands unpublished** —
  English included — and the previous whole-global status is not carried
  across. English being in that set is what makes a client's published read
  blank rather than partial: `clientEnglishFallback` reads English with
  `draft: false` too, so it has nothing to merge from. For the two web
  globals that was a seed step; for `wm-app-translations` it is live app
  content, so an operator republishes each locale after that deploy, with
  "Publish in \<Locale\>" rather than the all-locales button above.
- **An English merge for API clients.** `clientEnglishFallback`
  (`src/lib/translations/clientEnglishFallback.ts`) is an `afterRead` hook
  that fills blank or missing keys from English when
  `req.user.collection === 'clients'`. A manager read is untouched on
  purpose — the admin and the status report must keep showing which keys
  are empty. It never re-adds a field the caller's `select` stripped, and
  it never throws.
  ⚠ **A reader that wants the locale's true copy opts out**, with
  `withoutEnglishFallback(req)` beside the hook (#739). `GET /api/atlas/seo`
  does, for the atlas landing page's `seo` group: the merge is right for
  widget chrome — a blank button label is a broken UI — and wrong for a
  `<head>`, where an untranslated English sentence is worse than no sentence.
  Pair it with `fallbackLocale: false`, which turns off Payload's own
  per-field substitution. Say it in the request rather than stripping the
  caller's user to make the hook's identity check answer `false`: identity is
  the hook's proxy for intent, not the intent itself, and the read keeps its
  real user for access control and every other hook. A new server-side reader
  has to decide which of the two policies it wants.
- **`_locales` is a reserved suffix, and it is matched exactly.** Drizzle
  keys the localized-values table on the literal `<table>_locales`, never
  on a suffix, so `sy_atlas_config_available_locales` and its two
  siblings are safe. The `⚠` box below is still the rule for naming a
  field.

### ⚠ Two Atlas groups hold live production data

`emails` (registrant mail) and `event.title` (the CMS auto-titles) are the
only translations anywhere that an editor has actually written. Everything
else is seeded copy. So `seeds/translations/import.ts` never sends either
group for any locale but English, and for English it fills only a key that
is **blank** — writing the whole merged group back, because a JSON column is
replaced wholesale and sending just the blanks would delete the values
beside them. #706's migration leaves both columns untouched in both
directions. Keep that property when you change either.

The Atlas `Emails` group is read **server-side** by `resolveEmailStrings()`
(`src/lib/translations/emailStrings.ts`), which supplies localized chrome
for registrant mail. Payload's locale fallback is **per field, not per
key**: a JSON blob that omits a key returns `undefined`, not the English
value, so the resolver merges over English key defaults. Add a key to
`translationsSchema.json` **and** to `EMAIL_STRING_DEFAULTS`, or it renders
blank in every locale that has any translation at all.

```typescript
import { buildTranslationTabs, type TranslationsSchema } from '@/fields/translationsField'
import translationsSchema from './translationsSchema.json' with { type: 'json' }

export const MyTranslations: GlobalConfig = {
  slug: 'my-translations',
  versions: { max: 10, drafts: true },
  fields: [
    {
      type: 'tabs',
      tabs: buildTranslationTabs(translationsSchema as TranslationsSchema, 'my-translations'),
    },
  ],
}
```

### Schema → tabs

`translationsSchema.json` nests objects. Each top-level property becomes a
tab. Each leaf group emits:

- One localized JSON field, named after the leaf slug (e.g. `welcome` or
  `onboarding_welcome`), holding every `string`-typed key as flat `{ key:
value }` pairs. `TranslationsRow` renders each key as its own row.
- One localized `richText` field per `richText` key, named
  `<leafSlug>_<key>`, with a `RichTextReference` description showing the
  English reference value.

A top-level group may also declare `preview` — where the Live Preview panel
points while that tab is open (`{ path?, params?, autoOpen? }`, see
`previewTargetField`). The builder injects it as the tab's first field, so a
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
- ⚠ **A retired key must be swept, or the global cannot be saved.** Since #1317
  the boot reconciliation sweeps it — see "A key's English is declared beside
  it" below — so this is no longer a migration you write. It is still the
  reason the sweep exists, and the guards below are still the guards, so read
  it before you touch either.
  Deleting a key from a `translationsSchema.json` leaves every stored value
  holding it, and the group still declares `additionalProperties: false` — so
  the merge above validates the stored column and refuses the write. Payload
  reports `The following field is invalid: <Tab> > <Group>` against a tab the
  editor never opened, and only a write that replaces that whole group escapes
  it, which is why the retired key's own tab is the one place that looks fine.
  Sweep both `<global>_locales` and `_<global>_v_locales` — a global's update
  loads the document from the `latest: true` version row, so a key left there
  returns on the next save. Guard the delete with
  `jsonb_typeof(<col>) = 'object'`: `jsonb - text` raises
  `cannot delete from scalar`, which would abort the boot migration, and on an
  array it removes the matching element instead. ⚠ **`? '<key>'` does not stand
  in for that**: it is true for a string scalar equal to the key, and true for
  an array holding one, so it excludes neither shape.
  `20261118_231500_wm_web_a11y_landmark_keys.ts`'s `dropKey` guards on `?`
  alone, so a `migrate:down` through it can abort. Import from
  `@/lib/migrations/englishKeyBackfill`, which carries both guards, rather than
  re-typing the nearest predecessor.
  `20261101_191500_atlas_drop_time_in_place` is the worked example (#1057; squashed away, read it at `c70081c0`), and
  this holds for all three translations globals — `stringsSchema` sets
  `additionalProperties` from the group, and every leaf group in all three
  declares it `false`.
  ⚠ **A local database never runs that sweep.** `push: !isProduction` syncs the
  schema and never replays the chain, so a checkout seeded before the
  retirement keeps the key and refuses every save in the local admin.
  Re-seed it — `pnpm db:migrate` is not the recovery, since an empty
  `payload_migrations` replays the whole chain and fails on its first
  `CREATE TABLE`.
- **A key's English is declared beside it, as `default`.** The seed files reach
  only a fresh database, so a new key would otherwise be blank in production
  until someone typed it into the admin — which it was, through one hand-written
  data migration per key, three of them in the 48 hours before #1218 replaced
  the convention.
  `src/lib/translations/englishDefaults.ts` owns both readers: the translations
  seed merges the declared defaults under its corpus file for a fresh database,
  and `reconcileEnglishDefaults` fills a database that already holds the global,
  from `onInit` on every boot, after the migrations have run.
  ⚠ **It fills an absent key and nothing else.** It runs on every boot, so
  filling a _blank_ English value would overwrite an operator who emptied one,
  again at every restart. The seed is the one writer that treats blank as
  absent, because a seed run is a deliberate act.
  ⚠ **English only.** Every other locale resolves through
  `clientEnglishFallback`, so a default written into `fr` would be a translation
  nobody made.
  ⚠ **A plural key declares an object, not a string** (#1317): `{ "one": …,
"other": … }`, one value per CLDR form, each filling its own storage key.
  English needs those two — `pluralize()` resolves `few` and `many` to `other`
  at render — and a form the declaration omits is left absent rather than
  guessed at. A bare string beside `plural` names no storage key and is
  ignored, which is what the family used to need `addEnglishKey` in a data-only
  migration for.
  ⚠ **The corpus file must not carry a key that declares a `default`**, or the
  two copies are free to disagree. `tests/unit/wm-web-translations-seed.spec.ts`
  and `tests/unit/atlas-translations-schema.spec.ts` each hold both halves, for
  their own global.
  ⚠ **A spec reading a key's English out of a corpus file reads one home of
  two**, so it stops seeing a key whose copy moves into the schema — silently,
  since the lookup merely misses. The atlas placeholder and untranslated-value
  checks merge both homes for that reason.
  ⚠ **Since #1317 the boot applies every schema change, not only an addition.**
  `reconcileEnglishDefaults` runs five steps in order, and a site's key change
  therefore arrives as a sync commit with no migration beside it:

  1. **Sweep** a stored key the schema no longer declares, recording its words
     in `payload.kv` first (`@/lib/translations/schemaArchive`). It walks the
     `_locales` table's own jsonb columns, not the schema's, so a whole leaf
     group a site stopped declaring is recorded and emptied too — that column
     outlives its declaration, because a sync commit carries no DDL. ⚠ A
     richText field is a jsonb column as well, so an **undeclared** column is
     swept only where every stored value is a string.
  2. **Rename**, where a leaf declares `renamedFrom: "<old.dotted.key>"` — it
     takes the old key's words in every locale, from that record.
  3. **Restore** a declared key the record holds, so a key swept when a site
     stopped declaring it comes back with its translations when it returns.
  4. **Reword**, replacing English that still holds the default a previous boot
     wrote. The record holds the **declared default last applied**, which is how
     it tells its own value from one an editor typed — that is the whole safety
     property, and the reason a rewording used to need a migration.
  5. **Add** a declared default where nothing is stored, as before.

  Steps 3 and 5 fill an absent key only, so neither can overwrite an editor.
  Steps 2 and 4 do replace a value, and both are gated on it being exactly that
  recorded default. ⚠ **A rename is one-shot**, recorded per key: nothing prunes
  the swept record, so an ungated rename would find words to carry on every boot
  for good — hundreds of statements for work already done, and its one replacing
  write getting another chance, every restart, to overwrite an editor.

  ⚠ **A retired group's column is dropped a deploy later than the keys, never in
  the same one.** Migrations run before `onInit`, so a column this deploy drops
  is gone before the sweep could read it — and locally `push: !isProduction`
  drops it before `onInit` too, whatever the migration chain says. Leaving it one
  deploy costs an unread column and lets step 1 do the whole job: it walks
  `information_schema`, so a column no schema declares is still swept, and a
  `renamedFrom` in the same boot then finds the words. A drop landing with the
  retirement would instead need the words copied out by hand first, ahead of the
  DDL.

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
`admin.custom` → `TranslationsRow`, which shows the limit and, once
exceeded, a live count plus a warning icon. **Advisory by default** — an
over-limit string still saves. The comparison lives in `lengthStatus`
(`src/components/admin/TranslationsRow/lengthStatus.ts`, unit-tested),
which counts Unicode code points. Budget generously for keys with `%{...}`
placeholders — the raw stored string is measured, and the placeholder
expands at render.

Add **`"strict": true`** beside it to make the limit block the save. The
limit is then emitted into the field's JSON Schema, so Payload refuses the
write, and the row renders an error ("over the limit, this will not save")
instead of a warning. Reach for it where an over-length string breaks a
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
`EMAIL_STRING_DEFAULTS` must define the same expanded family (English
suffices. `few`/`many` fall back to `other`).

## A client read of a global is edge-cached, metered, and purged (#710)

`GET /api/globals/<slug>` is edge-cacheable for the six client-read globals
(600s, tagged with the slug), runs the usage plugin's three gates, and purges
on write — including on `publishSpecificLocale`, since a client read is
published-only and merged with English. `wm-app-status` is excluded from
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
