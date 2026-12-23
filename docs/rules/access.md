---
paths:
  - src/plugins/access/**/*.ts
  - src/collections/Clients/**/*.ts
  - src/collections/Managers/**/*.ts
---

# Role-Based Access Control

`accessPlugin` gives every collection access control automatically, so no collection needs a manual `access` config. It also sets `admin.hidden` for project visibility, and field-level access for localized fields.

## Manager roles

The Manager `type` field controls top-level access: `inactive` (denied), `manager` (uses `roles` plus document-level manager access, below), `admin` (full bypass — the admin UI hides `roles`).

Manager roles are **per-locale**: a manager can hold `meditations-editor` in English and `web-translator` in Czech, and gets the matching access in each admin locale.

### Roles nobody assigns (#1068)

`atlas-region-manager`, `atlas-event-manager` and `page-editor` declare `virtual: { join: … }` in `ROLES` and are stored nowhere: `virtualRoles(user)` resolves each from the join `Managers` declares. Being listed on a region or a page, or named on an event, **is** the role — so there is nothing to keep in step, and removing the listing withdraws the grant on that manager's next request. They replaced a stored `atlas-manager` for that reason: a second record of the same fact could disagree with the listing beside it, and a program manager held no role at all.

- **`getRoleOptions` refuses one**, at config build, so no select can offer a value nothing reads and nothing removes. `RolesField` shows a held one as a chip with no remove button — but ⚠ `storedRoles` stripping every derived chip from each change is the guarantee, because Backspace and the clear button remove a chip whatever the button shows.
- ⚠ **A derived role is held in every configured locale, and in no other scope.** The listing is not localized, so the grant applies wherever the scope resolves — but `?locale=all`, and any locale outside `LOCALES`, still resolve nothing (#665), while `'union'` does, because that is admin-UI nav visibility. ⚠ **The admin locale selector deliberately does not follow.** `filterAvailableLocales` offers a manager whose only role is derived English alone, because neither Atlas role grants a localized field they author per locale: a region's name is typed in English and named in every other locale by its own save — and a localized field a manager **authors** per locale would make that wrong, so `role-based-access.int.spec.ts` reads the set off the booted config as an allowlist. ⚠ That walk must descend into a group: `flattenedFields` does not carry a group's own fields, so an event's address names were invisible to it.

`atlas-service-manager` (#1055) declares `virtual: { join: 'managedClients', opens: 'clients' }`, the inverse of `Clients.managers`, and holds no permission at all: a manager's own services already reach them through document-level access. What it adds is the `sahaj-atlas` project and the websites and apps digest (`managerRoles`). ⚠ **`opens` is what lets them open a service at all**, because `createHidden` hides a collection from a role with no write grant there and Payload answers a hidden collection's document route with a 404. It decides visibility only. ⚠ **The join carries a `where`**, so a manager listed on a key without the atlas role derives nothing — and `readManaged` (`src/plugins/login/grantSummary.ts`) applies the same one, so an invitation never names one either. `clients` sits in no project, so an invitation for a service takes its brand from this role.

`page-editor` holds no `pages` grant: a role grant is collection-wide, and the listed pages already reach their editor through document-level access, which is the exact scope. What it adds is the `wemeditate-web` project and `images` / `files` create, the media uploads a page edit needs. `Pages.managers` is admin-only on update, the lock that keeps anyone else from handing it out.

- ⚠ **And only for a `managers` caller**, spelled as an allowlist. `clients` declares neither join, but `virtualRoles` reads a shape rather than a collection.
- ⚠ **Never ask the joins _which_ regions.** A join carries at most its own `limit` of rows, so `virtualRoles` reads only whether `docs` is non-empty; `resolveOwnedRegionIds` answers "which" from a query, and a truncated join would silently shrink a large country's subtree.
- **A spec's fixture needs a re-read.** A `createManager` result is the create response, so both joins are empty and a region listed afterwards is invisible to it. `testData.authUser` re-reads the manager the way Payload's JWT strategy does.

### How a per-locale role reaches `req.user` (#665)

This only works because the authenticated user loads **four times**, not once. `roles` is `localized`, and an ordinary read resolves one locale, so left alone every manager's English roles would apply in all 19 locales and a manager with no English roles would be locked out entirely. `src/plugins/access/localizedRolesAuth.ts` re-loads the manager at the auth strategy, `afterLogin`, `afterMe` and `afterRefresh`; skip any one and that moment's read reverts to the flat array.

⚠ **All four are hooks on an auth _response_, so a sign-in that builds its own response gets none of them.** That is why `POST /api/managers/redeem` (#837) **redirects** to `/admin` instead of returning a user: a hand-built body would carry flat, single-locale `roles`, and the redirect leaves `afterMe` to resolve them. Any future route that mints a session itself owes the same choice — return nothing, or run the roles through `withLocalizedRoleAuth`'s shape.

⚠ **Nothing wires this up on the collection**. `accessPlugin` attaches all four hooks to any auth collection whose `roles` field is `localized`, so a future such collection is covered automatically. `Clients.roles` is flat, so it is skipped.

⚠ **A manager loaded any other way still carries the flat array.** Fine for editing the document. Wrong for deciding access.

⚠ **The support impersonation strategy (`src/plugins/login/impersonation`) runs ahead of this one**, through the two halves of this strategy — so the impersonated view carries the same per-locale roles a real sign-in would.

**The admin locale selector follows the same roles** (`filterAvailableLocales`). **English is not force-added** (#665): a manager holding roles only in French sees French alone, where the forced entry used to make their own locale unreachable. The first entry is both the top of the dropdown and the landing locale, so the ordering is a real behavior, not cosmetics.

### What a check with no locale means

`hasPermission`'s `locale` argument is a `RoleScope`. Each value is a deliberate answer:

| Scope          | Meaning                       | Used by                                                                                            |
| -------------- | ----------------------------- | -------------------------------------------------------------------------------------------------- |
| A `LocaleCode` | Roles assigned in that locale | Every ordinary access check                                                                        |
| `'union'`      | Roles in **any** locale       | Admin nav visibility, called with no locale — anything narrower empties the sidebar for non-admins |
| `undefined`    | Nothing resolvable, so deny   | `?locale=all`, and any locale outside `LOCALES`                                                    |

⚠ **A hand-rolled admin `fetch('/api/…')` must send the active admin locale — `useLocale().code` from `@payloadcms/ui` — whenever the endpoint or collection it calls runs a per-locale `hasPermission`.** A request naming no locale resolves to the **default** locale, so the gate reads the manager's English roles and denies anyone whose roles live only elsewhere (#701). Payload's own admin requests and `usePayloadAPI` already send it. A locale-keyed request cache must include the locale too, or one locale's response answers another's cells.

**The condition is the gate, not the call**, so such a `fetch` is in scope only when its target runs a per-locale check — not when it gates on `requireActiveManager` and then reads with `overrideAccess`. The cheapest way to satisfy the rule is not to hand-roll the call: a review submitted through Payload's own document form carries the locale already (#909).

**Where the locale is required, build the URL in a pure module and return `null` without one**; `tests/unit/admin-locale-urls.spec.ts` pins each refusal. `useLocale()`'s context default is `{}`, so `code` is `string` to the compiler but can be `undefined` at runtime, and `?locale=undefined` is rewritten to the default locale by `sanitizeLocales` — the #701 403 again, silently. Refusing to build the URL turns that into a visible failure, and makes the call site testable without a browser.

⚠ **Never derive this scope by hand from `req.locale`. Call `roleScopeFromLocale`.** Written out per call site it drifts: of four hand-written copies, the fourth answered `?locale=all` with `'union'` where the rest denied it. Worse, `req.locale` is a request-supplied string and `RoleScope` has a non-locale member, so a cast lets `?locale=union` hand a manager every locale's roles at once. The helper accepts only a configured locale. Clients are unaffected — `Clients.roles` is not localized.

A custom **endpoint** does not call it directly either: `requireManagerPermission` and `requireCollectionPermission` (`@/lib/endpoints`, `docs/rules/endpoints.md`) own that call, and `tests/unit/endpoint-permission-gate.spec.ts` fails one written out under `src/collections/**` or `src/endpoints/**` (#969). A **hook** has no 403 envelope to return, so it calls `holdsCollectionPermission` (`@/plugins/access`) — one owner, two shapes.

⚠ **A collection's own `update` is wider than its role grants, so never read it to answer "may this user decide".** When the grants deny, `createAccessConfig` falls back to document-level manager access, so whoever a `manager`-shaped field names holds `update` on that row with no grant at all — right for editing the row, wrong for a privileged write taken _through_ it. Reading `user-submissions`' own `update` would make being assigned a proposal authority to publish it. `SUBMISSION_MACHINE`'s `person` (`src/collections/UserSubmissions/machine.ts`) reads the grant instead, which is what `POST :id/review` gated on before #909 deleted it.

## API client roles

The `-client` suffix disambiguates a client role from a project slug. Client roles are **not localized** — one set applies across every locale. Clients are read-only by default; two may additionally **create** `user-submissions`, with no update of any kind. The registrant confirm/deny vote that once needed an `update` grant, a uuid-scoped access branch and a field-whitelist hook is written with `overrideAccess`, and always was, so all three were removed (#723). API clients see only published documents on draft-enabled collections **and globals**.

⚠ **"and globals" is load-bearing, and was false until it was fixed.** The published-only clause asks `entityHasDrafts` whether the entity carries drafts, and that used to resolve the slug through the collections map alone — which a global is not in — so an ordinary client API key plus `?draft=true` read unpublished copy out of all three translations globals with no live-preview credential at all. `globals-client-reads.int.spec.ts` reproduces the leak.

⚠ **The three translations globals skip that clause on purpose** (`custom.resolvesPublishState`). It answers `{}` for a locale nobody published, before any hook runs, and such a locale still has machine text to serve. Their read hook rebuilds every answer but a manager's or the server's own from published layers instead, and gives a read naming no single locale no copy at all (`src/lib/translations/AGENTS.md`). `translations-resolve.int.spec.ts` holds that neither `?draft=true` nor `?locale=all` serves a draft.

## Permission flow

The numbered step comments in `permissions.ts` are the order. Four things about it are not visible from the code's shape:

- Self-access runs **last** inside `bypassPermissions`, so neither an inactive manager nor a draft client reaches it.
- Implicit read is asked first of each resolved role, and **a collection in no project fails closed** there (below).
- `translate` grants an update on **localized fields only** — it is a `PermissionLevel`, not a role.
- A bypass function returns `'allow'`, `'deny'` or `'continue'`, and `createAccessConfig` applies document-level manager access only after `hasPermission` has denied an active non-admin manager a read or update.

## Important behaviors

### Project-based implicit read

Managers and API clients both read their role's project. A collection in no project fails closed (see below).

### Which pages a client reads

A client reads only the pages **its service's configuration places**: a page that any page field
of that configuration names, or one carrying a tag listed in its **Page tags**.
`servicePagesClause` (`src/plugins/access/servicePages.ts`) ANDs that onto the published-only
clause, and `src/lib/pageServices` derives each set from the global's built config, so a page field
added there places its pages with no other change. There is no publish control on the page itself;
its sidebar says where it is available and what places it there
(`src/components/admin/PageAvailability`).

- **Each project reads its services' pages** (`PAGE_SERVICES_BY_PROJECT`): an app key reads the
  app's **and the website's**, because the app opens a page it does not carry at that page's
  `webUrl` and must still learn the address. `appUrl`, set only for a page the app places, tells
  the two apart. The website never falls back to the app, and a key in several projects reads the
  union.
- **Every surface, because it is upstream** — a populated relationship or a content-index fetch
  hands the page back as its **bare id**, which WeMeditateWeb's `partitionPublishedPages` already
  discards.
- **Fails closed.** An unconfigured configuration places nothing, so the migration that ships the
  clause seeds both configurations' Page tags.
- ⚠ **A project listing `pages` must be in `PAGE_SERVICES_BY_PROJECT`**, or its clients read every
  published page. `tests/unit/service-pages-clause.spec.ts` derives the list from `PROJECTS` and
  fails on one that is missing.
- **Keyed on the project, not on a client role**, as implicit read is, so a second key is narrowed
  with no change. **Exempt:** managers, every `overrideAccess` read, and live preview.
- ⚠ **The edge cache must purge `pages` when either configuration changes**, since a page's place
  moves with no page row written. `GLOBAL_DEPENDENT_TAGS` (`src/plugins/cache/policy.ts`) does.

### Document-level manager access

A `managers` (hasMany) or `manager` relationship to `managers` on any collection grants those managers **read and update** on its documents, with no role needed, and a self-referential `parent` field lets a document inherit managers from its ancestors. ⚠ **The field name is the whole opt-in** — `documentManagers.ts` introspects `flattenedFields` and hardcodes no slug — so adding a `parent` relationship widens who may edit the collection's descendants, as `pages` did on #1250 and `tests/int/pages-nesting.int.spec.ts` pins. Read and update only, never create or delete, and only after the query-free check has failed.

⚠ **On `regions` and `events` the listing is also the role, so writing one is a delegation.** Both fields therefore carry a field-level `access.update`: an admin, or a region manager whose own subtree holds the row; with no row to judge, whether the user owns any region at all. An event assignee is refused, so they can neither pass their event on nor disown it. Payload **strips** a field its `access.update` refuses rather than erroring, so a PATCH naming `manager` succeeds with `manager` unchanged.

**A region manager adds someone new by typing their email into either picker** (owner decision, 2026-12-02). `ManagerPicker` (`src/components/admin/ManagerPicker/`) offers "Invite …" for an address, and `POST /api/managers/invite-by-email` opens the account, gated on `mayAssignManagers`. It gates **creating** an account only: the Save that follows is what both field locks above judge and what queues the invitation, so an account nobody saves grants and sends nothing. No role holds `managers: create`, deliberately — `type` and `roles` lock `update` alone, so the grant would let a region manager create an admin. ⚠ A deactivated account is refused (409), so the deactivation stays an admin's to undo. The class import opens accounts the same way, both through `src/lib/managers/`. ⚠ `tests/unit/manager-picker-payload-seams.spec.ts` pins the Payload internals the picker stands on, so a Payload bump that moves one fails there.

`resolveManagedDocIds` — the managed-set resolution both this fallback and the region-subtree scoping below run — is memoized per request, keyed on `(collection, userId)` (#749), because Payload evaluates each access operation independently and dedups nothing between them. **It collapses the list-level resolutions only**; the single-document `update` branch routes to `userManagesDocument`, still unmemoized. Its JSDoc owns the two hazards a per-request memo opens. Read it before you widen the key.

### Region-subtree write scoping (Atlas managers)

`atlas-region-manager` is the one role granting writes on `regions` and `events`; `atlas-event-manager` grants `events` update and delete alone — `config/roles.ts`. `regionSubtreeAccess.ts` narrows every such grant to the manager's **owned-region subtree**: the regions listing them in `managers`, plus every descendant via `breadcrumbs`. An event assignee owns no region, so their whole grant narrows to the `manager == user` arm below.

- **regions** — `create` and `delete` both require the region's `parent` in the subtree: a region beneath one they own, never the region they are listed on. `update` is scoped to subtree members, and a posted empty `parent` counts as a move, refused unless the stored parent is already empty. ⚠ Access sees the raw body, and Payload reads `''`, `'none'` and `'null'` as empty only afterwards, so the test is "not an owned id", never `=== null`.
  ⚠ **What a delete may take is a hook's, and binds admins too.** Every foreign key onto `regions` is `ON DELETE SET NULL`, so a bare delete orphaned the children as parentless roots. `refuseDeleteWhileInUse` (`src/collections/Regions/hooks/`) refuses while anything in the subtree still points at it — a `managers` listing included, since a listing is the grant itself — and `deleteChildren` (`@/lib/cascadeDeletion`) then takes the descendants in the same transaction. A bulk delete commits the rows that succeeded, so a region whose cascade fails partway keeps the descendants it had already lost; Payload offers no per-row savepoint.
- **events** — scoped by `region ∈ subtree` **or** `manager == user`. `create` requires the incoming `region` in the subtree, and hard `delete` is scoped the same way. Soft-delete is an `update` to `deletedAt`, already covered.
- ⚠ **Every arm above reads a value the create carries, so a create must carry one.** `create` access lets a write with no `region` or `parent` through, because the admin asks the same question with no data at all. `requireRegion`, `requireParent` and `disableDuplicate` close that, each carrying its own ⚠ with the reason. ⚠ **`requireParent` covers the update too, binds admins, and answers the rootless create a scoped manager's `create` grant has to let through.** ⚠ **Two event writers show access no region at all**: `restoreVersion` runs update access with `{ _status }` alone and then writes the old version's region, and a proposal accept creates the event with `overrideAccess: true`. `keepRegionInSubtree` (`src/collections/Events/hooks/`) judges the region the write is about to store.
- **read** stays project-wide — only writes are subtree-scoped. ⚠ **The admin list view is narrowed anyway**: `accessPlugin` sets `admin.baseFilter` to `managedListFilter`, so a non-admin manager's index holds what they may edit rather than the whole map. It filters the list, its drawers, the link picker and a relationship inside a Lexical block, never a read. ⚠ **Only the block case can refuse a save**, because a block field validates in the normal pass and `validateFilterOptions` enforces the filter, while Lexical validates a link as `onChange`, which skips `filterOptions`.

Wired into `createAccessConfig` on an explicit slug allowlist, not field introspection, since create/delete are security-sensitive and a stray `managers` field elsewhere must not silently widen access.

⚠ **`ownedRegionFilterOptions` keeps the value a document already holds, and a document that can hold one owes it that `keepCurrent` argument.** `validateFilterOptions` re-runs on every save with no exemption for a value that did not change, so the subtree alone refused two saves a manager is entitled to make: an event assignee owns no region, and a region manager's own top region sits under a parent above their subtree. Keeping the value is not permission to move it — `scopeRegionSubtreeWrite` reads the stored row to refuse a real move at the row level, so the exemption narrows a picker and is never itself a check. A bulk update has no one stored row, so it keeps the strict test.

### Which submissions a manager sees

The `user-submissions` grant both Atlas roles carry is collection-wide, and the collection holds four intakes in one table, so `managerSubmissionScope` (`accessConfigs.ts`) narrows it per row: the contact rows whose form names them as recipient, plus the proposals they are the reviewer of. The two roles differ only over that second clause, and someone who is both reads the union. Registrations and subscriptions appear for nobody but an admin.

⚠ **The subtree clause has to reach past `region`**, because a proposal for a city the atlas does not hold yet has none, and `deliverProposal` mails its state or country manager. `routingRegion` — the deepest level intake matched, written once at create — is that reach, and an owned subtree is closed downwards, so matching it answers exactly what `submissionRoutingRegionId`'s `??` chain would. ⚠ **It is an indexed relationship column, and must stay one.** These facts lived in a JSON column until #1068, and `createJSONQuery` inlines one OR'd sibling per value — so a country manager owning ~1,000 regions sent ~3,000 unindexable predicates and the read degraded to a seq scan.

### Locale-scoped write scoping (per-locale editors, #980)

A meditation **is** one language — its hidden `locale` select — but `meditations-editor` is granted per locale and the grant it carries names none, so the collection-wide grant let a French or Czech editor open an English meditation by its URL and rewrite it for every English listener. `scopeLocaleWrite` (`localeScopedWrites.ts`) narrows a non-admin manager's write to the locale `hasPermission` evaluated their role in — the language this request's roles came from, never the language the document claims.

⚠ **A top-level field named `locale` IS the document's own language, and its presence is the whole opt-in.** No collection declares anything, wires a hook, or writes an access rule: `isLocaleScopedCollection` asks `flattenedFields` whether the column is there. ⚠ **Never give it the raw `fields`.** Sanitization splices every container that adds no path of its own into the top level, so a raw walk has to reproduce that rule to agree with a query — and reproducing it once missed an unnamed group, which reopened the `duplicate` bypass.

⚠ **So the name is a commitment: never spell a column `locale` unless it is the document's own language.** A column meaning anything else takes a name of its own, or it silently acquires this scope the day its collection takes a write grant — `Clients.language` and `imports.uploadLocale` were both spelled `locale` and were renamed for exactly that reason (#912). `Lectures.subtitles[].locale` needs no rename: it is a row key inside an array, which no top-level rule reaches. Unlike the region-subtree allowlist above, there is no list in the code to keep.

A new column would take the scope silently, so the invariant is asserted rather than trusted: `tests/int/role-based-access.int.spec.ts` names every collection carrying a queryable top-level `locale`, so a second one reds the suite until someone confirms the column really is a language.

- **update** (and `delete`, which no role grants today) → a `Where` on the scope locale. A single-document update that does not match answers **403 Forbidden**, because `updateByID` reports a `Where` policy that matched nothing as a refusal rather than a 404.
- **create** → a boolean, because `executeAccess` reads a `Where` as a grant and an object there would allow every language. An absent `locale` is allowed: the field pass that fills it has not run yet, and the admin asks this question with no data at all.

⚠ **A create can state its language or have it filled, and only the first is answerable here.** `access.create` runs before the field pass, so an absent `locale` has to pass — and `duplicate` sends an **empty `data`** and then clones the _source document's_ locale rather than taking the default, because `getFallbackValue` prefers `siblingDoc` over `defaultValue`. Unguarded, a French editor could duplicate an English meditation into a catalogue only an admin can then edit. `restrictCreateToRequestLocale`, the `beforeValidate` hook `accessPlugin` attaches wherever the column exists, refuses that at the first point the language is known, and is the complete rule. The `create` arm above is kept because scoping `update` and `delete` but not `create` would read as an oversight.

- **read** is untouched. `filterMeditationsByLocale` already scopes `find` and `count` and deliberately skips writes.
- **Version history follows on its own.** `withDerivedGrants` derives `readVersions` from `update` and translates the clause onto `version.locale`.
- **Narrators are shared**, so `meditations-editor` keeps its unscoped `narrators` grant.

⚠ **A `Where` reaches only the operations Payload itself combines it into, so a custom endpoint owes the comparison.** `POST /api/meditations/:id/transcribe` gates on `meditations: update` and then works with `overrideAccess`, so the grant this section narrows everywhere else stayed collection-wide at that one door, and a `fr`-only editor could delete an `en` meditation's transcript and buy a new paid run. It calls `isOutsideWritableLocale` on the row's own `locale`, and the Transcript tab hides its button on the same condition, because a control that can only answer 403 is what the access layer avoided for Save. **Any future endpoint that reads a locale-scoped collection with `overrideAccess` after a permission gate owes the same call.**

⚠ **"Locale-scoped" means a top-level `locale` column, and most collections have none** — so that rule does not reach every endpoint that gates then overrides. `POST /api/files/:id/transcribe` (#1016) is the worked counter-example: neither collection it touches carries the column, so there is no row language to compare, and a file's language is its own `spokenLanguage` rather than the admin locale's. Check for the column first: calling `isOutsideWritableLocale` on a collection without one compares against `undefined` and narrows nothing, which reads as a guard and is not one.

A bilingual editor is therefore bound to the admin locale they are working in. Admins are unaffected — the admin bypass answers before any of this.

### Derived grants: one pass, one table (#719, #748)

Two access keys are **derived from `update`**, because both are edit authority wearing another name: `readVersions` (#719) and `unlock` (#748). Each shipped by going **unwritten**, and Payload's default for an unset key is the permissive one — so every draft on every draft-enabled collection and global was readable by any published client key, and any client key could clear a locked manager's lockout. `withDerivedGrants(access, keys)` writes both in one pass, and `DERIVED_GRANTS` in `accessConfigs.ts` is the table of what differs.

They are one function because they share one failure, one guard, and one hazard. Two copies of that drift: a fix to one is a fix somebody must remember to port.

⚠ **A `Where` from `update` must be translated before it reaches a versions query.** `update` returns a query over _documents_, and every versions operation combines the result straight into a query over the _versions_ collection, where a document's fields sit under `version.` and its id is `parent`. `appendVersionToQueryKey` (exported by `payload`) is the mapping. Skip it and an id clause matches version _rows_ by their own primary key — a wrong answer that still returns documents. `unlock` queries the **auth collection itself**, so its `Where` passes through untranslated; that difference is the whole `DERIVED_GRANTS` table.

⚠ **Both derivations fail closed when there is no `update` to delegate to.** They write `() => false` rather than returning the config untouched, because an unset key is the permissive one. The branch is unreachable through `accessPlugin` today, so `tests/unit/access-derived-grants.spec.ts` reaches it directly.

⚠ **`args.id` is dropped before delegating, and must be.** `findVersionByID` calls access with the _version row's_ primary key, not the document's — two independent sequences that happen to overlap — so forwarded to `update` every id-sensitive branch answers about the wrong document. Dropping it makes `update` answer at the list level, which `findVersionByID` then ANDs with the row's own id itself. `unlockOperation` passes no `id` today; dropping it keeps that true if a future Payload passes one.

⚠ **`unlock` is now unreachable on both auth collections, and the grant still has to be right.** `managers` sets `disableLocalStrategy` (#840) and `clients` always did, so Payload's `unlock` operation answers `Forbidden` before access control runs. The derivation is asserted by `tests/unit/access-derived-grants.spec.ts` rather than against a locked account, and it is kept because Payload refilling an unwritten key is a property of every derived key, not of lockouts.

⚠ **Nothing else needs that grant.** A lockout expires by itself, and a successful login calls `resetLoginAttempts` with no access check, so `unlock` is only the administrative shortcut that clears one early.

It wraps the **merged** access config in `accessPlugin.ts`, after a collection's or global's own `access` is spread in — **not inside `createAccessConfig`**, which is the obvious-looking home and the wrong one. `createAccessConfig` runs _before_ those overrides, so a grant derived there binds to an `update` the override then replaces, silently and in the permissive direction whenever the override is the narrower function. A global has no `unlock`, so the globals call site asks for one key.

**The admin UI follows both.** A read-only manager no longer sees the History tab, and a non-admin manager no longer sees the Force unlock button, because `/api/access` computes each from these same functions — the intended behaviour change, not a regression. Live preview is untouched, reading drafts through `find`/`findByID` with `draft: true` rather than through a versions operation. Document locking is unrelated: `payload-locked-documents` has its own access config and never reads `access.unlock`.

### The one key still unwritten: `admin`

The plugin writes every access key but `admin`, and `admin` does **not** belong in the table above:

- **No client key reaches it.** `canAccessAdmin` reads `access.admin` on `config.admin.user`'s collection alone, and a `clients` key is refused by slug before any access function runs.
- **`update` is not its authority.** It answers "may this person open the admin panel", not "may they edit this record", and deriving it from `update` on `managers` would lock every non-admin manager out of the panel, since no role grants `update` there.
- **Its fallback is not the same fallback.** Unset, `canAccessAdmin` grants any user of the admin collection — narrower than the default above, and changing it is a UI-access decision.

The gap worth naming: an **inactive** manager still loads the admin shell, then finds every collection denied. That is its own ticket, not a derived grant.

⚠ **And `canAccessAdmin` does not govern every admin route on its own.** Payload skips its auth redirect for any custom view declaring a `path`, so such a view consults the key itself or not at all — see "A custom view that declares a `path` owes its own auth gate" in `docs/rules/admin-ui.md` (#1030).

### Self-access

A user can always read their own document in their auth collection. **Update is for `managers` alone** (#827): a manager row is a person's profile, with `type` and `roles` carrying admin-only field locks for the parts that are not theirs. A `clients` row is operator configuration end to end, so the grant is withdrawn whole rather than locked field by field, and the next field added to `Clients` is closed by default.

⚠ **Read is what boots the atlas widget**, over `GET /api/clients/me`, and nothing else answers it. Narrowing the update half is safe only because no `clients` write depends on the client's own grant: every `payload.update({ collection: 'clients' })` runs with `overrideAccess: true` or in a job with no user, `POST /api/clients/report` writes through the pg pool, and `disableLocalStrategy: true` means no login, logout or refresh writes the row either.

Withdrawing the bypass is the whole close: no client role names `clients` at all, so the role table has nothing to fall back to.

⚠ **Spelled as an allowlist** — `user.collection === 'managers'`, the same polarity as `managersOnlyFieldAccess` and for the same reason. A third auth collection then arrives with no self-update rather than inheriting it.

### A collection in no project fails closed

Implicit read asks one question: does the role's project name this collection? `isImplicitlyReadable` (`config/projects.ts`) is that test. A collection in no project is therefore reachable by an explicit `read` grant, the admin bypass, or self-access, and nothing else — each one held there for a reason its docblock names. A new collection starts closed; putting one in a project is what opens it.

⚠ **Closed by default, because an opt-out list fails open on the next collection.**

⚠ **Admin-nav visibility is a separate rule** and keeps "no project means everywhere" (`isCollectionVisibleInProject`): it decides where a collection is listed, never who reads it.

⚠ **`users` holds Atlas registrants' names and emails, and no role holds an explicit grant** (#723): shared read handed every published API key, the Atlas widget's browser key included, the whole roster. The Atlas manager role carried one until registrations moved to `user-submissions`; the relations left are record-keeping — `Events.submitter` and `UserSubmissions.user` — and render a bare id for a manager, the same accepted cost `web-translator` pays on `managers`.

⚠ **`managers` left the shared rule because "no project" was reading as shared** (#821): every published API key, the Atlas widget's browser key included, read every manager's name and email. **No client role gets a grant back**, and `atlas-region-manager` holds the only manager one, because it picks on `Events.manager` and `Regions.managers`. A role without it renders a raw id, the accepted cost.

⚠ **That one grant is collection-wide, and narrowed field by field instead** (#908). A picker exists to list _other_ managers, so the `Where` cannot be self-scoped — and unnarrowed it handed every Atlas region manager every manager's phone number, messaging handles and verbatim legacy import row. `lockManagerFieldReads` (`src/collections/Managers/access.ts`) gives every field a `read` lock bar `MANAGER_PUBLIC_FIELDS`, and the sweep in `tests/int/managers-access.int.spec.ts` keeps that allowlist the whole story. **Evaluated, not counted** — `read: () => true` carries a lock and leaks anyway, and so did the base `_verified` field's default.

⚠ **`clients` left it because the same default exposed every service's credentials** (#822): a published key read every other service's decrypted `apiKey`, origin allowlist and usage counters. A service's own listed managers still reach it, through the document-manager path in `accessConfigs.ts`.

⚠ **`imports` sits in no project because a class import is kept for the retention window** (#907): its skipped rows carry contact names, phone numbers and email addresses. The collection declares its own `access` block (`src/plugins/eventImport/importCollection.ts`), and `atlas-region-manager` holds `imports: create`, which is also what keeps the collection's admin pages visible to them.

⚠ **Keeping a collection out of every project reaches a relationship to it. It does not reach a copy of it.** Every `relationTo: 'managers'` field is covered and needs no lock of its own, because populate falls back to the bare id once the related read is refused. A field storing a manager's name or address _as a value_ needs a field lock instead — the next section.

⚠ **And a field lock reaches no read that passes `overrideAccess: true`, so a projection built from one owes a `select`.** `UserSubmissions.previewEvent` and `proposedChanges` resolve the assigned manager that way, and both are readable by every manager — so unselected, that handed a colleague's whole row over through a copy, the same exposure #908 closes one collection away. `user-submissions-review-lifecycle.int.spec.ts` asserts the projected shape **exactly**, so a column added to `Managers` cannot ride along. **Whenever you resolve a restricted row with `overrideAccess: true` into something another role reads, select the columns you render.**

⚠ **And nowhere else — a `select` added to a read whose own gate reads the row fails open.** Four reads here are correct precisely because they are unselected: `verify.ts` and `eventImport/task.ts` both refuse a deactivated manager on `manager.type`, so narrowing either would make every revoked verification link work again, and `syncVerificationOnSave` plus `SendDigests` read `notificationPreferences` — the silent fallback recorded below. The rule is about a row that is **copied into a surface**, never about one a gate interrogates and discards.

⚠ **It does not cover the caller's own row.** Self-access read answers before the check, so a published client still reads its whole `clients` document over `GET /api/clients/me` — deliberately, because the atlas widget suspends on that read at every boot. Keeping `clients` out of every project stops a key reading _other_ services (#822); the field lock below keeps `apiKey` out of its own answer.

⚠ **A collection's own `access` block outranks all of this**, because `accessPlugin` spreads it over the generated config so a deliberate override is never clobbered. A plugin-created collection can therefore arrive with an `access` nobody here chose: the form-builder's submissions collection ships a read granting every authenticated user, API clients included, which `src/plugins/formBuilder` clears for that reason. **Leaving a collection out of every project proves nothing on its own** — assert it by reading rows back through `overrideAccess: false`, as `tests/int/user-submissions-access.int.spec.ts` does. Asserting `hasPermission` alone would have passed while the hole was open.

### Payload's own `payload-*` entities

⚠ **`accessPlugin` never sees them.** `sanitizeConfig` appends them after every plugin has run, and their defaults have been permissive enough for a published client key to queue or rewrite jobs, call `/api/payload-jobs/run`, overwrite the job-stats global, create locks, and PATCH another user's preference row into its own. Payload has since narrowed several to `config.admin.user`, which still admits every manager, an inactive one included, so the override below stays.

`restrictPayloadSystemEntities` (`systemEntities.ts`) sets their access on the **sanitized** config, so every `buildConfig` call site applies it. ⚠ Nothing enforces that coupling but prose, so count the call sites when you add one. Not `onInit`: dev hot reload swaps in a freshly sanitized config without re-running it.

In-app job callers leave `overrideAccess` at its default `true`, so none reaches `jobs.access`. `tests/int/payload-system-access.int.spec.ts` sweeps every `payload-*` entity's access for a client key.

### A field lock, for a collection a client reaches

Project membership is collection-wide, and sometimes only one field must be hidden from a client — on a collection the client legitimately reads, or on the one row restriction never covers, its own. `managersOnlyFieldAccess` (`@/plugins/access`) is that lock, read and write alike. ⚠ **It is spelled as an allowlist** — `req.user?.collection === 'managers'` — so it denies an anonymous caller and any future auth collection, not only `clients`.

It is deliberately **wider** than `adminOnlyFieldAccess`: a client's own managers must be able to configure their service, and document-level manager access already decides which clients each manager sees. The fields carrying it:

- ⚠ `Clients.apiKey` — the base auth field, once decrypted on every read, so without the lock `GET /api/clients/me` handed a browser-shipped key its own plaintext credential (#822). Payload now strips a stored key from **every** read itself, so the lock is the last gate on the reveal endpoint, and the whole gate on a client choosing its own key. Declare it at the **top level** of `Clients.fields`: `mergeBaseFields` matches by name only at the level it is handed, so a copy nested in a tab sanitizes to two `apiKey` fields instead of one.
- `Clients.mailingList` — the same self-read would otherwise hand a service's own key its provider secret (`docs/rules/clients.md`).
- `Clients.mailingList.apiKey` — `read: () => false` **on top of** that group lock, from `secretField()`. The group lock is about who may read the configuration; this one says nobody reads the credential, through any caller, so `overrideAccess: true` at delivery is the only path to the plaintext (`docs/rules/clients.md`).
- `Forms.client` and `Forms.recipient` — `forms` keeps the form-builder plugin's `read: () => true`, which outranks the generated access config, and populating either hands over a plaintext `apiKey` or a manager row (#821, #822). Both stay: they are the half that survives if either collection is ever unrestricted.

⚠ **Reach for a field lock, not project membership, whenever personal data is denormalized rather than related.** `Events.activityLog` records the address each reminder went to, so the lock lives in the `logField` factory (`src/fields/logField.ts`) and every consumer inherits it. That default keeps the log from clients only; `Events.activityLog` narrows `read` further through the factory's `read` option (`eventContactsFieldAccess`, below). The sibling `Events.contactEmail` deliberately has no lock: that one is the address a seeker is meant to write to. `legacyData` is the second factory lock of this shape, in `legacyMigrationFields()` (`src/fields/legacyFields.ts`, #1231).

⚠ **A field `afterRead` hook is not a field lock, and neither is a substitute for an empty column.** A lock removes a path from a client's `where` too — `hasReadAccessToQueryPath` resolves the field's own `read` — but a hook that nulls the value leaves the path queryable, and nothing bounds a client's `where`. The three `Events.contact*` columns are emptied on save for that reason, not only withheld on read (`src/collections/Events/hooks/withholdContact.ts`).

⚠ **A locked field still appears in `payload-types.ts`.** The lock strips the value at runtime, not the shape from the generated type.

⚠ **A denied `array` comes back as `[]`, not absent.** Access control deletes the key and the array branch then re-assigns an empty array, so a spec asserts the emptiness — `toBeUndefined()` fails against a correct implementation.

#### `selfOrAdminFieldAccess` — the other question a field lock can ask

`managersOnlyFieldAccess` asks which collection the caller comes from. `selfOrAdminFieldAccess` (`@/plugins/access`) asks whether the caller **is** the row, and admits admins. It is what narrows `atlas-region-manager`'s collection-wide `managers: read` to the picker's title (#908), and it is spelled as the same allowlist, so a third auth collection arrives denied.

⚠ **The row id arrives under two names, and a lock that reads only one hides the holder's own inputs.** The predicate resolves `id ?? doc.id`; its JSDoc carries which read supplies which name, and why a create and the collection-level `/api/access` both read as admin-only.

⚠ **A field appended after the collection's own locker runs needs its own lock.** `loginPlugin` appends its columns to `Managers` after `lockManagerFieldReads` has mapped the fields, so each carries `read: selfOrAdminFieldAccess` where it is declared. `email` and `_verified` go the other way: they are base auth fields merged in at sanitize, so `Managers` declares each one bare at the **top level** for `mergeBaseFields` to merge the lock onto — a copy nested in a tab appends a second field instead.

⚠ **A field lock only covers a read that checks access, and not every self-read does.** `POST /api/clients/refresh-token` handed a browser-shipped key its own decrypted `apiKey` and its `mailingList` provider secret, with both locks in place (#822). `stripLockedFieldsOnSelfRead`, the `afterRead` hook `accessPlugin` attaches to every auth collection, closes it, and its JSDoc carries why the hole is Payload's auth operations rather than anything about `clients`. **When you lock a field on an auth collection, lock it and then check what else re-reads the row.**

⚠ **That hook's own-row test is required, not a tidy-up.** Without it a stripped `notificationPreferences` silently moved an event's `nextCheckAt` from 30 days to 90 (#908). It leaves the hook live for every field an auth collection locks against its own holder — `stripLockedFieldsOnSelfRead` reads that set off `flattenedFields`, so no list here can go stale. Its JSDoc carries the first such case and the residual the test leaves.

#### Contacting another manager — one gate, read past the locks

The locks leave a region manager with names alone, and they still have to follow up with the people their region names. So the contact details come back through a surface that checks its own gate and then reads with `overrideAccess: true` — never by widening a field lock per reader (#908, which first tried that and found it needed a projection per JSON entry and a doc-less refusal per lock).

Two surfaces show them, each judging the place, never the person shown:

- **The manager contacts table** (`src/components/admin/ManagerContacts/`) is the `Description` of any field that names managers — `Regions.managers`, `Events.manager` and `Clients.managers` today — with an empty `afterInput` so it re-renders after a save. **Whoever may change the field may see whom it names** (owner decision, 2026-12-18): `docAccessOperation` judges the stored row with the collection's and the field's own update rules, so a collection gets the table with no list to join. An event's own manager, who may not reassign it, therefore no longer sees their own row. ⚠ It reads the stored row by the id it is handed, never the form `data` a form-state request can carry. Its manager read is projected, under the rule above. The picker's unsaved changes are drawn over it in the browser (`LiveManagerContacts`), showing for an invite only the address the reader typed — so an unsaved row discloses nothing the server did not already show them.
- **`Events.activityLog`**, through `eventContactsFieldAccess` and `mayReadManagerContacts(req, { region, manager })` (`regionSubtreeAccess.ts`): an admin, the event's own manager, or an active manager whose owned subtree holds the region, on the row in hand. ⚠ With no row — a `where`, a `sort`, `/api/access` — it answers for admins alone, and a read that selects the log without `region` and `manager` is refused rather than re-read. `UserSubmissions.previewEvent` loads its target with `select: { activityLog: false }`, since a proposal reaches the managers of the region it proposes, who need not be the event's. `user-submissions.activityLog` keeps the factory default, because `managerSubmissionScope` already admits exactly these managers.

⚠ **One surface deliberately reads past that gate** (Anton, 2026-11-12, #1140). A class manager may not create an event, so their start page offers the managers of the regions above their own events (`src/components/admin/Dashboard/AtlasManager/regionContacts.ts`) — every one of whom `mayReadManagerContacts` refuses them, since they own no region. What stands in for it is the caller's own `manager` listings: the loader takes no region and no manager from the request, and its read is projected. **So the gate above is not the whole story — check this surface too when you widen or narrow it.**

⚠ **Accepted gap (Ardnived, 2026-10-30): an assignment the reader made counts.** The pickers do not limit their picks, since listing every manager by name is what the grant is for, so a region manager can name anyone on an event or region inside their subtree and then read that person's email in the table. It is far narrower than every region manager reading every manager, which is where #908 started.

`lastLoginAt` is what the table's last column reads. `createSession` stamps it, the one place a session is minted; `update: () => false` keeps it the system's.

Both public intakes' POSTs are `x-internal` because neither collection sits in a project. A collection that should be visible in `/api/docs` is added to a project's `collections` instead (`docs/rules/openapi.md`).

### A child row whose parent's state no `Where` can reach

The published-only clause and Payload's trash filter are both **per collection**, so a child
carrying neither answers for a parent that refuses to be read at all — which handed every client
key a draft meditation's full spoken text and the R2 key it plays from (#968). The fix was a
`Where` over the parent relationship, spelled against the relationship rather than a resolved id
list because the same clause is combined into the join query (`sanitizeJoinQuery`), where an id
list would cost a second round trip on every parent row.

⚠ **That fix is unavailable once the parent is polymorphic.** Payload throws
`APIError('Not supported')` below a `relationTo` array's own `relationTo` and `value`, so a
polymorphic parent's `_status` cannot be written in any form. `transcripts` is that case (#1043),
so there the narrowing is gone and nothing replaced it (#1075): a client whose project names the
collection reads every row, a draft or trashed meditation's included.

⚠ **That reopens #968 deliberately, and it is wider than the cues.** The row also carries
`audioFilename`, which `getR2Url` turns into a **public, unsigned** delivery URL, so the exposure
is the recording of an unpublished meditation and not only its text. The owner priced both on
#1075: a transcript holds no personal data, and a client reading one is one that reads the
recording. **Say which of the two a later reader is relying on** — "already reads the recording"
is true of a published meditation and not of a draft.

**A later child row in this shape owes the same judgement, not the same answer.** The two narrower
homes both cost something: a client-key refusal puts "who may read this" in a second place, and a
per-role grant leaves a silently broken admin tab for the next role nobody lists.

## Adding a new role

1. Add it to the `ROLES` constant in `src/plugins/access/config/roles.ts`.

Lookup tables compute automatically. No manual update is needed.

2. Run `pnpm generate:types` to regenerate `RoleSlug`.
3. List it in `Managers.roles`' `getRoleOptions([...])` — unless it declares `virtual: { join: '<joinField>' }`, which `getRoleOptions` refuses. That join name is the whole declaration — `virtualRoles` grants the role whenever the join's `docs` are non-empty, so there is no predicate to write. What a virtual role owes instead is a reason the join cannot go stale.
4. Add tests in `tests/int/role-based-access.int.spec.ts`.
