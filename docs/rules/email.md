---
paths:
  - src/plugins/email/**/*.ts
  - src/emails/**/*.tsx
  - src/plugins/login/**/*.ts
---

# Email Configuration

The app switches email providers by environment:

| Environment                       | Provider                   | Notes                                                                                                                                                                                                                                                                                       |
| --------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Development & PR previews         | Mailpit, via `SMTP_URL`    | Captures outbound mail; nothing is delivered. A message keeps a stable `/view/<id>` link for **7 days**, so a PR reviewer can open it. Previews inherit `SMTP_URL` from production (see below); locally it lives in `.env.claude.local`, beside the preview scripts' `MAILPIT_*` variables. |
| Anywhere else, with no `SMTP_URL` | Disabled, with a warning   | No silent fallback transport — see below.                                                                                                                                                                                                                                                   |
| Production                        | Resend (transactional API) | Payload's `@payloadcms/email-resend`, wrapped in `src/plugins/email/resendAdapter.ts`. `From` splits by audience — see below.                                                                                                                                                               |
| Test                              | Disabled                   | Avoids Payload model conflicts under parallel test runs. Test email logic separately, without a full Payload boot.                                                                                                                                                                          |

## The envelope sender splits by audience, and is not the contact address

Three addresses, three jobs. Confusing them is what #790 was.

| Constant                                 | Default                    | Used as                                                                                                                                                                                                     |
| ---------------------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `USER_EMAIL_FROM` (`@/plugins/email`)    | `admin@wemeditate.com`     | `From` on registrant mail — confirmation, session reminder, post-event follow-up                                                                                                                            |
| `MANAGER_EMAIL_FROM` (`@/plugins/email`) | `contact@sydevelopers.com` | `From` on manager, reviewer and admin-inbox mail, and the adapter's default (so Payload's own auth mail)                                                                                                    |
| `CONTACT_EMAIL` (`@/lib/contact`)        | `contact@sydevelopers.com` | The `mailto:` shown to a human, and the default `To` for inbound forms and messages. **Never a `From`.** Also names the support account that may impersonate a manager (`src/plugins/login/impersonation`). |

**The `to:` of a send decides which sender it takes** — there is no audience flag to thread. `sendUserMessage` reads wrong: despite the name it delivers a _viewer's_ message to the admin inbox, so it is manager-facing.

⚠ **An envelope sender's domain must be verified in Resend**, and adding a third sender means verifying its domain **first**. A refusal becomes a Sentry event and a throw (below), which a delivery records as failed but which the sign-in routes swallow by design — so a sign-in link that never left shows its requester nothing. Production sent nothing for weeks on a one-label mismatch: `cloud.sydevelopers.com` was verified while the sender resolved to the root domain.

## Resend adapter

- Payload's own `@payloadcms/email-resend`, wrapped for what it leaves out: Reply-To display names and Sentry (below). It sends no Resend tags, so the bounce webhook works from the recipient address alone.
- **No key, no mail**: a missing `RESEND_API_KEY` warns at boot, and every send then fails as below.
- `src/payload.config.ts` picks the adapter by environment.

### A failed send throws — and reports itself to Sentry first

Every failure path captures to Sentry, then throws, so a caller can tell "not sent" from sent: a delivery is retried and marked failed, and a sending job neither stamps nor advances past what did not go out. The capture stays in the adapter because most callers catch the throw, and the Sentry plugin's two sites both need one that escapes (#1039). Without it a production delivery failure existed **only as a pino line** (#320). A throw cannot roll back a manager create, because a create sends no mail at all.

⚠ **The capture carries nothing from the message** — no recipient, no subject. A contact send carries a viewer-authored subject, and `user-submissions` is kept out of every project because it holds personal data; copying it into a third-party error tracker would widen where that data lives. The pino line beside each capture already has the detail.

### The plan's daily limit covers sign-in links too, so the bulk jobs ration themselves

