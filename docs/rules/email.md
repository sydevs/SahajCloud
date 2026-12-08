---
paths:
  - src/plugins/email/**/*.ts
  - src/emails/**/*.tsx
  - src/plugins/login/**/*.ts
---

# Email Configuration

The app switches email providers by environment:

| Environment                       | Provider                   | Notes                                                                                                                                                                                                                                                                                                                  |
| --------------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Development & PR previews         | Mailpit, via `SMTP_URL`    | Captures outbound mail. Nothing is delivered. Messages keep a stable `/view/<id>` link for **7 days**, so a PR reviewer can open them. From `dev@wemeditate.com`. Previews inherit `SMTP_URL` from production (see below). Locally it lives in `.env.claude.local`, beside the preview scripts' `MAILPIT_*` variables. |
| Anywhere else, with no `SMTP_URL` | Disabled, with a warning   | No silent fallback transport — see below.                                                                                                                                                                                                                                                                              |
| Production                        | Resend (transactional API) | Payload's `@payloadcms/email-resend`, wrapped in `src/plugins/email/resendAdapter.ts`. `From` splits by audience — see below. Free tier: 3,000 emails/month.                                                                                                                                                           |
| Test                              | Disabled                   | Avoids Payload model conflicts under parallel test runs. Test email logic separately, without a full Payload boot.                                                                                                                                                                                                     |

## The envelope sender splits by audience, and is not the contact address

Three addresses, three jobs. Confusing them is what #790 was:

| Constant                                 | Default                    | Used as                                                                                                                                                                                                     |
| ---------------------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `USER_EMAIL_FROM` (`@/plugins/email`)    | `admin@wemeditate.com`     | `From` on registrant mail — confirmation, session reminder, post-event follow-up                                                                                                                            |
| `MANAGER_EMAIL_FROM` (`@/plugins/email`) | `contact@sydevelopers.com` | `From` on manager, reviewer and admin-inbox mail, and the adapter's default (so Payload's own auth mail)                                                                                                    |
| `CONTACT_EMAIL` (`@/lib/contact`)        | `contact@sydevelopers.com` | The `mailto:` shown to a human, and the default `To` for inbound forms and messages. **Never a `From`.** Also names the support account that may impersonate a manager (`src/plugins/login/impersonation`). |

**The `to:` of a send decides which sender it takes** — there is no audience flag to thread. `sendUserMessage` is the one that reads wrong: despite the name it delivers a _viewer's_ message to the admin inbox, so it is manager-facing.

⚠ **An envelope sender's domain must be verified in Resend.** Resend refuses a send from an unverified domain, and the adapter turns that refusal into a Sentry event and a throw (below) — which a delivery records as failed, but which the sign-in routes swallow by design, so a sign-in link that never left shows its requester nothing. Production sent nothing for weeks on a one-label mismatch: `cloud.sydevelopers.com` was verified while the sender resolved to the root domain. Adding a third sender means verifying its domain **first**.

## Resend adapter

- Payload's own `@payloadcms/email-resend`, wrapped for what it leaves out: Reply-To display names and Sentry (below). It sends `from`, `to`, `cc`, `bcc`, `replyTo`, `subject`, `html`, `text`, `headers` and `attachments`, and nothing else — no Resend tags, so the bounce webhook works from the recipient address alone.
- **No key, no mail**: a missing `RESEND_API_KEY` warns at boot, and every send then fails as below.
- `src/payload.config.ts` picks the adapter by environment.

### A failed send throws — and reports itself to Sentry first

Each failure path — no key, a Resend API error, a thrown exception — captures to Sentry, then throws, so a caller can tell "not sent" from sent: a delivery is retried and marked failed, and a sending job neither stamps nor advances past what did not go out. The capture stays in the adapter because most callers catch the throw — the sign-in routes must answer uniformly — and the Sentry plugin's two sites both need one that escapes (`afterError` runs only from `routeError`, the Local API wrapper only on a write that threw, #1039). Without it a production delivery failure existed **only as a pino line** (#320).

A throw cannot roll back a manager create: a create sends no mail (`suppressCreateMail`, `src/plugins/login/loginPlugin.ts`).

⚠ **The capture carries nothing from the message** — no recipient, no subject. A contact send carries a viewer-authored subject, and `user-submissions` sits in no project — so no role reads it implicitly — because it holds personal data. Copying it into a third-party error tracker would widen where that data lives. The pino line beside each capture already has the detail — don't add more.

