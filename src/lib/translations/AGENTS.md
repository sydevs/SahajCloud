# Translations

How a translations global (`sy-atlas-translations`, `wm-web-translations`, `wm-app-translations`)
is read, saved, reviewed and machine-translated. The schema, its tabs and the admin rows are in
`src/globals/AGENTS.md`.

## Three layers, one resolver

A reader of a locale gets each key from the first layer that has it:

1. **Override**: what an editor saved in the admin for that locale. Storage holds nothing else.
2. **Machine**: `machine/<slug>/<locale>.json`, committed, one file per non-English locale.
3. **English**: the English override, else the schema's `default`.

A regional English (`en-AU`) has no machine layer and reads the English override before the
default. `read.ts` loads the layers and `resolve.ts` merges them, key by key and plural form by
plural form. Every reader goes through them: an API client's REST read (the `afterRead` hook),
registrant emails, event auto-titles and the atlas `<head>`. So a page and an email never
disagree.

- **A manager reads storage as it is**, and so does this server's own read (`overrideAccess`).
  The admin must show what an editor typed. A client asking with `?merge=false` gets the
  locale's published overrides alone, which is what the weekly English sync wants.
- ⚠ **The read hook is a client's publish gate, not the access layer.** A translations global
  declares `custom.resolvesPublishState`, which takes it out of the published-only clause in
  `src/plugins/access/accessConfigs.ts`: that clause answers `{}` before any hook runs for a
  locale nobody published, which would hide its machine text. So every other answer is rebuilt
  from the schema and published layers, never passed through from `doc` — which can hold an
  unpublished locale's values or a `?draft=true` version. A read naming no single locale
  (`?locale=all`) has no reader's layers to rebuild, and gets the document's id and dates alone.
- ⚠ **`GET /api/atlas/seo` reads with `english: false`.** An untranslated English sentence in a
  `<head>` is worse than none (`src/endpoints/atlas/seo/rootStrings.ts`).
- **A fresh database, a preview and a new locale serve every key with nothing stored.** That is
  why no seed writes a translations global, and why a new or reworded key needs no migration.

## A save stores deltas

`storeTranslationDeltas` (`save.ts`, every global's `beforeChange`) drops a value equal to what
code supplies for that locale: the machine text, or in `en` the `default`. It also drops a blank,
and a key the schema no longer declares. A regional English keeps everything, because what it
falls back to is an override that can change under it.

**`PruneTranslations`** (`src/jobs/`) catches a value that came to equal code after it was
stored, for example a machine file regenerated to match an editor's wording. Each night it
republishes such a locale through the same hook. ⚠ It skips a global with any pending draft:
publishing one locale rebuilds the global from its published copy, which would bury another
locale's draft.

## Review marks

Each global keeps a hidden, localized `review` JSON field that only managers can read. It holds
one mark per key: hashes of the English and of the reader's text at the moment someone checked
them (`review.ts`). The state is derived and never stored:

| Mark                                   | State           |
| -------------------------------------- | --------------- |
| none                                   | Machine         |
| both hashes match today's text         | Reviewed        |
| the English or the reader's text moved | Needs re-review |

- **Only the admin writes a mark, and a save keeps the marks it carries.** Typing in a row ticks
  its Reviewed box, clearing the row unticks it, and the box toggles either way, so an untick
  survives the save. "Mark all reviewed" on a tab's review bar ticks every key still owed.
- **A write from anywhere else moves no mark** (`keptReviewMarks`): a script or a job carries the
  stored marks through, so text it changes reads as Needs re-review, never as someone's review.
  Pruning moves none either, rightly: the reader's text, which the mark hashes, stays the same.
- **English carries no marks**, regional English included. It is the source.
- ⚠ **A stale override still wins.** The mark flags it for a look; it never hides it.

The admin rows read their English and code text from
`GET /api/globals/<slug>/translation-reference?locale=` (managers only). That is the only way a
machine file reaches the browser. A row with nothing saved shows the code text in its input, framed
dashed and labelled where it comes from, but kept out of the form, so opening a locale changes
nothing and a save stores only what was edited.

## Machine files

A file is complete when every declared key with English has a value that:

- keeps its English's placeholders, links and line breaks;
- keeps the glossary's spellings (`src/lib/glossary/glossary.json`, shared with transcription);
- fits a `strict` limit;
- carries every plural form the language uses (`pluralCategoriesFor`).

`sources` holds a hash of the English each value was translated from, so a reworded key reads as
owed again. `tests/unit/machine-check.spec.ts` fails CI on any file short of that.
`pnpm translations:machine check` runs the same functions locally.

**Writing them is an agent's job**, through `pnpm translations:machine` (`scripts/`):

1. `todo` writes a work list per file that falls short: each key's English, its limits, the
   forms it needs, the glossary terms it uses, and the language's style note.
2. An agent translates the list.
3. `apply` checks each answer, writes what passes into `machine/`, and regenerates the registry
   (`machine/index.ts`).
4. `check` confirms.
5. `prune` drops keys no schema declares any more.

The loop runs this on every schema sync. Do the same by hand after a change to a schema here.

**A locale is offered only once its machine file exists** (`hasMachineTranslations`, the
`availableLocales` gate). Adding a language means adding it to `LOCALES`, writing the enum
migration, then running `todo --locale <code>` for all three globals. Rename any page whose slug
is the new code first: `LANGUAGE_SLUGS` (`src/collections/Pages/webPath.ts`) refuses only a save
that brings one, and WeMeditateWeb would read that page's address as the language.

⚠ **A new language also owes `glossary.json` a `style` note and a `rendering` for every term
that has any** (#1426), or `tests/unit/glossary.spec.ts` reds the unit lane — the gap is
invisible to the work list itself, which reads a missing rendering as a term with no
guidance. Write each rendering from the files the `todo` run above produces, once they land.

## Renames

A schema's `renamedFrom` carries a key's words across in two places:

- **The machine files.** `apply` keeps the old key's value, so a renamed key is not retranslated.
- **Storage.** A data-only migration calls `renameTranslationKey`
  (`src/lib/migrations/englishKeyBackfill.ts`). It moves every locale's override and review mark.
  `tests/unit/translation-renames.spec.ts` fails a declared rename that has no such call.

## English flows back upstream

Two schemas are copies of a site's own declaration (`src/globals/AGENTS.md`). An English override
an editor saves here wins at once. The weekly English sync (sydevs/claude-workflow) reads
`?merge=false` and opens a PR in the declaring repo to make that override the `default`. Once the
PR merges and the schema syncs back, the override equals the default, and the next save or prune
drops it.