Resend's free plan sends 100 emails a day, reset at midnight UTC. On 2027-01-01 the month's 674 digests went out at once, and nobody could sign in until the next day. So the two jobs that send in bulk each have a share (owner decisions, 2027-01-01), and the rest is for mail somebody is waiting for:

- `MAIL_DAILY_SHARES.reminders` — the classes due a verification reminder. Every later deadline counts from the real send, so one held back loses no time.
- `MAIL_DAILY_SHARES.digests` — every digest one run sends, so a month's take about ten days. The queue puts everybody's news first, so what waits is the month's.

⚠ **A spent allowance ends a bulk run**, in both jobs: `isQuotaError` says so from the message Payload's adapter builds, and `sendNotification` rethrows that one refusal rather than logging it per recipient. What the run did not reach is tomorrow's, counted as `held`.

⚠ **One object owns the split** (`src/plugins/email/dailyShares.ts`), because the two jobs never read each other: a third bulk sender takes its share from there, and a raised plan raises every share together.

### What the wrapper adds to the mapping

- `replyTo` is flattened to strings first, through `headerDisplayName`, because Payload's adapter keeps only an `Address`'s `address`. The name is quoted when it holds an RFC 5322 specials character — a region manager named `Patil, Rohan` would otherwise be two addresses. An entry with no `address` is dropped with a warning: nodemailer 10 made that field optional.
- `attachments` take a `filename` and a string or Buffer `content`; a stream throws. `contentType` is not sent, because Resend derives it from the filename, so the registrant ICS keeps its `.ics` name.

The nodemailer/Mailpit adapter needs no such mapping — it spreads `...message` straight into `transport.sendMail()`.

### Why there is no fallback transport

The three-way branch in `src/payload.config.ts` is explicit because the invisible default it replaced — `nodemailerAdapter`'s Ethereal — caused two problems. Ethereal deletes messages after a few hours, so a preview link pasted into a PR was dead before review; and **Railway PR previews run with `NODE_ENV=production`**, so they never reached the fallback at all. They took the Resend branch and sent **real mail to real addresses**.

**Production is detected with `isProductionDeployment()`, not `NODE_ENV`** — the same helper storage relies on, reading Railway's environment name. This matters more than variable hygiene: a preview environment inherits `RESEND_API_KEY` from production and is recreated for every PR, so "remember to unset the key on preview" would fail on the next PR. Gating in code means a preview _cannot_ reach Resend, whatever it inherits.

**`SMTP_URL` is set on production's SahajCloud service for the same reason**, and is inert there because the Resend branch is taken first. It must be Mailpit's public TCP-proxy address, not `mailpit.railway.internal`: private networking does not cross environments. A preview created before the variable existed drops its mail with a warning until it is set there by hand.

⚠ **The preview scripts never read `SMTP_URL`.** They post to Mailpit's HTTP send API (`scripts/mailpit-transport.ts`), because a Claude routine reaches the network only through an HTTPS proxy and SMTP times out there (#807). They need `MAILPIT_URL` and `MAILPIT_UI_AUTH`, which the Claude cloud environment carries. That login reads every captured message too, which is acceptable: production mail goes to Resend, so Mailpit holds only fixtures and preview traffic.

### Sanitize manager/client-authored text before it becomes a header or ICS line

A free-text field (event title, client name) can reach a single-line sink where an embedded CR/LF lets the rest be reparsed as structure. Route such text through `src/lib/utilities/emailSafeText.ts` — `stripNewlines` for a `Subject` or an ICS property, `headerDisplayName` for a `From` or `Reply-To` display name.

The sink that is easy to miss is the **ICS calendar `name`**: `ical-generator` escapes VEVENT TEXT fields per RFC 5545, but **not** the calendar-level `NAME`/`X-WR-CALNAME`, where a raw CR/LF injects real calendar lines. `buildEventCalendar` strips the title before setting the name, as the registrant subject does before interpolating it.

Managers author both, so this is defense in depth — but the sink is the right enforcement point, since it also covers rows that skipped field validation.

