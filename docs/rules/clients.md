---
paths:
  - src/collections/Clients/**/*.ts
---

# API Clients — the `clients` record

What a `clients` document holds beyond its key: where its atlas lives (`site`), the region it may own and the embeds that prove it (#633), the per-region `webUrl` it owns (#634), and a service's mailing list. How a client authenticates, what it may read and write, and how it is counted and rate-limited is in `docs/rules/api-clients.md`.

## Clients collection (`src/collections/Clients/Clients.ts`)

- `useAPIKey: { reveal: true }` — Payload generates an API key per client. Managers reach the document through the **document-manager** path, not a role: no role holds any `clients` grant, so an admin or a listed manager is the whole of who reaches it. No read returns a stored key (Payload 3.90+) — `POST /api/clients/:id/api-key/reveal` is the only way to see one again, gated as in `docs/rules/access.md`.
- **No drafts.** `enabled` (Config tab, admin-only) is the switch a key works by. One row per service, so a save builds on the row itself, and what the usage plugin and the report endpoint write straight to it survives the next save — with drafts, every save rebuilt the row from its latest version row and reverted both.
- **The Config tab is admin-only, writes included.** A listed manager holds `update` on the row through document-level access, and a hidden field stops no PATCH, so every field needs the lock as well as the tab's condition. `lockTabs` stamps it on every field of every conditioned tab, matching the condition against `TAB_WRITE_RULES` by **function reference** — so a tab whose condition is written inline matches nothing, and refuses to build rather than shipping with no lock and no validation.
- ⚠ **`clients` sits in no project, so no role reads it implicitly, and `apiKey` is locked on top of that** (#822). One key read every other service's decrypted key until both landed. The reads a client still gets are of its own row — `GET /api/clients/me` and `POST /api/clients/refresh-token` — and the field lock plus `stripLockedFieldsOnSelfRead` are what keep the key out of those answers. See `docs/rules/access.md`.

## A website or an app — `type`

A record is one website or one app, chosen at creation and fixed after that: `type` refuses every update but one made with `overrideAccess`. In the admin and in emails it is a "website", an "app", or a "website / app" where either is meant; the slug, the API and the code keep `clients`, and the docs' word "service" covers both.

An app holds no region links, mailing list or map pages. The admin offers it none, and the migration that added `type` cleared the two apps that had them, so no write refuses one (owner decision, 2026-12-17). Its `region` only says where the map opens, and its key is allowed the map's own host — `SAHAJATLAS_URL` and its www-or-bare twin — and no other browser origin (`client-origin-enforcement.int.spec.ts`).

⚠ **`managers` has a `type` too.** Both reach `req.user`, so read `collection` before `type`.

**An app has no page of its own, so its map is the atlas's own page**, and `mapSite` (`src/lib/clients/mapSite.ts`) is the one place that says so. The widget sends the same `POST /api/clients/report` from there, plus `channel`: whether the app answers its `SahajAtlasHost` channel. Never opened is the admin's "Not installed" item. Opened once and then quiet for `APP_QUIET_DAYS` is a "Still working?" item for admins and the app's managers — a question, because an unpopular app and a broken one look alike — and the next report clears it.

## The Atlas tab previews the service's own atlas (#1110)

`admin.livePreview` on `clients` opens the standalone atlas on the service's own region, at
`?scope=clients`, so a manager sees their colours and logo on the real map while they choose
them. Payload posts the edit form's state to the frame on every change, and the widget reads the
three colours out of it and ignores every other field, so a picker repaints before anything is
saved.

- **The panel belongs to the Atlas tab**, through `previewTargetField`. **Four things leave it
  with nothing to draw, and each says which**: another tab, no atlas role, a region holding no
  class a visitor would see, and a frame that never answers — all on one explanation page
  (`livePreviewUnavailableUrl`). ⚠ **Whether the region is empty is the CMS's own answer, never the
  widget's** — `atlasPreviewTarget` asks the map feed's own predicate (`drawnOnMapWhere`,
  `@/lib/events/mapVisibility`) across the whole subtree. A clause in one and not the other is this
  notice over a map with a pin on it. The silent frame is **not this tab's**: `LivePreviewNotice`
  watches every live-preview panel whose page answers Payload's handshake (#1204), and there is no
  way back from it inside the tab, which is what `PREVIEW_SILENCE_MS` is sized against.
- ⚠ **Every field that moves the panel composes through `components/admin/helpers/panelUrl`.** It
  remembers what we pointed the panel at, so the next field does not read our own URL as a freshly
  resolved default: a bare `setURL` here left the Config tab explaining over the unreachable notice,
  and the restore putting that notice back in place of the atlas.
- **The CMS computes no colours.** Any legibility correction is the widget's own, and it reports
  what it rendered (`sahaj-atlas:palette-report`). The `AdjustedColors` banner under the pickers
  shows each moved swatch and offers the widget's seed back (`AtlasPreview/paletteReport.ts`);
  between a colour change and the report on it the last answer stays up, so nothing flickers.
  ⚠ A message is accepted only from the preview iframe's window and origin, checked as it arrives,
  and a report counts only while its `entered` colour is still the field's value. The light/dark
  mode is re-sent on the atlas's first message after each load, since it listens only once its
  token verifies, after `load`.
- **A `clients` scoped session sends `draft=true`**, so the preview can show unpublished classes.
  Accepted for a manager-only view. Payload also posts admin-only fields when an admin previews;
  that is our own origin, and the atlas reads colours alone.
- **The preview registration email**, under the colours, renders through the real
  template at `POST /api/clients/:id/email-preview`, from unsaved form values, so the one message
  a service's branding reaches is visible beside the fields that decide it. Its text is black or
  white by `brandTextColor` (`src/emails/EmailLayout.tsx`), where **`color1` decides**, because
  Outlook drops the `background-image` and paints that stop alone.

## Where the atlas lives — `site` (one domain, one page)

A service is **one site**: `site.domain` (a bare host) plus `site.page` (the primary page's path), with `site.track` and `site.embed` remembering the Install tab's choices. All four are the Install tab's, and `admin.disabled` keeps them out of the edit form's state, so saving the form can never write an older copy back. `src/lib/clients/site.ts` is the vocabulary every reader shares:

- **`siteHosts(domain)`** is the whole origin allowlist: the domain and its www or bare twin. No wildcards, no second domain — a second site needs a service and key of its own. A website with no domain yet has no browser origin to enforce; an app's key reads `SAHAJATLAS_URL` through the same function, never `site.domain`. ⚠ An empty list is **not** the same as no domain: **`hasSiteDomain(domain)`** answers that, and a domain naming no host is refused every origin rather than allowed any (`docs/rules/api-clients.md`).
- **`primaryPageUrl(site)`** is the one page that is verified, probed, routed from and, for an owner, published on. Any other page on the same domain is a secondary embed automatically: it reports, it shows on the Install tab as evidence, it owns nothing.
- **`supportsClassAddresses`** reads from the newest report whether the page can give a class its own link. That observation, not the chosen track, decides whether a site may own its region.

A service's own **look** is `src/lib/clients/appearance.ts`, not `site.ts` — the three atlas colours, the logo shown to a service with none, and whether a stored colour is the service's own (anything but the old `#000000` sentinel). `src/lib/branding/` is the per-project brand, a third vocabulary again.

⚠ **`allowedDomains` and `canonical.embed` are computed compatibility fields**, no columns behind them, read from `site` for the widget's current `/clients/me` select. They go once SahajAtlasWeb reads `site` directly.

## Region ownership + observed embeds (#633)

`region` is set by an admin and does two things on purpose: it is where the map opens, and the region whose atlas links a website may own. Empty is **Worldwide** — the map opens on the world and the site owns nothing, except the client `sy-atlas-config` names as the canonical fallback.

### `canonical.owned` — who owns a region's canonical URLs

`client.region` alone can't identify an owner — several services can map to one country. Ownership is a flag the server writes, and only an admin may set by hand: a Check claims it when the region is unowned and the page has reported that it can give classes their own links, and the VerifyEmbeds job clears it after three failures. It is never a switch: the next Check claims a free region again, so a release by hand undid itself. `RegionOwnership`, the Description of `region`, shows which website is the official site, and the Install tab shows its managers the same notice, without the button.

**An admin moves a region between websites with Make this website official**, on the new website's Config tab : a plain `PATCH` of `canonical.owned`, which `validateCanonicalOwnership` accepts by releasing the other website once the new one's map is confirmed, and refuses before that. The old website's managers get no email (owner decision, 2026-12-16): their Install tab's "Official site" row names the new official site.

**One definition of ownership, read everywhere.** `CANONICAL_ELIGIBLE` plus `canonicalOwnerFrom` in `src/lib/atlas/regionOwners.ts`, with `ownedHost(row)` (`src/lib/clients/site.ts`) as the in-memory twin for a row already in hand. Canonical URLs, the sitemap, the SEO root, the fallback client, the registrant emails' site link and the Install tab all go through them — the emails link to the verified host only while the service owns its region.

`validateCanonicalOwnership` (beforeChange) enforces the rest: a claim releases the region's holder in the same transaction once the claimant's map is confirmed, and is refused naming the holder before that; a Worldwide service cannot own unless it is the fallback; and **ownership does not follow a region change** — moving an owning service clears the flag, and the next Check claims the new region if it is free.

### Verification — how a nomination becomes a canonical URL

The primary page is only a nomination. A canonical URL is built from the `verified` snapshot on that page's own record in `systemMeta.pages`, written **solely** by the CMS after it loads the page itself — a real browser is required, since the widget is JavaScript and fetching HTML would only prove a `<script>` tag exists.

- **The marker** is `data-sahaj-atlas-ready` on `<html>`, carrying `{ v, routing, topLevel, urlWritable, tooSmall }` (the cross-repo contract from sydevs/SahajAtlasWeb#153, #159, #466). Its `routing` says what the widget was asked to do, so the verifier no longer records it — see "Routing is derived, never configured" below. ⚠ **Its shape is declared once, as `readinessMarkerSchema`, and `generate:types` writes it into `payload-types.ts` as `ReadinessMarker`** — the file SahajAtlasWeb already syncs, so neither repo keeps a hand-written copy of the other's. Nothing stores the marker, so the schema reaches no validator: `typescript.schema` is what injects it.
- ⚠ **The mount render waits for the `tooSmall` key, not the attribute** (#1264, `READY_FIT_SELECTOR`), because the key is **absent until the inline view has measured** — a frame after the mount is attested — so a render sampled on the attribute alone would read an unmeasured embed as one that fits. The routing probe keeps waiting on the bare attribute: it asks only whether the host serves the widget under the subtree. ⚠ **A widget older than contract v3 writes no such key and times out as `marker-absent`, which counts a strike**, so this cannot reach production before sydevs/SahajAtlasWeb#466 does.
- **A verified embed too small to browse in stores its box** on `verified.tooSmall`, and nothing else, so the key's presence is the whole verdict and no reader weighs the widget's floors again. Those floors — `MIN_EMBED_WIDTH_PX` and `MIN_EMBED_HEIGHT_PX` in `src/lib/clients/site.ts` — are quoted from the widget's own `views/InlineEmbedView/fit.ts` for the Install tab's warning and the open item's, never used to decide anything here. ⚠ **It reaches no counter.** The embed is present and publishing, so the size is a warning channel like the SEO checks, not evidence the install is gone. Like them it is also an open item, "Map too small" (#1322), which is the half a volunteer who never reopens the Install tab sees.
- **`src/jobs/VerifyEmbeds`** runs nightly, watermarked on `nextVerifyAt`, bounded to enabled services. Three consecutive failures turn ownership off, via the atomic-SQL seam, not `payload.update`, and stamp `releasedAt` on the atlas address's record when the service owned its region; a success clears both and gives the region back unless another site has taken it. It mails nobody (#1055): from the first miss the service is a "Map not found" open item, in its managers' digest and an admin's list.
- **`POST /api/clients/:id/verify-embed`** — manager-authenticated, the same routine on demand. A press is never a strike: its failure is logged like an inconclusive one, so it can neither run the three-strike budget down nor disable. Its success still resets the counter.
- ⚠ **Both writers share one statement, `persistMapPage`, which sets one page's key and is conditioned on the record that key held when the fold was computed.** Each spends seconds rendering between its read and its write, so whichever finished second used to discard the other's attempt and failure count (#1116) — and with every page in one namespace (#1396), a whole-namespace write would make a press on the atlas address and the same night's pass over the other languages discard each other for no reason. A lost race on one page is logged and left: the other writer looked at that page later.

**`failed` vs `inconclusive` is load-bearing.** `failed` counts toward the three-strike budget. `inconclusive` means we couldn't look, and changes nothing. `classifyRenderError` biases an unrecognized message to inconclusive, and checks quota before timeout, so an exhausted allowance of our own is never misread as the embed timing out.

**Exercised for real** by `pnpm tsx scripts/verify-embed-live.ts --self-test`, which drives all four outcomes against the live API — every unit test stubs the render. The provider's own error codes are pinned in `tests/unit/embed-verification.spec.ts`, since prose matching is a fallback only.

**What the marker proves, precisely.** It detects an embed that is installed and _not working_ — the one thing a client-sent report can never reveal. It does **not** prove the page is honest: the attribute carries no nonce, so any host running our script can hand-write it. The trust boundary stays the service's domain: a stolen key can claim a mount there, but can't make that domain serve a marker it doesn't control.

### Routing is derived, never configured (#644)

Nothing lets an operator — or a script tag — say how a client's URLs are shaped. **`routingProbe.verdict` on a page's record in `systemMeta.pages`** (`src/lib/clients/verification.ts`) is the one answer, one per map page, read by `canonicalOwnerFrom`, `mapPages` and the Install tab. No field states a service-wide one: pages of one site can differ.

Read it at the call site, as `record?.routingProbe?.verdict ?? 'query'` — there is no accessor to wrap it.

`routingProbe` is a sibling of `verified`, and it is the record's only routing answer. The readiness marker's copy of the widget's own script parameter is not recorded on `verified`: shaping a public URL from it was circular, and a second stored answer is a second thing to read by mistake. The widget's report is still kept as a report, per mount, in `systemMeta.embedMetadata`.

- **The probe is a second render, not a new subsystem.** `probeRouting` loads a random token under the mount and the same token at the origin, and a positive needs both: the marker under the prefix **and** its absence at the origin, which is what a host mounting the widget on its own 404 page fails. The token is never a real slug — one working hand-built page proves nothing about the subtree. Both URLs are derived from the primary page in one place (`routingProbeUrls`), so an operator-typed string cannot reach the renderer by another route.
- **The two probe renders start together, and that is a latency rule, not a verdict rule.** The verdict still reads the probe first and returns it unless positive. Sequentially the promote path was three renders end to end, and Cloudflare abandons an origin response at 100s — so a Check answered a 524 on the very press that promoted a service, after the row was written.
- **The ladder is asymmetric, because the failures are.** A wrong `path` 404s every deep link and puts dead URLs in the sitemap; a wrong `query` only produces uglier URLs that work. So: promote on one positive, demote only after `ROUTING_PROBE_FAILURE_LIMIT` consecutive negatives.
- **Its own counter, never `failureCount`.** That one becomes `disable`, which switches canonical ownership off, so a shared counter would delete working public URLs over a URL-shape preference. `query` is a real canonical, pinned in `atlas-url-contract.json`.
- **The verdict survives a null `verified`**, which is why it sits beside it: a client should path-route as soon as its host serves the subtree, whether or not it is publishing canonical URLs yet.
- **A Check may demote, where it may not disable.** Three presses return a client to `query` in a minute, with evidence — which is why there is no manual override field. The accepted cost: a host that serves the subtree but refuses headless renders stays on `query`.
- **Nothing backfills the verdict**, so every service reads `query` until it is probed. Backfilling from the marker's `routing` would re-introduce the self-report this rule removes. The operator step is in [`DEPLOYMENT.md`](../../DEPLOYMENT.md#-post-deploy-step-re-verify-each-canonical-owning-client-644).

Vocabulary lives in `src/lib/clients/canonical.ts`, the verification contract in `src/lib/clients/verification.ts` — not the collection folder, since the job and the verifier both need it (`src/AGENTS.md` rule 4). `legacyConfig` was removed, not promoted: ownership now requires a verified reported embed.

### Map pages (sydevs/SahajAtlasWeb#667)

The atlas address (`site.page`) — the **setup page**, as the Install tab and `ownerPages.ts` still name it — is one page in one language. A site often runs the map on more pages, and those are **found, never configured**. Every language is treated alike, the atlas address's own included: **`mapPages` (`src/lib/clients/mapPages.ts`) is the one list of them**, read by the Install tab, the requesting page's home view and the pages an owner publishes on.

**One store, one record shape, one ladder** (#1396). `systemMeta.pages` holds one `ClientMapPageRecord` per page, keyed `https://{domain}{path}` — the atlas address's included — and the folds in `src/lib/clients/verification.ts` are what every page climbs. `setupPageRecord` (`src/lib/clients/site.ts`) is the one lookup for the atlas address's record, so ownership, the Install tab, the open items and the digest all ask the same question. A page no check has loaded yet is listed unchecked, from what says it is there.

**Two things say a page is there, and they are not equal** (#1414). A **report** is an observation: the widget ran on that page and said so. A **nomination** is a claim: a page the widget did run on listed that page as one of its own translations, and nobody has opened it. Both are listed at once and both are offered to the nightly pass; only a check that loaded the page itself ever makes one count.

⚠ **A nomination widens no trust boundary, and must never be read as a report.** It earns the same two refusals per entry — `parseMountKey`, and `isHostAllowed` against `siteHosts` — so a key holder still only ever names pages on the service's own domain. What it must not do is land in `embedMetadata`: `embedMetadata.ts`'s module docblock carries which two readers take that namespace as proof the widget ran, and what a named page there would make each of them say. `nominatedPages` is its own namespace for that reason, and `ClientMapPageRecord` cannot hold one either — it requires a verification.

⚠ **"Nomination" is used in two senses in this repo, deliberately kept apart.** Below, under Verification, a _report_ nominates a candidate mount for a canonical URL. Here, a nomination is a page the site named. Neither ever reshapes a public URL; only a check does.

- **The widget reports each page it runs on** with its `language`, its path router's `base` and its script's `home` (`systemMeta.embedMetadata`), and its marker attests the same three keys. In path routing the reported `pathname` is the page's `base`, never the route under it, so one page is one mount key.
- **VerifyEmbeds loads each candidate**, reported and named alike — bounded by `MAX_LANGUAGE_PAGE_CANDIDATES`, the page each language rests on first and the languages then taking turns, so one busy language cannot spend the window and cost another its canonical — and probes its routing when its marker names a `base`. It stores what the **marker** attests, never the report. Three failures stop a page counting, as for the atlas address, and the record of a page a pass no longer has any reason to keep is pruned — never the atlas address's, which is no candidate. ⚠ **Not on a Check press**: those renders would push a press past Cloudflare's 100-second origin limit, so a new page counts from the next night.
  - ⚠ **A named page never takes a reported page's turn in its own language.** One report stamps every page it names with the same instant, so ranked on recency alone a page nobody has opened would outrank the page the map demonstrably runs on. Being named is its own ranking tier, above the maintainer's pick and the page counting today.
  - ⚠ **The window is the binding bound, and what it drops is checked never.** `MAX_NOMINATED_PAGES` caps what is stored and what one report may name — one constant for both, so one report cannot evict names it is not replacing — while the window loads 8 a night. A report's recency churns with traffic, so the window rotates on its own; a nomination's is one instant per report, so a site publishing in more than 8 languages has the **same** first 8 checked every night and the rest never. The `shortcut:` on `languagePageCandidates` names the upgrade and its trigger.
- **A page speaks the language a check saw the map run in, or a newer report names, whatever the record says**: its host asks for search details in that language, so a record that disagrees gives every page below it a canonical on another site. Both name the page's own language, never a visitor's choice (sydevs/SahajAtlasWeb#739), so a report newer than the check is the host changing it, and it counts from that page view rather than the next night (`checkedLocale`). ⚠ A report re-labels a page a check placed — only ever on the service's own domain — and never makes a page count. The record names it only until a check has — `Clients.language` for the atlas address (`setupPageLocale`; on a Wix site always, since its router asks in the setting), the maintainer's pick in `site.languagePages` for any other page, else its report. The atlas address **is** the choice for the language it speaks (`languageChoices`), so choosing another page in that language rewrites the Atlas address with everything a new address costs.
- **The page that counts per language** is the maintainer's pick while it is verified, else the page verified first in that language — so a second page added later never displaces the main one by itself. `chosenPages` is the one rule, read by the Install tab, and `countingPages` is its confirmed half, read by the resolvers.
- ⚠ **Ownership follows the atlas address, not the language setting.** `verifiedHomeHost` reads the record at `site.page` and nothing else, so changing `Clients.language` never moves a region's links to another page. Only `validateCanonicalOwnership` and a changed address release a region.
- **A page taken off the site is removed by hand**, through `POST /api/clients/:id/forget-page`, which drops its keys from all three `systemMeta` namespaces in one statement, so raw SQL behind the row's own access, as for `verify-embed`. Never the atlas address. A page the map loads on again reports itself again, and a site that still names it nominates it again — which then fails and stops counting on the three-strike ladder, as a page that reports but no longer serves the map already does.
- ⚠ **`Clients.language` is a language and a marker names a locale** (`pt` vs `pt-BR`): compare them only through `localeForLanguage` (`@/lib/locales`).
- The atlas address alone owns the region and is SEO-checked — `verifyMount` runs the search checks only where the verified snapshot is still that page, so no other page's record ever carries a `seo` or a `releasedAt`. It is the `x-default`. What a page in another language changes is the canonical and the alternates `GET /api/atlas/seo` answers (`src/endpoints/atlas/AGENTS.md`).

### `systemMeta.embedMetadata` — what the widget observed

Keyed by **origin + pathname**, one record per mount. All three records live in `systemMeta` (#1446, `src/fields/systemMetaField.ts`) because nothing queries any of them — the ownership resolver loads every client (`pagination: false`) and filters in memory. ⚠ Revisit if the client count grows an order of magnitude. `canonical.owned` and `canonical.nextVerifyAt` stay real indexed columns, which is what a JSON namespace cannot serve. Each namespace declares its own `jsonSchema`, so Payload generates the type and rejects a malformed write; the field refuses every write but an `overrideAccess` one, create included.

**`nominatedPages` is its sibling namespace**, same key, same cap, same eviction — and the reason it is a second namespace rather than a record shape in this one is under Map pages above. `embedMetadata.ts` holds both merges, because one report decides both. ⚠ **It takes no per-record sanitize, where `embedMetadata` does**: that namespace holds records written before its schema shipped, while this one is created with its schema and has one writer, which builds every record itself. There is no malformed record to drop, so nothing pretends to drop one.

**Canonical viability is automatic. Canonical _identity_ is not.** A human designates which discovered mount is canonical. The metadata only decides whether that mount still qualifies. This bounds tampering: a forged report can assert viability only for a mount someone already chose, never invent one the verifier hasn't seen.

**The body is `origin` + `pathname`, two fields.** A query string or fragment is refused, since the endpoint can only enforce "path alone" that way — except a WordPress permalink (`?p=<digits>`), where discarding it would collapse the whole site onto one mount with no way to name the operator's intended page.

**The write is raw SQL, and has to be.** Every _metered_ read under the same client key increments `usage_daily_requests` on that row in autocommit, from the same pool Payload runs request transactions on, and a widget boot issues several on the same page load as the report. `payload.update` would hold the row for the life of the request transaction, so each of those blocks on `Lock: transactionid` while holding a connection that transaction may itself need. ⚠ **Every such writer merges its own namespace back over the stored column** through `src/lib/atomicWrites/systemMeta.ts`, never writing `system_meta` whole: the checks and the report endpoint write the same row and must not discard each other.

### `POST /api/clients/report`

The write path (`Clients/endpoints/report.ts`) merges into the keyed object and never replaces it. Since `clients` is excluded from the usage plugin, no `beforeOperation` hook fires here — the handler gates on `requireClientAccess`, which runs the origin check itself.

Two origin checks apply: the request's `Origin`/`Referer` must be the service's domain (`siteHosts`), and so must the host of the reported `origin`, and of every page the body's `alternates` names — a client can only describe pages on its own site. `pathname` carrying a query string or fragment is rejected (`400`, `query_or_fragment`), not stripped, since the widget already strips them and a payload carrying either means the widget is misbehaving.

Rate limiting is Cloudflare's, at the edge, as for every client route. On top of that, a repeat of a recent identical observation that names no page the store does not already hold gets `updated: false` with **no read and no write** — the widget reports on every page load, so this path carries most of the traffic. ⚠ **Both halves have to be asked.** A translation named on a page whose own observation has not changed takes exactly that path, so a write condition reading the mount alone would never store it, and `updated` means either half changed.

- **The cap bounds storage, never which mounts are knowable** (#639). `MAX_EMBED_MOUNTS` caps what a forger can accumulate; a client at the cap still reports a new mount, evicting the least-recently-seen entry. There is no 429 — refusing growth was tried first, and once ordinary traffic filled the budget an operator's intended page could never get reported. One exception to eviction: the mount just reported can't be evicted by the write that reports it.

  `mergeEmbedReport` (`embedMetadata.ts`) computes the decision, and the endpoint applies it in one statement. Both halves of that statement matter: a merge alone can't delete, so the namespace would grow unbounded while the cap stayed inert.

- **`alternates` names the translations the page carries**, each `{ locale, origin, pathname }` — the same two-field address the mount itself uses, so one `parseMountKey` serves both. ⚠ **A bad entry is dropped, never fatal**, the precedent `locale`, `base` and `home` already set: a host page's `<link rel="alternate">` rows are nobody's contract, and the mount is worth storing whatever they say. An entry off the domain, one `parseMountKey` refuses, and one in no SahajCloud locale are each dropped and counted in one warn line; a list past `MAX_NOMINATED_PAGES` is refused whole by the published schema's own `maxItems`, stores nothing, and is counted in that same warn line. `locale` is required per entry — a page with no language is unlistable and uncheckable.

  `mergeNominations` (`embedMetadata.ts`, beside `mergeEmbedReport`) computes that half. Both stores move in **one** `UPDATE`, each as `(<stored namespace> || $n::jsonb) - $m::text[]` merged back through `src/lib/atomicWrites/systemMeta.ts`: one report decides both, so two statements would be two chances to land half a report, and the outer merge leaves `pages` to the checks. A half with nothing to say passes an empty object and an empty key array.

- Documented with `custom.openapi` but stays `x-internal` (`docs/rules/openapi.md`).

Tests: `tests/unit/client-embed-metadata.spec.ts`, `tests/unit/embed-verification.spec.ts`, `tests/int/client-canonical.int.spec.ts`.

### Post-install SEO checks — what a crawler can see (#1055)

`verifyEmbed` loads the mount in a real browser and asks whether the widget booted. These checks ask the opposite question over plain HTTP: whether the raw HTML a **crawler** is served carries the `<title>`, canonical, JSON-LD and crawlable body that `GET /api/atlas/seo` answered. A host can pass one and fail the other in both directions, and this failure is invisible to everyone — the page looks perfect to the volunteer who installed it, and is unindexable.

Plain HTTP is the point, not a shortcut: a headless render would show the page _after_ the widget replaced its own children, which is the one state no crawler is in. It is also cheap enough to run on every nightly verification rather than on a button.

- **Two pages, six checks.** The atlas root, because every host mounts it, and the **shallowest region** from the client's own sitemap other than its own region (#1384), because that is the page most likely to be linked and least likely to have been re-slugged. `title`, `canonical`, `json-ld` and `body` run on both; `sitemap` runs on the region alone — a site lists its own mount for reasons that have nothing to do with us; and `language` runs on the root alone, and only on a track that asks in the setting.
- ⚠ **`json-ld` looks for our node, not for any block**, matched by `@type` and `url` wherever it sits: a theme or SEO plugin prints structured data of its own, so a block's presence passed a page ours never reached. ⚠ **`canonical` fails two that disagree**, even where one is ours: a search engine trusts neither, and the usual cause is a second SEO plugin.
- ⚠ **Nothing here reaches `failureCount`.** An SEO warning means the embed is _present and publishing_ with one `<head>` field wrong, so sharing that counter would withdraw a working site's public URLs over a missing title. Same category error `routingProbe` keeps its own counter to avoid (#644).
- ⚠ **`skipped` is not `fail`.** A page we could not fetch, a client with no sampled region, a locale with no copy — none is evidence the install is wrong, and all three are common mid-setup. Only `fail` is shown.
- ⚠ **The body probe is never the page title**, but `content`. A theme renders the title in the body as well as the head, so a title-shaped probe passes on a page whose crawlable children never arrived — the exact failure the check exists to catch.
- ⚠ **The sitemap check is platform-agnostic by construction.** It reads the `Sitemap:` lines in `robots.txt` — the line every crawler honours whichever SEO plugin runs — plus `/sitemap.xml`, and follows **one** level of sitemap index. ⚠ **Every one of those URLs is a third party's, so each is fetched with the redirect chain bounded to the host under check** (`FetchPageOptions.hosts`): judging the URL before the fetch leaves the hop unjudged, and the platform takes a hop before any caller has an answer to discard. The page fetch is bounded to the mount's own host for a sharper reason: two of the page failures quote what came back, so a mount that 302s to an internal address would read that address into the stored detail a manager is shown. Adapting to each SEO plugin's own sitemap location is the mistake `SahajAtlasWordpress` already decided against.
- ⚠ **A page is compared in the locale its host asked for**, never in `Clients.language` alone (`pageLocale`): the `locale` on its `auto.js` URL (the first, where it lists several), then its `<html lang>`, then the setting. The WordPress plugin fetches its `<head>` in the WordPress site's language whatever the setting says, so comparing in the setting reported a correct Dutch page as wrong for not being English. ⚠ **A host that asks in the setting is compared in it** (`asksInSiteLanguage`, Wix alone), where the `language` check compares the page's own language with the setting instead, and the Install tab marks a mismatch on the setting rather than on a router step that redoing would not fix.
- ⚠ **The audit reads as the client being checked**, on a copy of the request with that client's own row as `req.user`. The resolvers read `overrideAccess: false` on purpose — the comparison must be against the published-only view a crawler was served — and `overrideAccess: true` would report a correct page as wrong on the day it is correct.
- **A failure is an open item, never a mail.** The stored `seo` snapshot is the whole record. `loadOpenItems` reads it into a "Search problem" row, which the service's own managers see in their digest and an admin sees in their list, until a check passes.

The pure fold is `nextSeoCheckState` (`src/lib/clients/verification.ts`), the observation is `src/lib/embedVerification/seoChecks.ts`, and `seoCheckRun.ts` is the seam that gives the second one a database. Tests: `tests/unit/seo-checks.spec.ts`, and the job wiring in `tests/int/client-canonical.int.spec.ts`.

### The Install tab (#1055)

A custom document view on `clients`, written for the one non-technical volunteer who manages each of 13 national organisations' sites. Every value is prefilled, with a Copy button on each.

- **An app's frameworks are tracks like any other** (`steps/appSteps.ts`), written for a developer who already has an app: set up, paste one screen, try it. The pasted screen does what a WebView leaves to the app, and reads the key from a build setting, `SAHAJ_ATLAS_KEY`. There is no Flutter track: We Meditate's own app is the only known one (owner decision, 2026-12-16). Its contract is "In a mobile app" in SahajAtlasWeb's `docs/embedding.md`. ⚠ **Nothing here compiles `appTemplates.ts`**, so build a changed file in a real project first.
- **A progress row the site can never finish is left out**, never shown as unavailable (owner decision, 2026-12-16): `buildMilestones` decides which. What a track gives up is its `caveat`, shown where the track is chosen.
- **There is no Verify step.** The address is validated as it is typed, and the moment the widget reports itself from the chosen page the tab confirms the embed, claims the region's canonical URLs if nobody holds them, and runs the SEO checks. A button to remember is a button somebody does not press.
- **Every step has an id**, so a failing check names the step to redo rather than saying something is wrong somewhere. A step nothing can observe says so instead of showing a permanent grey light, and `tests/unit/install-steps.spec.ts` fails a track that routes a check to such a step.
- **The site's language is asked for on two tracks alone**, where nothing else can tell (`TrackMeta.languageHelp`): Wix, whose router answers before the page renders, and Iframe only, because a frame cannot read the page's `<html lang>`.
- **Every choice is saved as it is made**, with Payload's own `PATCH /api/clients/:id`, so field locks and hooks apply as they do for the form.
- ⚠ **The view reveals the API key**, which is why it reads the row through the database adapter — every ordinary read strips the column (Payload 3.90+). It re-reads the document with the caller's own `req` and `overrideAccess: false` first, and evaluates the `apiKey` field's own lock by hand, so it grants exactly what `POST /api/clients/:id/api-key/reveal` requires and no more.
- **A verified embed too small to browse in gets a notice of its own, not a red step** (#1264). The element's size is the host page's layout, so no step any track names owns it and no check the volunteer can redo answers it — which is also why the tab's poll stops on it (`SITUATIONS[…].settled`), as it does for a clean install. ⚠ **`INSTALL_CONCERNS` is the one order behind both halves of the tab**, and a spec fails the day the progress table and `INSTALL_PROBLEMS` disagree — which is what makes the lead banner the highest standing row. The headline, the notice under it and the Check button's own banner all read `installBanners` off the same `InstallSituation`, so they cannot disagree about which problem is standing. ⚠ **Where the size is all that is wrong the headline carries the whole notice** — a summary banner above one giving the numbers tells a volunteer the same thing twice. The separate notice stays only beside a search problem, which the headline then names instead. **The way out is `SIZING_HELP`, a section at the foot of the tab shown only while that problem stands** — not a link to the widget's sizing guide, which is written for whoever writes the CSS rather than for the one volunteer per site.
- **`POST /api/clients/:id/verify-embed` claims the region before it verifies**, and is what sets `canonical.owned`. It claims only a page the widget has **already reported** that can give classes their own links, so a forged report can at worst nominate a page that then fails verification. It does **not** re-implement the uniqueness rule: `validateCanonicalOwnership` refuses a second owner and names the incumbent, and the endpoint passes that refusal through in the volunteer's own words.

The generated Wix snippets live in `src/components/admin/InstallGuide/steps/templates.ts` and have to agree with `GET /api/atlas/wix/*`; both are in this repo and ship together. Tests: `tests/unit/install-steps.spec.ts`, `tests/unit/install-model.spec.ts`, `tests/unit/wix-templates.spec.ts`.

## Per-region canonical `webUrl` (#634)

`webUrl` is not one global base. It resolves to the client owning the document's region, or the nearest owning ancestor, and falls back to the We Meditate surface when nothing in the ancestry is owned. `SAHAJATLAS_URL` is no longer a canonical base anywhere — it survives only in the two live-preview URLs.

The two URL shapes are built in `src/lib/atlas/canonicalUrl.ts` against the cross-repo
`atlas-url-contract.json`; the region tree, the ownership walk and the owner's page per language
are the three modules beside it under `src/lib/atlas/`.

```
path :  https://{domain}{mount}{webPath}   → https://wemeditate.com/map/nl/amsterdam/1204
query:  https://{domain}{mount}{?|&}atlas={webPath}
                                           → https://sahajayoga.nl/locatelessons/?atlas=/nl/amsterdam/1204
```

- **`webPath` never changes** — the bare ancestor slug chain. Ownership only decides what it's joined to, and a `webPath`-only read never touches ownership: the two extra queries are memoized on the `PayloadRequest` and loaded lazily.
- **Never a fragment.** Hash routing is gone from the widget with no back-compat.
- **`webUrl` follows an explicit `?locale=`** (#1391): the owner's page in that language, else We Meditate's `/{locale}/map`. It is the reader's link, so it keeps their language even where `GET /api/atlas/seo` names another page as `canonical` (`src/endpoints/atlas/AGENTS.md`). A read naming no locale, or `locale=all`, gets the owner's setup page, which is what the manager emails always get. `webPath` never moves.
- **The verified host is re-checked at read time, not trusted** — `VerifyEmbeds` writes via raw SQL, bypassing the JSON schema's domain pattern. `loadDirectOwners` re-validates before the ancestor walk, so an unusable client is skipped rather than collapsing its whole subtree to the fallback.
- **`webPath` is raw, `webUrl` is percent-encoded.** A region slug keeps its native letters (`/bg/софия`), so `webUrl` and the contract builder pass the path through `encodeURI`, and every parser decodes a segment before matching it against `slugPattern` (`src/lib/atlas/atlas-url-contract.json`, version 2).
- **Region paths are queryable** via `where[breadcrumbs.url][equals]='/nl/amsterdam'`, but this matches descendants too — add `slug` to resolve exactly one.

## Mailing-list configuration on `clients`

A service that relays subscribe submissions names its own provider, under **Atlas → Mailing List**. The Atlas tab shows only for a service with the atlas role; delivery still reads a stored list whatever the roles, so a service without the role keeps one it already has, which only an admin can then change. Every Atlas-tab field is write-locked to an admin or a service with the role (`lockTabs`), because a hidden tab runs no validation.

⚠ **No API client can read any of it, at any depth.** Two things hold that up, and both are needed. The group carries `managersOnlyFieldAccess` (`@/plugins/access`), which closes the read project membership never reaches — self-access hands a published key its own row whole over `GET /api/clients/me`. And `stripLockedFieldsOnSelfRead` closes `POST /api/clients/refresh-token`, which re-reads the row at `overrideAccess: true` and so skips field access entirely (#822). Both strip at runtime, not from the generated type.

**Choosing a provider is what turns the list on.** There is no separate switch: an empty
`provider` is no list, clearing it switches one off, and every other field shows only once one is
chosen. Clearing it keeps the other values stored, so choosing it again is proven like a new list.

⚠ **The provider key is write-only.** `mailingList.apiKey` is a `secretField()`
(`src/fields/AGENTS.md`): `read: () => false` on top of the group lock, `admin.disabled` so it is
absent from the edit form's state, and encrypted at rest. A new key is checked in the set modal,
then staged; the form's own Save applies it, and `validateMailingList` proves it again against
what that Save stores. The key route writes nothing to the row, so no other field can change with
it. Removing a key stores `''` rather than `null`, so `LIST_ELIGIBLE` drops the service and
`isMailingListConfigured` short-circuits the hook — a removal asks no provider.

⚠ **A chosen provider with no key is refused**, by `validateMailingList` when a credential changed:
no field `required` reaches a key the form never holds, and a key-less list reads as one while
delivering nothing. So a removal clears the provider in the same save.

⚠ **Form state is why, not tidiness.** Payload's live preview posts the whole edit form's state to
the preview iframe on every change, so a key in form state would reach sahajatlas.com
(`docs/rules/admin-config.md`). Keeping it out is what lets the Clients preview exist at all.

**Credentials are checked when you save them**, by `validateMailingList`, which reads the named list and refuses the save with the provider's own words. Two bounds on that:

- It runs **only when one of the credential fields actually changed**, `provider` included, since that is also the on switch. The hook fires on every save of the row, and the Install tab saves each choice as it is made — without the gate, an outage at Mailchimp would lock every client document in the CMS.
- **A provider being unreachable never refuses a save.** An operator cannot fix somebody else's outage, so the credential goes in unproven and delivery is what finds out.

Delivery resolves the target list **at delivery time**, from the subscribe form's `client` or, for a registration-spawned row, the client whose list owns the class's region (#1022). Nothing is stored on the row, so moving a service between providers does not strip pending rows.

**A list owns a region through `clients.region`**, the same column canonical ownership reads — but not canonical ownership itself: it needs no verified embed. `mailingListClientFor` (`src/lib/atlas/mailingListOwners.ts`) walks the class's region chain to the nearest client whose list is complete, then falls back to `sy-atlas-config`'s `canonicalFallbackClient`, then answers none. The Events `offersMailingList` field reads the same function, so the widget offers the opt-in exactly where a list will receive it.

Each provider reports only what it can actually justify — Klaviyo's subscribe job answers 202 with no per-profile result, so its adapter can tell none of the cases apart. ⚠ **An address that opted out is never re-added.** Mailchimp and Brevo each report it in their own words and the attempt is terminal, never retried; on Klaviyo the case cannot be detected inline, so the adapter uses the plain subscribe job and nothing that bypasses suppression.

**CleverReach is the one provider taking two credentials** (#1086): it issues a Bearer token for an OAuth app's id and secret, so `clientId` holds the id and `apiKey` the secret. A token is minted per delivery rather than cached — volume is low, and a module-level cache would not survive a Railway restart in any useful way.

Its double opt-in is CleverReach's own, which is why the checkbox is rendered for it: the receiver is upserted inactive and `doiFlowId` names the flow that sends the confirmation, with `doidata` as the legal record of the opt-in. ⚠ **The receiver is read back before that upsert, and the order is load-bearing** — the upsert carries `activated`, so writing one over a receiver that opted out resurrects them. `verifyCredentials` reads the group, and the flow too while the checkbox is on, so a wrong id in either field is refused at save time by the field it belongs to. ⚠ A 401 or 403 on either read names the OAuth app's own permissions, never the API key — the token has already proved that one, so the shared refusal would send the operator to the one field that is correct.

⚠ **A refused confirmation send is terminal unless it answered 429**, which is the one status saying CleverReach never processed it. By that call the receiver is on the group with `activated` at 0, which reads the same whether the mail went out or not, so a retry on a 5xx mails the same person a second confirmation. The cost of stopping is one subscription the visitor completes by submitting the form again. Every earlier leg keeps the shared ladder, where a 5xx is retryable.

⚠ **`isMailingListConfigured` stays provider-blind**, so a CleverReach row with no `clientId` still reads as configured and the adapter refuses it terminally instead. Both new fields are `required` behind an `admin.condition`, which is what keeps that case to a row no form wrote.