### What the wrapper adds to the mapping

- `replyTo` is flattened to strings first, through `headerDisplayName`, because Payload's adapter keeps only an `Address`'s `address`. The name is quoted when it holds an RFC 5322 specials character — a region manager named `Patil, Rohan` would otherwise be two addresses. An entry with no `address` is dropped with a warning: nodemailer 10 made that field optional.
- `attachments` need a `filename` and a string or Buffer `content` (or a hosted `path`); a stream throws. `contentType` is not sent: Resend derives it from the filename, so the registrant ICS keeps its `.ics` name.

The nodemailer/Mailpit adapter needs no such mapping — it spreads `...message` straight into `transport.sendMail()`, so every field passes through.

### Why there is no fallback transport

This file once said development used Ethereal, which was never actually configured — it was simply `nodemailerAdapter`'s default when given no `transportOptions`. That invisible default caused two problems, which is why the current three-way branch in `src/payload.config.ts` is explicit:

1. **Ethereal deletes messages after a few hours.** A preview link pasted into a PR was dead before anyone reviewed it.
2. **Railway PR previews run with `NODE_ENV=production`**, so they never reached the fallback — they took the Resend branch and sent **real mail to real addresses**. Storage already had preview isolation (`previewIsolation.ts`). Email did not.

So: canonical production uses Resend, `SMTP_URL` set uses Mailpit, and otherwise mail is disabled loudly.

**Production is detected with `isProductionDeployment()`, not `NODE_ENV`** — the same helper storage relies on, reading Railway's environment name. This matters more than variable hygiene: a preview environment inherits `RESEND_API_KEY` from production and is recreated for every PR, so "remember to unset the key on preview" would fail on the next PR. Gating in code means a preview _cannot_ reach Resend, whatever it inherits.

**`SMTP_URL` is set on production's SahajCloud service for the same reason.** Railway copies production's variables into a PR environment when it creates one, so a per-preview setting would not survive the next PR. On production it is inert, since the Resend branch is taken first. It must be Mailpit's public TCP-proxy address, not `mailpit.railway.internal`: private networking does not cross environments. A preview created before the variable existed has no `SMTP_URL`, and drops its mail with a warning until it is set there by hand.

⚠ **The preview scripts never read `SMTP_URL`.** They post to Mailpit's HTTP send API (`scripts/mailpit-transport.ts`), because a Claude routine reaches the network only through an HTTPS proxy, and SMTP times out there (#807). They need `MAILPIT_URL` and `MAILPIT_UI_AUTH`, which the Claude cloud environment carries. The login can read every captured message too, and that is acceptable: a preview's database holds no production rows, and production mail goes to Resend, so Mailpit holds only fixtures and preview traffic.

### Sanitize manager/client-authored text before it becomes a header or ICS line

A free-text field (event title, client name) can reach a single-line sink where an embedded CR/LF lets the rest be reparsed as structure. Route such text through `src/lib/utilities/emailSafeText.ts` — `stripNewlines` for a `Subject` or an ICS property, `headerDisplayName` for a `From` or `Reply-To` display name (it strips `"<>` and quotes the rest when it must).

Two sinks are easy to miss:

- **ICS calendar `name`.** `ical-generator` escapes VEVENT TEXT fields (`SUMMARY`/`LOCATION`/`DESCRIPTION`) per RFC 5545, but **not** the calendar-level `NAME`/`X-WR-CALNAME` — a raw CR/LF there injects real calendar lines (a `BEGIN:VALARM`, a second `VEVENT`). `buildEventCalendar` strips the title before setting the name.
- **`Subject`.** The event title is interpolated into `confirmation_subject`. `stripNewlines` stops it starting a second header.

Managers author both, so this is defense in depth — but the sink is the right enforcement point, since it also covers rows that skipped field validation.

## Env vars

```env
RESEND_API_KEY=your-resend-api-key-here   # production only
```

## Templates (React Email)