## Env vars

```env
RESEND_API_KEY=your-resend-api-key-here   # production only
```

## Templates (React Email)

Transactional emails are [React Email](https://react.email) components under `src/emails/`, rendered to inline HTML at send time. Components and `render()` both come from the single `react-email` package (v6 unified them — `@react-email/components` and `@react-email/render` are deprecated).

`EmailLayout.tsx` is the shared shell and the home of every component more than one template uses.
A component one template uses lives in that template. What is worth knowing about the templates is
not their contents but the decisions they encode:

- **`ResponsibilityEmail`** (#839) tells a manager what they were just given, in plain words for
  someone who may open the Atlas once in years. A class's manager is its **contact person**, never
  a "manager". ⚠ `summarizeGrants` fills each item's details only when asked, because the
  anonymous preview sign-in picker calls it once per listed account and renders none of it.
- **`EventVerificationEmail`** (#611): the listing-quality progress section is the **event
  manager's only**. A complete listing drops the bar and keeps the ticks. An absent
  `listingProgress` renders no section at all — the "never checked" case, not a clean bill of
  health. A region manager's copy carries neither the answer button nor the email to the nearest
  region manager, since they are that contact (#1193).
- **`EventRegistrationEmail`** is a notice, not an alert. Its "See all signups" is a 30-day page
  link, so a contact person who has never used SahajCloud is not met by a sign-in form, and its
  envelope replies to the registrant so the mail client's own Reply reaches whoever the Reply
  button does (#1193).
- **`UserMessageEmail`** (#632) is caller-agnostic: the named form's own answers (#832) plus a
  context block, each row omitted when its value is absent. There is no
  `Message` section — every answer is a sibling row, whatever the field was named.
- **`DigestEmail`** (#1070) is one manager's digest for one role, each section present only when
  its own pace is due. Admin-facing and English only.
- **`SyCentersSyncEmail`** is the support inbox's report of one SYCenters sync: a row per outcome,
  coloured by its icon, with its reasons beside it and left out when it counts nothing (an added,
  updated or restored count links to those classes in the admin list), then a
  callout naming each centre someone has to chase on SYCenters. Its subject names only what
  happened, so the inbox line says whether to open it. A dry run's labels read "To add", "To
  remove" and so on, so it is never read as a run that wrote.
- The registrant templates — **`RegistrationConfirmationEmail`**, **`SessionReminderEmail`** (#589)
  and **`PostEventFollowUpEmail`** (#626) — are client-branded and localized. The follow-up is
  built from composable `sections` so later kinds can be added.
- **`SignInLinkEmail`** (#837) is what anyone asking at `/admin/login` gets, and
  **`BounceNoticeEmail`** tells someone who can correct it that a manager's address bounced.

### ⚠ `public/emails/atlas-migration-banner.jpg` has no caller, and must stay

Nothing in the repo references it. The Atlas migration email delivered to 418 managers on
2026-11-14 loads it from `cloud.sydevelopers.com`, so deleting it breaks the image in every one of
those inboxes, not just in a future send. `shortcut: kept for already-delivered mail, may go once
those emails are a year old (2027-11-14)` (#1157).

### Registrant mail: the seven things, every time

The follow-up email once shipped missing four of these, which is why they're written down. Every registrant email needs all seven. The sender does 1–6, and its caller does 7:

| #   | What                                                           | Why it isn't optional                                                                                                            |
| --- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `getSeekerEmailBrand(client)`, the client `null` where none    | Registrant mail is branded per **website or app**, and as We Meditate where it has nothing of its own.                           |
| 2   | `resolveEmailStrings({ payload, locale, req })`                | The registration stores a `locale` for this. Hardcoded English JSX ships English to every locale.                                |
| 3   | `from:` the brand's name on `USER_EMAIL_FROM`                  | Resend verifies senders per domain, so mail can't send _as_ the client — the display name carries the brand.                     |
| 4   | `replyTo: client.supportEmail` when set                        | Otherwise a reply reaches nobody who can answer.                                                                                 |
| 5   | `subject: stripNewlines(...)`                                  | An event title is manager-authored free text. A CR/LF starts a second header.                                                    |
| 6   | `...(await renderEmail(element))` — `html` and `text` together | A message with no plain-text part scores worse with spam filters and renders as nothing in a text client.                        |
| 7   | the class read at that `locale` (`loadRegistrantContext`)      | Its name, text, venue and address are stored per offered language too, so a read naming none names the class in the default one. |

`sendSessionReminder` is the reference implementation — copy its shape, not a template's. Row 7 is
the caller's because the senders take the class as a document: a preview script hands them one that
was never stored. `loadRegistrantContext` (`src/lib/notifications/registrantContext.ts`)
loads the class, the client with its logo, and the locale for all three registrant emails and the pages they link to.

### Manager mail vs registrant mail

Pick one shape per new template, not a blend:

- **Manager, action needed** — an alert: a colored callout, a deadline, urgency-keyed color.
- **Manager, informational** — a notice: no callout, a fact table, forwarded answers, the **project** brand.
- **Registrant / guest** — an itinerary: no callout, the shared `EventItinerary`, and the only accent is the **client service's** own brand.

Email glue lives in the plugin (`@/plugins/email`). Only JSX templates live in `src/emails/`.

- **Render**: `renderEmail(element)` returns `{ html, text }`, the second generated from the first so the two cannot drift. Spread both into the send. `.ts` files use `createElement` (`.tsx` for JSX):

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

- **Branding is per-project** by default, through `getEmailBrand(project)`. A template takes branding as a prop, never a hardcoded color: the project slug when the template is its only consumer, or a resolved `EmailBrand` when the sender needs it too — e.g. for the `From` name — so header and body can't resolve to different brands.
- **The function a sender calls is who it writes to.** A manager reads a project's name, through `getEmailBrand(project)`. A seeker reads the website's or app's, through `getSeekerEmailBrand(client)`, which falls back field by field: the name and the logo to We Meditate's, the colours to the atlas's. ⚠ Read the client at `depth >= 1` and take the logo's explicit `format=png` variant: the default `auto` negotiates WebP/AVIF from headers an email client never sends, and Outlook renders neither.
- **Mail to a manager names the class by `managerEventName` (`Events.label`), never `title`.** `title` is computed per reader, so it follows whatever language the class was read in. `label` is the name the admin lists the class under.
- **Sending as a client service is not possible.** Resend verifies senders per domain, so `From` stays a sender constant (above) with the client's public name as display name — `clientPublicTitle` (`src/lib/clients/site.ts`), never its `label`, which is the internal name manager-facing mail uses. The client's `supportEmail` rides on `Reply-To`.
- **Preview**: render a template in a unit test (`tests/unit/email-templates.spec.ts`), or run `pnpm exec email dev` for the `react-email` CLI's local preview. To see a real message in a real client, use the Mailpit preview scripts, which drive the real send path so they can't drift from production:

  ```bash
  pnpm tsx scripts/preview-registration-emails.ts               # registrant confirmation, all states
  pnpm tsx scripts/preview-registration-notification-emails.ts  # manager registration notice, all states
  pnpm tsx scripts/preview-event-emails.ts                      # manager verification reminders
  pnpm tsx scripts/preview-manager-emails.ts                    # manager invitation + sign-in link
  pnpm tsx scripts/preview-reminder-digest-emails.ts            # registrant session reminder + the three role digests
  ```

  None leaves anything in the database. `preview-manager-emails.ts` drives
  `composeResponsibilityEmails` — what the queue runs — inside a transaction it rolls back, so the
  subject, the brand, the links and every line are the ones a real send produces. ⚠ Its stub
  answers for every collection a `managers` join names, **derived from the joins**: a hand-written
  list was one short the day `managedClients` was added, and the script threw on every run (#1121).

- **A progress bar is two table cells, not a styled `<div>`.** Outlook's Word rendering engine drops CSS backgrounds on a `<div>`, and no client reliably supports `<progress>`. `ProgressBar` uses a real `<table>`, each cell holding an NBSP rather than a plain space, which collapses as insignificant whitespace. A zero-width cell is omitted, since some clients round `width: 0%` up to a visible sliver.
- **Icons: emails are the exception to the no-emoji rule.** Gmail strips inline `<svg>` and Outlook can't render it, so templates keep **emoji** or a **hosted PNG** — never `lucide-react` or `@payloadcms/ui` icons. The PNGs are Lucide drawn on request by `GET /emails/icons/<icon>-<colour>.png` (`src/plugins/email/iconPng.ts`), so nothing is committed; to add one, name it in `src/plugins/email/icons.ts` with the shapes from lucide's canonical module, since an alias module carries no `__iconData`. ⚠ A delivered email loads its icons for as long as it is kept, so never rename one or retire the route.
- **Text reads at WCAG AA on what it sits on, in every brand** (owner request, 2026-12-04), which `tests/unit/email-contrast.spec.ts` holds by rendering each manager email in each brand. A link, a secondary button's label and an action icon take `brandLinkColor` (`src/plugins/email/brand.ts`), darkened only as far as the card needs. ⚠ The Atlas blue is `#2b6db5` so that white passes both WCAG and APCA on its header; it is also the admin theme's Atlas accent.
- **More than one action is an `ActionList`, not a button row** (owner decision, 2026-12-04): a row of buttons reads as a form, and a reader who has not opened the Atlas in years needs each choice in words. One action keeps its button.

## Localized copy & plural forms

Registrant-facing chrome is resolved **server-side** by `resolveEmailStrings()` (`src/lib/translations/emailStrings.ts`) from the Atlas `emails` translation group, through the same resolver an API client reads (`src/lib/translations/AGENTS.md`). Templates receive resolved strings as props and never query.

**A template reads its strings through `createTranslator(strings, locale)`** (`src/lib/translations/translator.ts`): i18next, with the `%{name}` delimiters SahajAtlasWeb and WeMeditateWeb configure too, so a string renders alike in an email and on either site. **Bind it to a `t` first** — never `createTranslator(strings)(key, values)` at the use site.

**A plural is read by its base key with a `count`.** A quantity-dependent string is a family of keys suffixed with CLDR categories, selected at render time:

```tsx
// ❌ one form picked by hand — reads "8 session", and can't spell Russian/Czech plurals
t('sessions_count_one', { count })
// ✅ locale-aware — i18next picks the form by Intl.PluralRules (ru 2 → few, 5 → many; cs 5 → other)
t('sessions_count', { count })
```

- i18next selects the form via `Intl.PluralRules(locale)` — the platform's own CLDR data, so no per-language logic is hardcoded, and a form a locale leaves out falls back to its `_other`.
- **The type enforces both halves**: a plural base key does not compile without a `count`, and one form of a family does not compile at all.
- **Thread the registrant `locale` into the template.** Without it, `createTranslator` applies English plural rules for every locale.
- To add one: mark it `plural: true` in `translationsSchema.json` with all four English forms as its `default`, then call `t('<key>', { count })`. `pnpm translations:machine` lists it for every other locale.

## Authentication features

**There is no password mail, because there is no password.** `loginPlugin` sets `auth.disableLocalStrategy` on `managers` (#840), so Payload's `forgotPassword` and `resetPassword` operations answer `Forbidden` and `ResetPasswordEmail` is gone. Every link in a manager email that gets someone in is minted by the login plugin, not by Payload.

### A manager is invited when assigned something, never on create (#839)

`auth.verify` stays configured for the **column** alone: the JWT strategy yields no user while `_verified` is false, so that column is the accepted/not-accepted flag. Payload's own create would send its verify mail whenever `auth.verify` is set, so `loginPlugin` forces `disableVerificationEmail` in a `beforeOperation` hook. A create sends nothing, whoever calls it.

The invitation is sent by a queue (`src/plugins/login/invitations.ts`):

- **An assignment queues it**, recorded on the manager as `pendingInvitation` with `invitationDueAt` a few minutes out, so a region and twelve events assigned together are one email.
- **A removal is remembered for the window, not ignored.** Taking a manager off a document records it and pushes `invitationDueAt` out as an assignment does, so putting them back before that window is sent announces nothing, and a removal following a fresh assignment cancels it. The send clears what was remembered, so coming back after it is news again.
- **A document an ancestor already gave them is not announced**, since the listing grants them nothing they did not hold. `managesThroughAncestor` (`src/plugins/access/regionSubtreeAccess.ts`) is that test, and it is the inheritance access control itself runs.
- ⚠ **Queue writes go through `payload.db.updateOne`**, never `update`. They are bookkeeping on someone else's save, and `update` would validate the whole stored document — so an imported manager with legacy data failing a newer validator would roll back the region save that named them.
- **A manager's own change queues nothing** — creating an event they manage is not news to them. Nor does a seed import, or it would leave production hundreds of invitations to send; an in-process script is gated at config, and an `/api/seed` import marks every write `context.seed`.
- **The send names only what was queued, and only what is still held.** Each queued id is re-read, so an assignment undone before the send is not announced. A queue that names nothing sends nothing, and the `invitation` notification preference set to Never turns it off.
- **Every link is the same, whether the account has clicked before or not**, because any click confirms the address (below). ⚠ Payload has no URL for a tab, so the footer's settings link writes the tab Payload remembers for that record (`seedTabPreference`, the same adapter upsert Payload's own preference update uses). The queue is claimed before each send, so an assignment saved mid-send starts a fresh queue rather than being wiped.
- **A class created with its contact person reads "has added a class"**, one named on an existing class "has listed you". The queue records which, and a removal clears it.
- **From the assigner, replies to the assigner.** `From` is "<Assigner> via Sahaj Atlas" on the shared sender, and `Reply-To` is the assigner's address — never the reader's own. A queue with no assigner sends from the brand alone.
- **It names only what was queued**, so asking for a sign-in link gets a sign-in link, never this email. Promotion to admin sends nothing, and an admin's email names only what was assigned, never "full access" (owner decision, 2026-12-04).
- ⚠ **One email per project.** `summarizeGrants` splits what it names by project, and each part is its own email, branded for that project: a brand and a heading can speak for only one product. A page sits in both We Meditate projects, so it goes with one the manager holds a role in, else We Meditate Web. `currentProject` cannot decide it: only `set-project` writes it, and an account that has never clicked has never signed in to call it.
- ⚠ **`_verified` is not a column every auth collection has**: Payload adds the verification fields only where `auth.verify` is configured. Anything branching on the flag for a _served_ collection asks the sanitized config first, or it reads `undefined` and invites every account forever.

### Any click confirms the address; nothing asks for it

There is no "Confirm your email" step (owner decision, 2026-12-04). `_verified` is set by `recordReached` (`src/plugins/login/reached.ts`) the first time any emailed link reaches its reader, live or expired.

- ⚠ **Opening a page confirms on a `GET`, so a mail scanner confirms the address too.** Accepted: the flag says only that the address takes mail, and grants nothing — a session still needs the page's `POST`. `lastLoginAt` is what says a person used SahajCloud, and only `createSession` stamps it.
- **A public page is reached through `GET /api/managers/follow?link=…`**, which 302s to the token's own signed `url` — never the request's, so it cannot be pointed elsewhere. It signs nobody in and spends nothing, so a follow link never expires.
- **A page link is reusable for 30 days** (`LINK_TOKEN_TTL_MS`). An expired one still confirms the address, and the sign-in page offers a fresh link to the account's stored address, returning to the same page through `issueMagicLink`, so its throttle and its silence hold.

### A permanent bounce flags the address and tells someone who can fix it

Resend posts each delivery event to `POST /api/webhooks/resend`, checked with the SDK's own verifier. A permanent `email.bounced` reaches `recordEmailBounce` (`src/plugins/email/emailBounce.ts`), which stamps the manager's `emailBouncedAt` and sends `BounceNoticeEmail` about everything they look after now: to the nearest region manager for Atlas work — unless that manager's own address still bounces — else support, pages included (owner decisions, 2026-12-04 and 2026-12-07). Whichever email bounced, the address is bad for all of it. `email.failed` is reported to Sentry: Resend can accept a send and then refuse it, so the caller already recorded it as delivered. Every other event is answered 200 and ignored.

- ⚠ **Announced once per flagging, and Resend retries a 500**, so the stamp is claimed first by a conditional UPDATE and given back only when no notice was sent at all — a retry must not announce again to whoever the first attempt reached. A redelivery announces nothing.
- ⚠ **"Does this address still bounce?" has one answer**, `hasBouncedEmail` (`src/lib/notifications/emailBounced.ts`): the stamp is set, and no `lastLoginAt` sits at or after it. The contacts table, the region-manager skip above and the claim all read it. A second reader answering from the raw stamp sent a region's notices to support for good, and swallowed the next bounce.
- **A sign-in since the stamp retires it**, because only a link delivered to the address signs anyone in. **Changing the address clears the flag** (`clearEmailBounce`), so a new one bouncing is announced again.

### A verification reminder verifies in one click, and never on a `GET`

The reminder's answer is a login-plugin **page link**, built per recipient by `reminderLinks`:

- **The event's manager** gets a page carrying a `verifies` claim, where "Yes, it's still running" (a Server Action) verifies the class without signing in, and "Update the details" spends the same link at `redeem-link`, signing them in on the way to the event's admin page. An invalid stored field sends them there too, with the fields named.
- **A region manager** does not verify, since they may lack the details, so theirs goes through the sign-in page straight to the event.
- ⚠ **Nothing but the confirmation happens on a `GET`.** Mail scanners fetch every link in every email, and some render the page; none submits a form. So both pages only read the link and record the address as reached, and every change sits behind a button's `POST` — a `PageAction` that signs someone in is `method: 'post'` for the same reason. Never make either link act on open, however convenient.
- **Opening the link confirms an unconfirmed account**, as any link does, so an imported Atlas manager whose first email is a reminder gets in by it.
- ⚠ **It is reusable for 30 days**, past the longest reminder spacing, and is refused once the account stops qualifying. It can only land under `/admin/`: the path is signed and `isAdminPath` re-checks it on read, so a signing bug cannot become an open redirect.

### ⚠ The two token URLs have different shapes, and only one carries the slug

⚠ **History now, for both rows.** `auth.verify` no longer builds an admin URL at all, and the reset route is `Forbidden` since #840. The table stays because the trap is the routing rule, and the next auth link written against `formatAdminURL` meets it again.

| Link   | Correct URL                     | Why                                                                                                                                     |
| ------ | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Verify | `/admin/managers/verify/:token` | Payload matches `/:collectionSlug/verify/:token` in `getRouteData.js`. The slug is **required**, and there is no `collections/` prefix. |
| Reset  | `/admin/reset/:token`           | Matched by name against `config.admin.routes.reset`, so it carries **no** slug.                                                         |

A verify URL written in the reset shape matches nothing, and **fails silently instead of 404ing**: `isPublicAdminRoute` returns true for any route containing `/verify/`, so the auth gate never fires and a logged-out recipient lands on the login form. It looks exactly like the email never arrived, and it shipped that way from #483 to #320.

You will not reproduce this locally — `admin.autoLogin` makes `req.user` truthy on every dev request, taking the `notFound()` branch and showing a 404 instead. Open the link in a **private window**. A template render spec cannot catch it either way: it asserts a URL round-trips, and a wrong URL round-trips just as happily, so `manager-invite.spec.ts` pins the shape by asserting the old one no longer appears.
