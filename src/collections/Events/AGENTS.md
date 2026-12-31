# Events

Rules that apply to `events` alone. The cross-collection rules — validation,
hooks, trash — are in `src/collections/AGENTS.md`, and the schedule field is in
`src/fields/AGENTS.md`.

## Copy is stored once per offered language

`title`, `description`, `website`, `address.venueName` and `address.room` are declared
`translatable()`, and `translatableFieldsPlugin` (`src/plugins/translatableFields/`) turns each
into rows of `{ language, value }` (`titleTranslations`, …) beside a computed field of the old
name. The rows are the only storage, so reordering or changing `languages` moves no text.

- **A read answers in its locale's language** (`pickTranslation`): that language's row where the
  class is offered in it, else the first listed language that has one — the original. `title`
  is `onlyWhenOffered`: in a language the class is not offered in, or with no title at all, it
  reads the auto-title composed in the reader's locale (`eventTitleFallback`). A blank title is
  therefore no row, never a stored auto-title. `translationFallback` names the language the copy came back in where the class is not offered
  in the one read, and is null where it is.
- **API clients never get the rows** (`withholdRows`), whatever their `select` names; a manager
  does, padded with an empty row per listed language so the form opens with one to type in.
- **A plain write lands as a row** (`writePlainValues`): in the request's language where the class
  is offered in it, else its first. The class import, a proposal merge and a REST client write
  `title` as before. ⚠ A bulk update naming a plain value is refused: it names no one document's
  languages. ⚠ Payload's own field pass, run outside an operation, needs `plainValuesAsRows` first
  — the class import's `fieldErrors` is the one caller.
- **An accepted correction lands on the text its sender read** (`LAND_WHERE_READ` on the write's
  context): in the sender's widget locale (the proposal's `locale` key), on the row a read there
  answers from — the original, where that language has no row of its own. The reviewer's diff
  reads the target in that locale too.
- **The admin edits one language at a time** (`TranslatableField`): a toggle per listed language,
  shared by every translatable field on the page.

⚠ **`label` is what the admin lists, sorts and searches by**, never `title`, which is computed and
cannot be queried or sorted. `stampEventLabel` writes the English title, else the English
auto-title, else the first language's title, and refuses to publish a class with none of them.
A region rename queues `refreshEventLabels` for the classes auto-titled from it.

⚠ **The listing-quality checks judge the first language's copy** (`translatedCopy`) and count
an offered language missing a title or description that another has (`translations.missing`).

## The Atlas event feed and registration contract

`GET /api/events/geojson` and `POST /api/user-submissions` back the Sahaj Atlas widget. A finished event stays published but drops off the feeds (#603/#604). `ExpireEvents` marks it `finished` without unpublishing, so `GET /api/events/:id` still renders an "Ended" panel. The public feeds exclude it via `excludeFinishedEvents`, keyed on `schedule.lastDate`. Registration is gated server-side (#599) on the unified intake: a `POST /api/user-submissions` with `type: registration` refuses external-mode, ended, started-course or full events with a `409` and a stable `code` at `errors[].data.code`. A denormalized `registrationsFull` boolean lets the widget show "Full" without a live count, from the `user-submissions` registration rows.

⚠ **The subscribable calendar address carries the language it was read in.** A calendar server
fetches the feed for its subscriber with no locale of its own, so `calendarFeedUrl` appends the
reader's `?locale=`, and an address minted before that existed still answers in the default
language. A manager who copies the address off the admin page pins the language they were reading
it in — the field's description says so.

## `publicStatus` says whether a class is public, and why not

The admin's "Status" column replaces `_status` in every table of classes, and is for people reading
the admin: nothing gates on it. `stampPublicStatus` derives it on every save.

⚠ **A write beneath the hooks (`payload.db`, SQL) that moves `_status`, `verificationStage` or
`deletedAt` must write `publicStatus` too**, on the row and on its latest version: the next draft
save reads the latest version's stamp to keep a public class public.

## One control, two stored facts

"How often does this class meet?" is one control, `EventFrequencyField`, over
two fields that each store their own fact: `inactive` (an editor reads it as
**On-demand** — no fixed schedule, and a time arranged through the public
contact, which such a class must carry) and `schedule.recurrenceType`. One-time
is an empty `recurrenceType`. The control is a `ui` field that writes both in
the form, so nothing on the server keeps them in step, and every other writer —
the class import, the proposal merge, a REST client — sets the two directly.

Choosing On-demand leaves `recurrenceType` alone: the schedule group is hidden,
not cleared, so choosing a pace again restores it. `scheduleFields`'
`hasRecurrenceControl: false` hides the group's own Repeats select and summary,
which the Schedule tab draws above the control instead (`EventScheduleNotice`).

## `allowContact` gates the read, the save and the write

The three public contact fields answer `null` on every read while the box is
off, and are emptied on every save where it is off. `withheldUnlessAllowed()`
(`hooks/withholdContact.ts`) declares both on each field it is spread into, so
a field cannot take the read gate without the clear. `admin.condition` hides a
field without clearing it, and the widget reads `contactPhone` with no gate of
its own.

⚠ **A read gate cannot withhold a column from a `where`.** A field
`afterRead` hook governs the value returned, never the query, and nothing
bounds a client's `where` — `validateClientQueryParamsHook` reads `select` and
the range bounds alone, and returns before any of it for a `count`. A stored
number therefore answers `where[contactPhone][contains]` one character at a
time, to any key holder, and the widget's key is published in every host page.
Emptying the column is the only answer.

⚠ **Clear on the resolved state, never the transition.** A row written with
the box already off — an API create, a CSV import — never transitions, so a
transition-only hook leaves exactly that row queryable. A caller meaning to
offer a contact sends the box with it, which `newEventDefaults`, `updatePatch`
and `eventData` all derive.

⚠ **A write that leaves the box out is refused, not cleared.** While the box is
off, a phone or an email sent without `allowContact` fails with a 400
(`refuseContactWithoutBox`) rather than vanishing in the clear. Only a field
`beforeValidate` hook on the box can see the omission: Payload fills an omitted
field from the stored row right after that field's own hooks, so every later
hook reads the box as sent. Naming it `false` is an answer — the admin form
sends that, with whatever was typed before the box was unticked — and the clear
empties it.

## The street and town are per locale, and a job names them

`address.street` and `address.city` are localized (`localizedPlaceNames` in
`addressFields`). `queueAddressLocalization` queues `localizeEventAddress`,
which names every locale from Mapbox; both carry the rule and its ⚠ lines.
`scripts/localize-event-addresses.ts` runs the same work over the classes that
predate the job.
