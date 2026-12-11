# Events

Rules that apply to `events` alone. The cross-collection rules — validation,
hooks, trash — are in `src/collections/AGENTS.md`, and the schedule field is in
`src/fields/AGENTS.md`.

## `title`: a field a hook fills for you

A field a `beforeChange` hook auto-fills has to break the conditional
validation rule in `src/collections/AGENTS.md` (do not return `true` for an
empty value inside `validate`), because **no field hook runs in the
browser**. Server-side the order is hooks → `validate`
(`payload/dist/fields/hooks/beforeChange/promise.js` — hooks at line 58,
`validate` at 86), so the value is already filled by the time it's checked.
The admin panel validates _before_ sending the request, with no hook to
fill anything — so `required` refuses the blank field outright, and "leave
it blank and we'll write it for you" becomes unreachable.

Permitting the blank in `validate` unblocks the browser but disarms
`required`, because supplying `validate` **replaces** the default that
enforces it (`payload/dist/fields/config/sanitize.js` installs the default
only when `validate === undefined` — also why a custom validator must
compose with `text` from `payload/shared`, or it silently drops
`maxLength`).

So put the guarantee where the knowledge is.
`src/collections/Events/hooks/eventTitle.ts`: the **hook** throws a
`ValidationError` when the auto-fill comes up empty — it is the only party
that knows whether it had anything to work from. The **validator** answers
only the cheap question the browser can answer (is a value _plausible_),
and never pretends to be the enforcement.

Don't reach for `event: 'submit'` to tell browser from server — Payload's
server path also passes `event: 'submit'`, so it discriminates nothing.

## The Atlas event feed and registration contract

`GET /api/events/geojson` and `POST /api/user-submissions` back the Sahaj Atlas widget. A finished event stays published but drops off the feeds (#603/#604). `ExpireEvents` marks it `finished` without unpublishing, so `GET /api/events/:id` still renders an "Ended" panel. The public feeds exclude it via `excludeFinishedEvents`, keyed on `schedule.lastDate`. Registration is gated server-side (#599) on the unified intake: a `POST /api/user-submissions` with `type: registration` refuses external-mode, ended, started-course or full events with a `409` and a stable `code` at `errors[].data.code`. A denormalized `registrationsFull` boolean lets the widget show "Full" without a live count, from the `user-submissions` registration rows.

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
`addressFields`). `queueAddressLocalization` queues `localizeEventAddress` when a
published offline class is first published, or its place, its typed street or
town, or its languages change; the job asks Mapbox for the stored `mapboxId` and
writes every locale at once with `locale: 'all'`. A class offered in a language
shows the street in it; every other locale shows the English street, and the
town in its own language wherever Mapbox has one (`localizedNames`). A manual
address, or a street typed over a Mapbox answer, is copied into every locale.

⚠ **Every locale is written, English copied where it stands in.** The admin
reads a localized field without fallback, so a locale left empty is an empty
Street field for whoever edits in it — and a required one, on a published class.

⚠ **A draft is never localized.** The job writes the main row, so naming a
draft's new address would publish it. Publishing queues the job again.

`scripts/localize-event-addresses.ts` runs the same work over every published
class, for rows written before the job existed.