Transactional emails are [React Email](https://react.email) components under `src/emails/`, rendered to inline HTML at send time. Components and `render()` both come from the single `react-email` package (v6 unified them — `@react-email/components` and `@react-email/render` are deprecated).

| File                                | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EmailLayout.tsx`                   | Shared shell (header, card body, and the `footer` prop's rule and small print). Exports `BrandButton`, `BrandButtonRow`, `DetailRow` (manager fact table), `EventItinerary` (the registrant itinerary card and its CTA), `AnswerList` (forwarded answers), `NextSteps` (the bulleted "What happens next"), `ActionList` (bold links, each led by a hosted Lucide PNG — below), `DetailCard` (a white card about one thing — a class, region or website — with its details as a `DetailRow` table and its actions inside), `classDetails` (a class card's When / Where / Seekers can reach lines), `SectionHeading`, `ProgressBar`, `regionManagerAction` and `viewOnMapAction` (the two actions more than one template offers), and shared `styles`. A component one template uses lives in that template — the digest's tiles, item table and registration cards are in `DigestEmail.tsx`.                                                                                                                                                                                                              |
| `ResponsibilityEmail.tsx`           | What a manager was just given (#839), in plain words for someone who may open the Atlas once in years: who did it, what it is, what they can do now and what we will ask next. A class's manager is its **contact person**, never a "manager". Every class, however many, gets the `DetailCard` the regular check shows, with View on the map, an email to the nearest region manager ("manager for <region>") and "Update the details yourself", in that order. Its "What happens next" quotes the reader's own `event_registration` and `event_verification` paces, and promises online sign-up only for a class whose `registrationMode` is not `external`. A region lists the three duties, then a card with its class count and site, then an email to `CONTACT_EMAIL` for help; a website a card with its map page, install status and "View map on your site"; a page Edit and View; a role one sentence. ⚠ `summarizeGrants` fills each item's details only when asked (`describe`), because the anonymous preview sign-in picker calls it too, once per listed account, and renders none of it. |
| `BounceNoticeEmail.tsx`             | Tells someone who can correct it that an email to a manager bounced, listing what they look after: the nearest region manager for Atlas work, support for pages and when there is nobody nearer. Sent by `recordEmailBounce`, below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `SignInLinkEmail.tsx`               | The emailed sign-in link (#837) — what anyone asking at `/admin/login` gets, whether or not an email has reached them before.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `EventVerificationEmail.tsx`        | Manager/region verification reminder, with a listing-quality progress section (#611) shown to the **event manager only**. A complete listing drops the progress bar and keeps only the ticks. An absent `listingProgress` renders no section at all. Asks "Is your Sahaja Yoga class still running?" over the same class `DetailCard` the welcome shows, its `ActionList` inside: "Yes, it's still running", for the contact person a pre-filled email to the nearest region manager above the event (who is also its `Reply-To`, #1193), "Update the details yourself", then the class on the map. A region manager's copy carries neither the answer nor that email, since they are that contact.                                                                                                                                                                                                                                                                                                                                                                                                      |
| `RegistrationConfirmationEmail.tsx` | Registrant confirmation — client-branded, localized, ICS attached.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `SessionReminderEmail.tsx`          | Registrant reminder ~24h before a session (#589) — client-branded, no ICS, footer unsubscribe link. Sent by `SendSessionReminders`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `EventRegistrationEmail.tsx`        | Manager notice that somebody signed up — "New signup for …", Sahaj Atlas brand, `DetailRow`s, and an `ActionList` of Reply and "See all signups" (a 30-day page link, so a contact person who has never used SahajCloud is not met by a sign-in form). Informational, no alert callout. `isUpdate` words it as an update instead, for a repeat signup `mergeRepeatRegistration` folded into a registration the sender already held; the facts and both links are the same either way. Its envelope replies to the registrant, so the mail client's own Reply reaches whoever the Reply button does (#1193) — which is why its "What happens next" says to answer a question by replying to the email itself.                                                                                                                                                                                                                                                                                                                                                                                             |
| `UserMessageEmail.tsx`              | Admin-facing message sent on a viewer's behalf: a contact submission once it passes screening (#632), and a manager's "Need help?" message, sent inline by `POST /api/managers/help-request`. Caller-agnostic: the named form's own answers from `buildFormAnswers` (#832), plus a `DetailRow` context block from `buildUserMessageDetails`, each row omitted when its value is absent. There is no `Message` section — every answer is a sibling row, whatever the field was named.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `DigestEmail.tsx`                   | One manager's digest for one role (#1070): statistics, the open-items list, and the new registrations on their own programs — each section present only when its own pace is due. The subject is the role's label then the summary line, so each role reads as its own job. Sent by `SendDigests`. Admin-facing and English only; `resolveEmailStrings` serves the registrant templates.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `PostEventFollowUpEmail.tsx`        | Registrant follow-up after an attended session (#626), built from composable `sections` so later kinds can be added. Today's only section is a feedback ask, sent only for a published, `unverified` event. Sent by `SendPostEventFollowUps`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

### ⚠ `public/emails/atlas-migration-banner.jpg` has no caller, and must stay

Nothing in the repo references it. The Atlas migration email delivered to 418 managers on
2026-11-14 loads it from `cloud.sydevelopers.com`, so deleting it breaks the image in every one of
those inboxes, not just in a future send. `shortcut: kept for already-delivered mail, may go once
those emails are a year old (2027-11-14)` (#1157).

### Registrant mail: the six things, every time

The follow-up email once shipped missing four of these, which is why they're written down. Every registrant template and sender does all six:

| #   | What                                                                          | Why it isn't optional                                                                                                                                                                            |
| --- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `brand = client ? getClientEmailBrand(client) : getEmailBrand('sahaj-atlas')` | Registrant mail is branded per **client service**, not per project. The project brand is a fallback.                                                                                             |
| 2   | `strings = await resolveEmailStrings({ payload, locale, req })`               | The registration stores a `locale` for this. Hardcoded English JSX ships English to every locale.                                                                                                |
| 3   | `from: headerDisplayName(brand.productName) <USER_EMAIL_FROM>`                | Resend verifies senders per domain, so mail can't send _as_ the client — the display name carries the brand.                                                                                     |
| 4   | `replyTo: client.supportEmail` when set                                       | Otherwise a reply reaches nobody who can answer.                                                                                                                                                 |
| 5   | `subject: stripNewlines(...)`                                                 | An event title is manager-authored free text. A CR/LF starts a second header.                                                                                                                    |
| 6   | `...(await renderEmail(element))` — `html` and `text` together                | A message with no plain-text part scores worse with spam filters and renders as nothing in a text-only client. The text is generated from the HTML, never hand-written, so the two cannot drift. |

`sendSessionReminder` is the reference implementation — copy its shape, not a template's.

### Manager mail vs registrant mail

Pick one shape per new template, not a blend:

- **Manager, action needed** (`EventVerificationEmail`) — an alert: a colored callout, a deadline, urgency-keyed color.
- **Manager, informational** (`EventRegistrationEmail`) — a notice: no callout, a `DetailRow` fact table, forwarded answers, a Reply/View-event row, the **project** brand.
- **Registrant / guest** (`RegistrationConfirmationEmail`, `SessionReminderEmail`) — an itinerary: no callout, the shared `EventItinerary`, and the only accent is the **client service's** own brand.

Email glue lives in the plugin (`@/plugins/email`). Only JSX templates live in `src/emails/`.

- **Render**: `renderEmail(element)` returns `{ html, text }` — `react-email`'s `render()`, then its `toPlainText` over that HTML (what `render(element, { plainText: true })` runs). Spread both into the send. Its selectors add a space between table columns and drop `mailto:` hrefs; react-email's own already skip images and the preheader and print each link's URL. `.ts` files use `createElement` (`.tsx` for JSX):

  ```typescript
  import { createElement } from 'react'
  import { SignInLinkEmail } from '@/emails/SignInLinkEmail'
  import { renderEmail } from '@/plugins/email'

  await payload.sendEmail({
    to,
    from,
    subject,
    ...(await renderEmail(createElement(SignInLinkEmail, { name, signInUrl, validFor }))),
  })
  ```

  Small print goes in `EmailLayout`'s `footer` prop, which draws the rule above it.

- **Branding is per-project** by default: `getEmailBrand(project)` composes `{ productName, colors, iconUrl }`, defaulting to `wemeditate-web`. A template takes branding as a prop, never a hardcoded color: either `project?: ProjectSlug` (resolved inside the template) when it is the only consumer, or `brand: EmailBrand` (resolved once by the sender and passed down) when the sender also needs it — e.g. for the `From` name — so header and body can't resolve to different brands.
- **Registrant mail is branded per client service**: `getClientEmailBrand(client)` builds the same `EmailBrand` shape from a `Clients` doc, falling back field-by-field to the `sahaj-atlas` project brand — bar the logo, which falls back to the We Meditate icon, the default the Install tab previews. Read the client at `depth >= 1` — the logo needs an explicit `format=png` variant, since the default `auto` negotiates WebP/AVIF from headers an email client never sends, and Outlook renders neither.
- **Sending as a client service is not possible.** Resend verifies senders per domain, so `From` stays a sender constant (above) with the client's public name as display name — `clientPublicTitle` (`src/lib/clients/site.ts`): its `title`, else its `site.domain`. Never its `label`, which is the internal name; manager-facing mail (a contact subject, a usage alert) names a service by `label`. The client's `supportEmail` rides on `Reply-To`.
- **Preview**: render a template in a unit test (`tests/unit/email-templates.spec.ts`), or run `pnpm exec email dev` for the `react-email` CLI's local preview. To see a real message in a real client — subject, `From`, `Reply-To`, the plain-text part, attachments — use the Mailpit preview scripts, which drive the real send path so they can't drift from production:

  ```bash
  pnpm tsx scripts/preview-registration-emails.ts               # registrant confirmation, all states
  pnpm tsx scripts/preview-registration-notification-emails.ts  # manager registration notice, all states
  pnpm tsx scripts/preview-event-emails.ts                      # manager verification reminders
  pnpm tsx scripts/preview-manager-emails.ts                    # manager invitation + sign-in link
  pnpm tsx scripts/preview-reminder-digest-emails.ts            # registrant session reminder + the three role digests
  ```

  None leaves anything in the database. `preview-manager-emails.ts` drives
  `composeResponsibilityEmails` — what the queue runs — over the preview fixture's rows inside a
  transaction it rolls back, so the subject, the brand, the links and every line are the ones a
  real send produces. ⚠ Its stub answers for every
  collection a `managers` join names, derived from the joins: a hand-written list of four was
  one short the day `managedClients` was added, and the script threw on every run until #1121.

- **A progress bar is two table cells, not a styled `<div>`.** Outlook's Word rendering engine drops CSS backgrounds on a `<div>`, and no client reliably supports `<progress>`. `ProgressBar` uses a real `<table>` with `backgroundColor` per cell, each holding an NBSP (`' '`, not a plain space, which collapses as insignificant whitespace). A zero-width cell is omitted, since some clients round `width: 0%` up to a visible sliver.
- **Icons: emails are the exception to the no-emoji rule.** Gmail strips inline `<svg>` and Outlook can't render it, so templates keep **emoji** or a **hosted PNG** via `<Img>` — never `lucide-react` or `@payloadcms/ui` icons. `ActionList`'s and the reminder callouts' icons are Lucide drawn to PNG on request, by `GET /emails/icons/<icon>-<colour>.png` (`src/plugins/email/iconPng.ts`) — a colour is a project (its link colour) or a callout tone in `EMAIL_ICON_TONES` — so nothing is committed; add a name to `EMAIL_ICONS` (`src/plugins/email/icons.ts`) and its shapes to `SHAPES`, importing lucide's canonical module, since an alias module (`triangle-alert`) carries no `__iconData`. ⚠ A delivered email loads its icons for as long as it is kept, so never rename one or retire the route.
- **Text reads at WCAG AA on what it sits on, in every brand** (owner request, 2026-12-04): 4.5:1, or 3:1 for large text. `tests/unit/email-contrast.spec.ts` renders each manager email in each project brand and checks every line against the surface an ancestor paints, and that every link declares its colour. A link, a secondary button's label and an action icon take the brand's `linkColor` (`brandLinkColor` in `src/plugins/email/brand.ts`): its `dark`, darkened only as far as 4.5:1 on the card needs. A client service has no `dark`, so its `color1` stands in, and its links keep the service's own colour. Header text is black or white by `brandTextColor`. ⚠ The Atlas blue is `#2b6db5` so that white passes both WCAG and APCA on its header; it is also the admin theme's Atlas accent.
- **More than one action is an `ActionList`, not a button row** (owner decision, 2026-12-04): a row of buttons reads as a form, and a reader who has not opened the Atlas in years needs each choice in words. An email with one action keeps its `BrandButton`.

## Localized copy & plural forms

Registrant-facing chrome is resolved **server-side** by `resolveEmailStrings()` (`src/lib/translations/emailStrings.ts`) from the Atlas `emails` translation group, merged over the English `EMAIL_STRING_DEFAULTS`. Templates receive resolved strings as props and never query.

**Keep that merge, even though the CMS now merges English too.** `clientEnglishFallback` (#705) fills a blank key from the CMS's own English — but only for a read whose `req.user.collection` is `clients`. `resolveEmailStrings` reads as a manager or with no user at all, so it never sees that hook. The two are complementary rather than duplicated: the hook covers a key an operator translated into English but not French, and `EMAIL_STRING_DEFAULTS` covers a key nobody has entered anywhere.

`PLURAL_CATEGORIES` now lives in `src/lib/translations/pluralCategories.ts`, re-exported from `@/fields/translationsField` for existing importers.

**A template reads its strings through `createTranslator(strings, locale)`** (`src/lib/translations/translator.ts`): i18next, with the `%{name}` delimiters SahajAtlasWeb and WeMeditateWeb configure too, so a string renders alike in an email and on either site. **Bind it to a `t` first** — never `createTranslator(strings)(key, values)` at the use site.

**A plural is read by its base key with a `count`.** A quantity-dependent string is a family of keys suffixed with CLDR categories (`sessions_count_one` / `_few` / `_many` / `_other`), selected at render time:

```tsx
// ❌ one form picked by hand — reads "8 session", and can't spell Russian/Czech plurals
t('sessions_count_one', { count })
// ✅ locale-aware — i18next picks the form by Intl.PluralRules (ru 2 → few, 5 → many; cs 5 → other)
t('sessions_count', { count })
```

- i18next selects the form via `Intl.PluralRules(locale)` — the platform's own CLDR data, so no per-language logic is hardcoded. A form a locale leaves out falls back to its `_other`.
- English defaults define all four forms, so a locale missing a `few`/`many` translation still falls back to sensible English.
- **The type enforces both halves**: a plural base key does not compile without a `count`, and one form of a family does not compile at all.
- **Thread the registrant `locale` into the template.** Without it, `createTranslator` applies English plural rules for every locale.
- To add a pluralized key: mark it `plural: true` in `translationsSchema.json`, add the four-form family to `EMAIL_STRING_DEFAULTS`, then call `t('<key>', { count })` at the use site.

## Authentication features

**There is no password mail, because there is no password.** `loginPlugin` sets `auth.disableLocalStrategy` on `managers` (#840), so Payload's `forgotPassword` and `resetPassword` operations answer `Forbidden` and `ResetPasswordEmail` is gone. Every link in a manager email that gets someone in — **the responsibility email** (`ResponsibilityEmail`), **the sign-in link** (`SignInLinkEmail`) and **a reminder's or a signup notice's page link** — is minted by the login plugin, not by Payload. See below.

### A manager is invited when assigned something, never on create (#839)

`auth.verify` stays configured for the **column** alone: the JWT strategy yields no user while `_verified` is false, so that column is the accepted/not-accepted flag. Payload's own create would send its verify mail whenever `auth.verify` is set, so `loginPlugin` forces `disableVerificationEmail` in a `beforeOperation` hook — Payload reads it after those hooks run. A create sends nothing, whoever calls it.

The invitation is sent by a queue (`src/plugins/login/invitations.ts`):

- **An assignment queues it.** A role added to a manager, or a region, event or page newly naming one (each collection a `managers` join points at), is recorded on the manager as `pendingInvitation`, and `invitationDueAt` moves to ten minutes on. `sendInvitations` runs every five minutes on the `invitations` queue and sends what is due — so a region and twelve events assigned together are one email.
- **A removal is remembered for the window, not ignored.** Taking a manager off a document records it in `pendingInvitation.released` and pushes `invitationDueAt` out as an assignment does, so putting them back before that window is sent announces nothing — and a removal following a fresh assignment cancels it. The send clears what was remembered, so coming back after it is news again. A removal never overwrites who is credited with the assignment.
- **A document an ancestor already gave them is not announced.** A manager newly named on a sub-region under a region they look after, or on a class inside it, is told nothing: the listing grants them nothing they did not hold. `managesThroughAncestor` (`src/plugins/access/regionSubtreeAccess.ts`) is that test, and it is the inheritance access control itself runs.
- ⚠ **Queue writes go through `payload.db.updateOne`**, never `update`. They are bookkeeping on someone else's save: `update` would run the manager's hooks and validate the whole stored document, so an imported manager with legacy data failing a newer validator would roll back the region save that named them.
- **A manager's own change queues nothing** — creating an event they manage is not news to them. Nor does a seed import, or it would leave production hundreds of invitations to send: `payload.config.ts` passes `invitations: !isSeedScript` for an in-process seed script, and an `/api/seed` import, which runs inside the server, marks every write `context.seed`.
- **The send names only what was queued, and only what is still held.** Each queued id is re-read, so an assignment undone before the send is not announced, and a finished event is left out. A queue that names nothing sends nothing. The `invitation` notification preference set to Never turns it off.
- **Every link is the same, whether the account has clicked before or not**, because any click confirms the address (below). A class carries "Update the details" — a page link to its admin page — and its page on the map, through the follow route; a region, a website and a page link to their own admin pages, and a page also to its live page through `WEMEDITATE_PREVIEW_URL` until the cutover. The footer's settings link is a page link to `/admin/account`, opened on the collection's `notificationsTab` (Managers: Contact). Payload has no URL for a tab, so following the link writes the tab Payload remembers for that record (`seedTabPreference`, the same adapter upsert Payload's own preference update uses); `manager-invite.int.spec.ts` pins the shape. The queue is claimed (cleared) before each send, so an assignment saved mid-send starts a fresh queue rather than being wiped.
- **A class created with its contact person reads "has added a class"**, one named on an existing class "has listed you". The queue records which in `pendingInvitation.created`, and a removal clears it.
- **From the assigner, replies to the assigner.** `From` is "<Assigner> via Sahaj Atlas" on the shared sender, and `Reply-To` is the assigner's address — never the reader's own. A queue with no assigner (an import) sends from the brand alone.
- **It names only what was queued.** `composeResponsibilityEmails` lists everything held only when called without `only`, which the preview script does; asking for a sign-in link gets a sign-in link, never this email. Promotion to admin sends nothing, and an admin's email names only what was assigned, never "full access" (owner decision, 2026-12-04).
- ⚠ **One email per project.** `summarizeGrants` splits what it names by project, and each part is its own email, branded for that project: a brand and a heading can speak for only one product. A role goes with its own project, a region, website or event with Sahaj Atlas, and a page — in both We Meditate projects — with one the manager holds a role in, else We Meditate Web. `currentProject` cannot decide it: only `set-project` writes it, and an account that has never clicked has never signed in to call it. Subject, `From` and body all come from one `composeResponsibilityEmails` call.
- ⚠ **`_verified` is not a column every auth collection has.** `getAuthFields.js` adds the verification fields only where `auth.verify` is configured. Anything branching on the flag for a _served_ collection — `issueMagicLink` picking between the two mails — asks the sanitized config first, or it reads `undefined` and invites every account forever.

### Any click confirms the address; nothing asks for it

There is no "Confirm your email" step (owner decision, 2026-12-04). `_verified` is set by `recordReached` (`src/plugins/login/reached.ts`) the first time any emailed link reaches its reader: the sign-in page or the logged-out verify page opening a sign-in or page link, live or expired; the redeem route; the follow route; and a preview's one-click sign-in.

- ⚠ **Opening a page confirms on a `GET`, so a mail scanner confirms the address too.** Accepted: the flag says only that the address takes mail, and grants nothing — a session still needs the page's `POST`. `lastLoginAt` is what says a person used SahajCloud, and only `createSession` stamps it.
- **A public page is reached through `GET /api/managers/follow?link=…`**, which records the click and 302s to the token's own signed `url` — never the request's, so it cannot be pointed elsewhere. It signs nobody in and spends nothing, so a follow link never expires.
- **A page link is reusable for 30 days** (`LINK_TOKEN_TTL_MS`). An expired one still confirms the address, and the sign-in page offers "Send me a fresh link" (`renewExpiredLink`), which mails a sign-in link to the account's stored address returning to the same page — through `issueMagicLink`, so its throttle and its silence hold.
- `shortcut: a legacy manager-invite token (7 days) still redeems, reusable, onto the dashboard; delete INVITE_TOKEN_KIND once the last one mailed before this release has expired.`

### A permanent bounce flags the address and tells someone who can fix it

Resend posts each delivery event to `POST /api/webhooks/resend` (`src/app/(payload)/api/webhooks/resend/`), checked with the SDK's `resend.webhooks.verify` (`RESEND_WEBHOOK_SECRET` and `RESEND_API_KEY`, `src/plugins/email/resendWebhook.ts`). A permanent `email.bounced` reaches `recordEmailBounce` (`src/plugins/email/emailBounce.ts`), which finds the manager by the recipient address, stamps their `emailBouncedAt` — shown on the Contact tab and in the managers' contact table — and sends `BounceNoticeEmail` about everything they look after now: to the nearest region manager for Atlas work — unless that manager's own address still bounces — else support, pages included (owner decisions, 2026-12-04 and 2026-12-07). Whichever email bounced, the address is bad for all of it. Every other event is answered 200 and ignored.

- ⚠ **Announced once per flagging, and Resend retries a 500**, so the stamp is claimed first by a conditional UPDATE on the stamp the run read, and given back to that same value only when no notice was sent at all — a retry must not announce again to whoever the first attempt reached. A delivery whose own `created_at` is already the stamp is a redelivery, and announces nothing.
- ⚠ **"Does this address still bounce?" has one answer**, `hasBouncedEmail` (`src/lib/notifications/emailBounced.ts`): the stamp is set, and no `lastLoginAt` sits at or after it. The contacts table, the region-manager skip above and the claim all read it. A second reader answering from the raw stamp sent a region's notices to support for good, and swallowed the next bounce.
- **A sign-in since the stamp retires it**, because only a link delivered to the address signs anyone in — so the next bounce is news.
- **Changing the address clears the flag** (`clearEmailBounce`), so a new address bouncing is announced again.

### A verification reminder verifies in one click, and never on a `GET`

The reminder asks "Is your Sahaja Yoga class still running?". Its answer is a login-plugin **page link** (`manager-link`), built per recipient by `reminderLinks`, which also gives "Update the details" (a page link to the class's admin page) and the class on the map (a follow link):

- **The event's manager** gets `/events/verify?link=…`, carrying a `verifies` claim. The page shows the class and two buttons: "Yes, it's still running" (a Server Action) verifies it without signing in, and "Update the details" spends the same link at `redeem-link`, signing them in on the way to the event's admin page. An invalid stored field sends them there too, with the fields named.
- **A region manager** does not verify (they may lack the details), so theirs goes through the sign-in page (`/admin/login?token=…`) straight to the event.
- ⚠ **Nothing but the confirmation happens on a `GET`.** Mail scanners fetch every link in every email, and some render the page; none submits a form. So both pages only read the link and record the address as reached, and every change — verifying, signing in — sits behind a button's `POST`. A `PageAction` that signs someone in is `method: 'post'` for the same reason. Never make either link act on open, however convenient.
- **Opening the link confirms an unconfirmed account**, as any link does, so an imported Atlas manager whose first email is a reminder gets in by it.
- ⚠ **It is reusable for 30 days**, past the longest reminder spacing — a reminder is re-read and clicked twice. It is refused once the account stops qualifying, and it can only land under `/admin/`: the path is signed, and `isAdminPath` re-checks it on read, so a signing bug cannot become an open redirect.

### ⚠ The two token URLs have different shapes, and only one carries the slug

⚠ **History now, for both rows.** `auth.verify` no longer builds an admin URL at all — the invitation addresses the sign-in page (`/admin/login?token=…`) instead — and the reset route is `Forbidden` since #840, so nothing addresses it either. The table stays because the trap is the routing rule, and the next auth link written against `formatAdminURL` meets it again.

| Link   | Correct URL                     | Why                                                                                                                                     |
| ------ | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Verify | `/admin/managers/verify/:token` | Payload matches `/:collectionSlug/verify/:token` in `getRouteData.js`. The slug is **required**, and there is no `collections/` prefix. |
| Reset  | `/admin/reset/:token`           | Matched by name against `config.admin.routes.reset`, so it carries **no** slug.                                                         |

A verify URL written in the reset shape (`/admin/verify/:token`) matches nothing, and **fails silently instead of 404ing**: `isPublicAdminRoute` returns true for any route containing `/verify/`, so the auth gate never fires and a logged-out recipient lands on the login form. It looks exactly like the email never arrived, and it shipped that way from #483 to #320.

You will not reproduce this locally — `admin.autoLogin` makes `req.user` truthy on every dev request, taking the `notFound()` branch and showing a 404 instead. Open the link in a **private window**. `manager-invite.spec.ts` is what pins the shape now, by asserting the old `/admin/managers/verify/:token` no longer appears; `manager-auth-urls.spec.ts` went with the reset route it existed for. A template render spec cannot catch this either way: it asserts a URL round-trips, and a wrong URL round-trips just as happily.
