import type { JSONSchema4 } from 'json-schema'
import type { CollectionConfig, Condition, Field, FieldAccess, PayloadRequest, Tab } from 'payload'

import { z } from 'zod'

import { colorField, legacyMigrationFields, secretField } from '@/fields'
import { jsonField } from '@/fields/jsonField'
import { previewTargetField } from '@/fields/previewTargetField'
import { secretFieldEndpoints } from '@/fields/secretField/endpoints'
import { ATLAS_THEMES } from '@/lib/atlas/theme'
import { ATLAS_DEFAULT_COLORS, BRAND_COLOR_LABELS } from '@/lib/clients/appearance'
import {
  CANONICAL_DOMAIN_PATTERN,
  normalizeCanonicalDomain,
  ROUTING_MODES,
} from '@/lib/clients/canonical'
import { embedMetadataJsonSchema, parseMountKey } from '@/lib/clients/embedMetadata'
import type { SiteFields } from '@/lib/clients/site'
import { EMBED_HEIGHTS, primaryPageUrl, SITE_TRACKS } from '@/lib/clients/site'
import {
  SEO_CHECK_IDS,
  SEO_CHECK_STATUSES,
  VERIFICATION_FAILURE_REASONS,
  VERIFICATION_INCONCLUSIVE_REASONS,
} from '@/lib/clients/verification'
import { serverEnv } from '@/lib/env'
import { livePreviewUrl } from '@/lib/livePreview/url'
import { getLanguageOptions } from '@/lib/locales'
import type { MailingListProvider } from '@/lib/mailingList/types'
import { MAILING_LIST_PROVIDER_LABELS, MAILING_LIST_PROVIDERS } from '@/lib/mailingList/types'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'
import {
  adminOnlyFieldAccess,
  getRoleOptions,
  isAdminManager,
  managersOnlyFieldAccess,
} from '@/plugins/access'
import { USER_EMAIL_FROM } from '@/plugins/email/senders'
import { abuseScoreSchema, calculateAbuseScore } from '@/plugins/usage'

import { atlasWrites, isAtlasClient } from './access'
import { atlasPreviewTarget } from './atlasPreviewTarget'
import { clientEmailPreview } from './endpoints/emailPreview'
import { forgetMapPage } from './endpoints/forgetPage'
import { clientEmbedReport } from './endpoints/report'
import { verifyEmbedOnDemand } from './endpoints/verifyEmbed'
import { ensureClientId } from './hooks/ensureClientId'
import { validateCanonicalOwnership } from './hooks/validateCanonicalOwnership'
import {
  CREDENTIAL_KEYS,
  validateMailingList,
  verifyMailingListKey,
} from './hooks/validateMailingList'

/**
 * The bare-host rule the admin field used to enforce with
 * `canonicalDomainValidate`. It lives on the schema because the host is now
 * job-written rather than typed — the guard belongs where the write happens.
 */
const domainSchema: JSONSchema4 = {
  type: 'string',
  pattern: CANONICAL_DOMAIN_PATTERN.source,
  minLength: 1,
}

/**
 * What the checks store about **one** map page, the service's atlas address
 * included (sydevs/SahajAtlasWeb#667). `ClientMapPageRecord` generates from this and
 * Payload compiles it to a write validator, and the aliases in
 * `@/lib/clients/verification` derive from that type, so this shape is their one source (#671).
 */
const mapPageRecordSchema: JSONSchema4 = {
  // Raw JSON Schema, not Zod: the shape is assembled as data, three of its properties
  // `enum`s spliced from that module's exported const arrays.
  // ⚠ **`title` is what names the generated interface**, since this schema sits under
  // `additionalProperties` rather than at a field of its own.
  title: 'ClientMapPageRecord',
  type: 'object',
  additionalProperties: false,
  required: ['verified', 'failureCount', 'attempts'],
  properties: {
    verified: {
      type: ['object', 'null'],
      additionalProperties: false,
      required: ['domain', 'mount', 'at'],
      properties: {
        domain: domainSchema,
        mount: { type: 'string' },
        // Optional only so a page migrated out of the old split storage, whose
        // row never recorded one, stays saveable (#1396).
        widgetVersion: { type: 'number' },
        at: { type: 'string' },
        // The element's box while the widget reported it too small to browse in
        // (#1264). Written only then, so its presence is the verdict. Optional
        // for the reason `routingProbe` below is.
        tooSmall: {
          type: 'object',
          additionalProperties: false,
          required: ['width', 'height'],
          properties: { width: { type: 'number' }, height: { type: 'number' } },
        },
        // What the page's own marker said about it (sydevs/SahajAtlasWeb#667): its language,
        // its path router's base and its script's home view. Optional, as `tooSmall` is.
        locale: { type: 'string' },
        base: { type: ['string', 'null'] },
        home: { type: ['string', 'null'] },
      },
    },
    failureCount: { type: 'number', minimum: 0 },
    // When the misses released the region (#1055), so the open-items row can say
    // so: `owned` alone cannot tell a released site from one that never owned.
    // Optional for the reason `routingProbe` is, below; a success clears it.
    releasedAt: { type: 'string' },
    // Optional, and outside `required` above, because this object is closed and
    // Payload validates it on *every* save of the document: a required key here
    // would strand every row written before #644. Its own inner shape is closed,
    // since `nextRoutingProbeState` is its only writer.
    routingProbe: {
      type: 'object',
      additionalProperties: false,
      required: ['at', 'verdict', 'failedAttempts'],
      properties: {
        at: { type: 'string' },
        verdict: { enum: [...ROUTING_MODES] },
        failedAttempts: { type: 'number', minimum: 0 },
      },
    },
    // Optional for the reason `routingProbe` is, and closed inside, since
    // `nextSeoCheckState` is its only writer (#1055).
    //
    // ⚠ The post-install SEO checks are a **warning channel**: a wrong `<head>`
    // field on a present, publishing embed. Nothing here reaches `failureCount`.
    seo: {
      type: 'object',
      additionalProperties: false,
      required: ['at', 'results'],
      properties: {
        at: { type: 'string' },
        results: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['route', 'check', 'status'],
            properties: {
              route: { type: 'string' },
              check: { enum: [...SEO_CHECK_IDS] },
              status: { enum: [...SEO_CHECK_STATUSES] },
              detail: { type: 'string' },
            },
          },
        },
      },
    },
    attempts: {
      type: 'array',
      // Deliberately no `maxItems`: json-schema-to-typescript renders a bounded
      // array as an exploded tuple union (one variant per length), which adds
      // ~200 lines to payload-types.ts for no safety we don't already have.
      // `nextVerificationState` is what trims the ring.
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['at', 'status'],
        properties: {
          at: { type: 'string' },
          status: { enum: ['verified', 'failed', 'inconclusive'] },
          reason: {
            enum: [...VERIFICATION_FAILURE_REASONS, ...VERIFICATION_INCONCLUSIVE_REASONS],
          },
        },
      },
    },
  },
}

/**
 * A row's `site` group: from the read itself when its `select` carried it, else one
 * memoized read by id — the widget selects `allowedDomains` and `canonical`, never
 * `site`. Read without `req`: an afterRead also runs on a write's response, and a
 * nested read joining that transaction rolls the write back (`src/collections/AGENTS.md`).
 */
async function siteOf(req: PayloadRequest, data: unknown): Promise<SiteFields | null> {
  const row = data as { id?: unknown; site?: SiteFields | null } | null | undefined
  // ⚠ An unselected group arrives as `{}`, not `undefined`, so "the read carried
  // it" is a key being present, not the group.
  const carried = row?.site && (row.site.domain !== undefined || row.site.page !== undefined)
  if (carried || row?.site === null) return row?.site ?? null
  const id = row?.id
  if (typeof id !== 'number') return null
  return memoizeOnRequest(req, `clients:site:${id}`, async () => {
    const doc = await req.payload.findByID({
      collection: 'clients',
      id,
      depth: 0,
      select: { site: true },
      overrideAccess: true,
      disableErrors: true,
    })
    return (doc as { site?: SiteFields | null } | null)?.site ?? null
  })
}

/** `site.domain` is one bare host — no scheme, path, port or wildcard. */
const siteDomainValidate = (value: string | null | undefined) =>
  !value || normalizeCanonicalDomain(value) === value
    ? true
    : 'A domain is a bare host, such as sahajayoga.ca.'

/**
 * Shows the Config and Usage tabs, and the System section, to admins alone.
 * ⚠ **A false condition also skips server-side validation**, so a write with no user (a job, a
 * seed) must pass, or no `required` and no JSON Schema check there runs for it. The fields' own
 * write locks (`lockTabs`, `adminWrites`) make a manager's skip safe.
 */
const adminsOnly: Condition = (_data, _siblingData, { user }) => !user || isAdminManager(user)

/**
 * Every data field of a conditional tab, write-locked to whoever the tab is shown
 * to. ⚠ **The lock is what makes the condition's skipped validation safe** — a
 * false condition runs no `required` and no `validate` — so a field added to such
 * a tab later cannot ship writable and unvalidated. It ANDs with its own write rule.
 */
function lockTabs(tabs: Tab[]): Tab[] {
  const and = (own: FieldAccess | undefined, rule: FieldAccess): FieldAccess =>
    own ? async (args) => (await own(args)) && (await rule(args)) : rule
  const lock =
    (rule: FieldAccess) =>
    (field: Field): Field => {
      if (field.type === 'ui') return field
      const locked = (
        'name' in field
          ? {
              ...field,
              access: {
                ...field.access,
                create: and(field.access?.create, rule),
                update: and(field.access?.update, rule),
              },
            }
          : field
      ) as Field
      return 'fields' in locked
        ? ({ ...locked, fields: locked.fields.map(lock(rule)) } as Field)
        : locked
    }
  return tabs.map((tab) => {
    if (!tab.admin?.condition) return tab
    const rule = TAB_WRITE_RULES.get(tab.admin.condition)
    // ⚠ A rule is matched by the condition's own function reference, so a tab whose
    // condition is written inline matches nothing. Throwing at config build is the only
    // signal there is: the tab looks correct either way, and would ship unlocked.
    if (!rule) {
      const name = 'name' in tab ? tab.name : JSON.stringify(tab.label)
      throw new Error(
        `Clients tab ${name} has an admin.condition that TAB_WRITE_RULES does not name. ` +
          'Register the condition with the write rule it implies, or move the condition to a named one.',
      )
    }
    return { ...tab, fields: tab.fields.map(lock(rule)) }
  })
}

/** A read-only usage counter, which the usage plugin writes with raw SQL. */
const usageCounter = (name: string, type: 'number' | 'date', description: string): Field =>
  type === 'number'
    ? { name, type, defaultValue: 0, admin: { readOnly: true, description } }
    : { name, type, admin: { readOnly: true, description } }

/** The System section's write rule: an admin's, as the condition hiding it says (`adminsOnly`). */
const adminWrites = { create: adminOnlyFieldAccess, update: adminOnlyFieldAccess }

/** Each conditional tab's write rule, keyed on the condition that hides it (`lockTabs`). */
const TAB_WRITE_RULES = new Map<Condition, FieldAccess>([
  [adminsOnly, adminOnlyFieldAccess],
  [isAtlasClient, atlasWrites],
])

/** A list exists once a provider is chosen; clearing the provider switches it off. */
const hasMailingList = (data: { mailingList?: { provider?: string | null } | null }): boolean =>
  Boolean(data?.mailingList?.provider)

/**
 * A record rather than a provider comparison inside each `admin.condition`: with
 * `Condition`'s `data` untyped, a mistyped provider literal compiles, reads false, and
 * hides the field — and with it the `required` gated on the same condition — so the
 * row saves with no credential. Keyed on the union, so a fifth provider must answer.
 */
const PROVIDER_FIELDS: Record<
  MailingListProvider,
  { clientId: boolean; doubleOptIn: boolean; doiFlowId: boolean }
> = {
  mailchimp: { clientId: false, doubleOptIn: true, doiFlowId: false },
  brevo: { clientId: false, doubleOptIn: false, doiFlowId: false },
  klaviyo: { clientId: false, doubleOptIn: false, doiFlowId: false },
  cleverreach: { clientId: true, doubleOptIn: true, doiFlowId: true },
}

/** Whether the chosen provider shows one of those fields. */
const providerShows = (
  data: { mailingList?: { provider?: string | null } | null },
  field: keyof (typeof PROVIDER_FIELDS)[MailingListProvider],
): boolean => {
  const provider = data?.mailingList?.provider
  return Boolean(provider && PROVIDER_FIELDS[provider as MailingListProvider]?.[field])
}

/**
 * How to set each provider up, under the provider select (`SelectDescription`).
 * **Only Mailchimp and CleverReach have a per-call opt-in lever**
 * (`PROVIDER_FIELDS`), so only those two get the confirmation checkbox; for the other
 * two this text stands in its place, a checkbox the CMS cannot honour being a lie.
 */
const PROVIDER_SETUP: Record<MailingListProvider, string> = {
  mailchimp:
    'In Mailchimp, find the Audience ID under Audience → Settings, and create an API key under Profile → Extras → API keys.',
  brevo:
    'In Brevo, find the list’s ID under Contacts → Lists, and create an API key under SMTP & API. Brevo adds people straight away, with no confirmation email.',
  klaviyo:
    'In Klaviyo, find the List ID in the list’s settings, and create a private API key under Settings → API keys. Confirmation emails are set on the list in Klaviyo.',
  cleverreach:
    'In CleverReach, open Account → Extras → REST API and create an app. Copy its Client ID here and use its Client Secret as the API key. The List ID is your group’s ID.',
}

export const Clients: CollectionConfig = {
  slug: 'clients',
  auth: {
    // Payload strips a stored key from every read (3.90+), so without `reveal`
    // the admin shows a key once, at generation. Reveal is Payload's own gated
    // endpoint: admin access, then `update` on the row, then the field lock below.
    useAPIKey: { reveal: true },
    disableLocalStrategy: true, // Only API key authentication
  },
  labels: {
    singular: 'Website / App',
    plural: 'Websites & Apps',
  },
  admin: {
    group: 'System',
    useAsTitle: 'label',
    defaultColumns: ['label', 'type', 'domain', 'enabled'],
    /**
     * The service's own atlas, so a manager sees their colours and logo on the real
     * map while they choose them (#1110). ⚠ **A region change re-resolves this and
     * reloads the panel.** Accepted: only an admin sets `region`, and only on the
     * Config tab.
     */
    livePreview: {
      breakpoints: [{ label: 'Mobile', name: 'mobile', width: 390, height: 844 }],
      // ⚠ Through `livePreviewUrl`, never a bare URL — a falsy one persists "closed"
      // as that editor's preference for the whole collection
      // (`src/lib/livePreview/unavailable.ts`). `atlasPreviewTarget` decides between the
      // map and an explanation, at a `regions` read plus one `events` count each time.
      url: async ({ data, locale, req }) =>
        livePreviewUrl({
          base: serverEnv.SAHAJATLAS_URL,
          params: { locale: locale.code, scope: 'clients' },
          ...(await atlasPreviewTarget({ data: data ?? {}, req })),
        }),
    },
    components: {
      views: {
        edit: {
          /**
           * The Install tab: how one non-technical volunteer gets the atlas onto their
           * own site, with this service's key and address filled in (#1055). Every
           * service shows the tab; one without the atlas role has nothing to install,
           * and `InstallView` says so there.
           */
          install: {
            Component: '@/components/admin/InstallGuide/InstallView',
            // ⚠ A document view, not a root one, so its gate is the row's own read
            // access — the document-manager path, for `clients`. `requireAdminAccess`,
            // which guards *root* views declaring a `path`, is not the gate here.
            // `InstallView` re-reads at `overrideAccess: false`, since it reveals the key.
            path: '/install',
            tab: {
              label: 'Install',
              href: '/install',
              // 400 puts it after Payload's own Edit and API tabs.
              order: 400,
            },
          },
        },
      },
    },
  },
  // No drafts: one row per service, and `enabled` is the switch a key works by
  // (`bypassPermissions`, `requireActiveClient`). A draft collection rebuilds every
  // save from its latest version row, which would revert what the usage plugin and
  // the embed report write straight to the row.
  fields: [
    {
      // While the atlas install is unfinished, a banner pointing at the Install tab.
      name: 'installBanner',
      type: 'ui',
      admin: { components: { Field: '@/components/admin/InstallGuide/InstallBanner' } },
    },
    {
      // ⚠ Top level, beside `tabs`, never inside it — `mergeBaseFields` matches
      // the auth base field by name only at the level it is handed, so a nested
      // copy sanitizes to two `apiKey` fields (#822, docs/rules/access.md).
      name: 'apiKey',
      type: 'text',
      // `create` and `update` are unreachable today — no client role names `clients`
      // and #827 withdrew client self-update. Kept deliberately: this is the one field
      // whose value an attacker would choose rather than read, and the grant above it
      // has been widened once already. The lock passes any `managers` caller.
      access: {
        read: managersOnlyFieldAccess,
        create: managersOnlyFieldAccess,
        update: managersOnlyFieldAccess,
      },
    },
    {
      type: 'tabs',
      tabs: lockTabs([
        {
          // Operator configuration end to end, so admins only (`lockTabs`):
          // a listed manager could otherwise PATCH their key new roles,
          // themselves new co-managers, or their site a region it does not own.
          label: 'Config',
          admin: { condition: adminsOnly },
          fields: [
            previewTargetField(
              { autoClose: true, unavailable: 'atlas-tab-only' },
              'config__preview_target',
            ),
            {
              // Chosen once: a key is for one website or one app, and what the
              // record asks, checks and claims follows from which.
              name: 'type',
              type: 'select',
              required: true,
              options: [
                { label: 'Website', value: 'website' },
                { label: 'Mobile App', value: 'app' },
              ],
              enumName: 'enum_clients_type',
              access: { update: () => false },
              admin: {
                // No `defaultValue`, so nothing is chosen until the admin picks: a choice
                // they did not make would be permanent.
                components: { Field: '@/components/admin/ToggleGroupField' },
                description:
                  'This can’t be changed later. A website and an app need separate records.',
              },
            },
            {
              name: 'label',
              type: 'text',
              required: true,
              label: 'Internal Name',
              admin: {
                description: 'Only shown inside SahajCloud.',
              },
            },
            {
              name: 'enabled',
              type: 'checkbox',
              defaultValue: false,
              label: 'Active',
              index: true,
              admin: { description: 'The API key works only while this is on.' },
            },
            {
              name: 'notes',
              type: 'textarea',
              label: 'Notes',
              admin: {
                description: 'Anything another admin should know.',
              },
            },
            // Roles field (non-localized multi-select)
            {
              name: 'roles',
              type: 'select',
              label: 'Access',
              hasMany: true,
              options: getRoleOptions([
                'wemeditate-web-client',
                'wemeditate-app-client',
                'sahaj-atlas-client',
              ]),
              admin: {
                description: 'What the API key may read and write, in every locale.',
                components: {
                  afterInput: ['@/components/admin/PermissionsTable'],
                },
              },
            },
            {
              name: 'managers',
              type: 'relationship',
              relationTo: 'managers',
              hasMany: true,
              required: true,
              admin: {
                description:
                  'Who looks after this website or app. Type an email address to invite someone new.',
                // As on `Regions.managers`: the empty `afterInput` is what re-renders the
                // contacts table after a save.
                components: {
                  Field: '@/components/admin/ManagerPicker',
                  Description: '@/components/admin/ManagerContacts',
                  afterInput: [],
                },
              },
            },
            {
              // One column for two things, on purpose: where the map opens, and the region
              // whose atlas links this website may own. Empty is Worldwide, which owns none
              // (`sy-atlas-config`'s fallback client aside), and an app owns none either.
              name: 'region',
              type: 'relationship',
              relationTo: 'regions',
              admin: {
                condition: isAtlasClient,
                placeholder: 'Worldwide',
                // The words under it depend on the type, and on who holds the region's links.
                components: {
                  Description: '@/components/admin/RegionOwnership',
                  afterInput: [],
                },
              },
            },
          ],
        },
        {
          // Shown to a client with the atlas role alone, mailing list included.
          // Where the atlas lives is the Install tab's, shown here read-only.
          label: 'Atlas',
          admin: { condition: isAtlasClient },
          fields: [
            previewTargetField({ autoOpen: true }, 'atlas__preview_target'),
            {
              name: 'installSummary',
              type: 'ui',
              admin: {
                components: { Field: '@/components/admin/InstallGuide/InstallSummary' },
              },
            },
            {
              name: 'supportEmail',
              type: 'email',
              admin: {
                description: 'Replies to registration emails go here.',
                // What a reply reaches with this left empty: the message's own sender.
                placeholder: USER_EMAIL_FROM,
              },
            },
            // Choosing a provider is what turns the list on. Shown on the Atlas tab, so only to a
            // website with the atlas role: delivery reads a stored list whatever the roles, so one
            // without the role keeps the list it has and cannot edit it here.
            {
              name: 'mailingList',
              type: 'group',
              label: 'Mailing List',
              // ⚠ **The security boundary, not a nicety.** Self-access lets a published key read
              // its own row whole over `GET /api/clients/me`, which project membership never
              // reaches, so without this lock a service would read back its own provider secret.
              // `admin.condition` covers only the UI.
              access: {
                read: managersOnlyFieldAccess,
                create: managersOnlyFieldAccess,
                update: managersOnlyFieldAccess,
              },
              admin: {
                // A list is reached through the region its website claims, and an app claims none.
                condition: (data) => data?.type !== 'app',
                description:
                  'Add people who sign up for news on this site to your own mailing list.',
              },
              // `required` plus a false `admin.condition` is the whole "required once a provider
              // is chosen" rule: Payload skips `required` while the condition is false.
              fields: [
                {
                  type: 'row',
                  fields: [
                    {
                      name: 'provider',
                      type: 'select',
                      label: 'Mailing List Provider',
                      options: MAILING_LIST_PROVIDERS.map((value) => ({
                        label: MAILING_LIST_PROVIDER_LABELS[value],
                        value,
                      })),
                      enumName: 'enum_clients_mailing_list_provider',
                      admin: {
                        // Half the row beside CleverReach's Client ID; the whole row when that is hidden.
                        width: '50%',
                        style: { flexGrow: 1 },
                        description: 'Leave empty if this website has no mailing list.',
                        custom: { descriptions: PROVIDER_SETUP },
                        components: { Description: '@/components/admin/SelectDescription' },
                      },
                    },
                    {
                      name: 'clientId',
                      type: 'text',
                      label: 'Client ID',
                      required: true,
                      admin: {
                        width: '50%',
                        condition: (data) => providerShows(data, 'clientId'),
                        description: 'From your CleverReach app.',
                      },
                    },
                  ],
                },
                {
                  name: 'listId',
                  type: 'text',
                  label: 'List ID',
                  required: true,
                  admin: {
                    condition: (data) => hasMailingList(data),
                    description: 'The list new subscribers are added to.',
                  },
                },
                ...secretField({
                  name: 'apiKey',
                  label: 'API Key',
                  writeAccess: managersOnlyFieldAccess,
                  verify: verifyMailingListKey,
                  dependsOn: CREDENTIAL_KEYS.filter((key) => key !== 'apiKey'),
                  setDescription: 'We check this key with your mailing list provider first.',
                  admin: { condition: (data) => hasMailingList(data) },
                }),
                {
                  name: 'doubleOptIn',
                  type: 'checkbox',
                  defaultValue: true,
                  label: 'Email a confirmation link first',
                  admin: {
                    condition: (data) => providerShows(data, 'doubleOptIn'),
                    description: 'People are only added after they click the link in that email.',
                  },
                },
                {
                  name: 'doiFlowId',
                  type: 'text',
                  label: 'Confirmation flow ID',
                  required: true,
                  admin: {
                    condition: (data) =>
                      providerShows(data, 'doiFlowId') && data?.mailingList?.doubleOptIn !== false,
                    description:
                      'The CleverReach form that sends the confirmation email. Copy its Flow ID.',
                  },
                },
              ],
            },
            {
              // Unnamed, so it groups the fields on screen and stores nothing of its own:
              // the title, logo and colours stay top-level columns.
              type: 'group',
              label: 'Branding',
              fields: [
                {
                  // Optional: `clientPublicTitle` falls back to `site.domain` at read
                  // time rather than copying it in, so a later domain change is not
                  // frozen behind a stale title.
                  name: 'title',
                  type: 'text',
                  label: 'Public Title',
                  admin: {
                    description:
                      'The name in registration emails. If empty, a website uses its domain and an app uses “We Meditate”.',
                  },
                },
                {
                  name: 'logo',
                  type: 'upload',
                  relationTo: 'images',
                  admin: {
                    description: 'Shown in registration emails.',
                  },
                },
                {
                  type: 'row',
                  fields: [
                    colorField({
                      name: 'color1',
                      label: BRAND_COLOR_LABELS.color1,
                      fallback: ATLAS_DEFAULT_COLORS.color1,
                    }),
                    colorField({
                      name: 'color2',
                      label: BRAND_COLOR_LABELS.color2,
                      fallback: ATLAS_DEFAULT_COLORS.color2,
                    }),
                    colorField({
                      name: 'color3',
                      label: BRAND_COLOR_LABELS.color3,
                      fallback: ATLAS_DEFAULT_COLORS.color3,
                    }),
                  ],
                },
                {
                  // What the preview reports it rendered. Stores nothing.
                  name: 'adjustedColors',
                  type: 'ui',
                  admin: {
                    components: { Field: '@/components/admin/AtlasPreview/AdjustedColors' },
                  },
                },
                {
                  // The preview's light or dark look. Stores nothing.
                  name: 'mapPreview',
                  type: 'ui',
                  admin: {
                    components: { Field: '@/components/admin/AtlasPreview/MapPreviewField' },
                  },
                },
                {
                  // The one thing a visitor receives that this branding reaches.
                  name: 'emailPreview',
                  type: 'ui',
                  admin: {
                    components: { Field: '@/components/admin/AtlasPreview/EmailPreviewField' },
                  },
                },
              ],
            },
          ],
        },
        {
          // Named: `usage.*`, in the `usage_*` columns the usage plugin's raw SQL writes.
          name: 'usage',
          label: 'Usage',
          description: 'API usage statistics',
          admin: { condition: adminsOnly },
          fields: [
            previewTargetField(
              { autoClose: true, unavailable: 'atlas-tab-only' },
              'usage__preview_target',
            ),
            jsonField({
              // Virtual: written by the hook below, never stored. The schema generates
              // `ClientAbuseScore`. See `src/collections/AGENTS.md`.
              name: 'abuseScore',
              virtual: true,
              schemaTitle: 'ClientAbuseScore',
              schema: abuseScoreSchema,
              hooks: {
                afterRead: [
                  ({ siblingData }) => {
                    if (!siblingData) return null
                    return calculateAbuseScore(siblingData)
                  },
                ],
              },
              admin: {
                readOnly: true,
                components: {
                  beforeInput: ['@/components/admin/AbuseScore/AbuseScoreField'],
                  Cell: '@/components/admin/AbuseScore/AbuseScoreCell',
                },
              },
            }),
            usageCounter('dailyRequests', 'number', "Today's request count"),
            usageCounter('peakDailyRequests', 'number', 'Maximum historical request count'),
            usageCounter('lastRequestAt', 'date', 'Last API call timestamp'),
            // Abuse detection fields
            usageCounter('totalRequests', 'number', 'Lifetime total requests (never resets)'),
            usageCounter('highUsageDays', 'number', 'Count of days exceeding threshold'),
            usageCounter('lastHighUsageAt', 'date', 'Last date threshold was exceeded'),
            usageCounter('firstRequestAt', 'date', 'First API request (tracking start)'),
          ],
        },
      ]),
    },
    {
      // Where the atlas lives, owned by the Install tab — `admin.disabled`
      // keeps it out of the edit form's state, so saving the form can never
      // write back a copy older than what Install just saved.
      name: 'site',
      type: 'group',
      admin: { disabled: true },
      fields: [
        {
          // A service is one site. Its key is accepted from this host and its
          // www twin (`siteHosts`), and from no other browser origin.
          name: 'domain',
          type: 'text',
          validate: siteDomainValidate,
        },
        {
          // The primary page's path on `domain`, spelled as a report's mount key
          // spells it — so a report can match it, and it carries no markup. A
          // WordPress permalink keeps its `?p=` query, because that query is
          // the page there.
          name: 'page',
          type: 'text',
          validate: (value: string | null | undefined) => {
            if (!value) return true
            const url = `https://site.example${value}`
            const parsed = value.startsWith('/') ? parseMountKey(url) : null
            return parsed?.ok && parsed.key === url
              ? true
              : 'A page is a path, such as /classes, with no query other than a WordPress ?p=.'
          },
        },
        jsonField({
          // The page a maintainer chose for each language where several verified pages share
          // one, as its path on `domain` (sydevs/SahajAtlasWeb#667). Unset, the first verified counts.
          name: 'languagePages',
          schemaTitle: 'ClientLanguagePageChoices',
          schema: z
            .record(z.string(), z.string().describe('The chosen page, as a path on the domain.'))
            .nullable(),
        }),
        {
          name: 'track',
          type: 'select',
          options: SITE_TRACKS.map((value) => ({ label: value, value })),
          enumName: 'enum_clients_site_track',
        },
        jsonField({
          // Read only to rebuild the Install tab's iframe snippet, never queried: one column.
          name: 'embed',
          schemaTitle: 'ClientEmbedOptions',
          schema: z
            .strictObject({ height: z.enum(EMBED_HEIGHTS), theme: z.enum(ATLAS_THEMES) })
            .partial()
            .nullable(),
        }),
      ],
    },
    {
      // Not `locale`: the service's own preferred language, not a localization locale,
      // and `clients` is not a localized collection (#980). Set from the Install tab.
      // It is a language (`pt`) where a page's marker names a locale (`pt-BR`), so the
      // two compare only through `localeForLanguage`, which reads unset as English.
      name: 'language',
      type: 'select',
      options: getLanguageOptions(),
      admin: { disabled: true },
    },
    {
      // Compatibility for the widget, which still reads its analytics domain
      // from the first line of `allowedDomains`. Computed from `site.domain`,
      // never stored; removed with the SahajAtlasWeb change.
      name: 'allowedDomains',
      type: 'textarea',
      virtual: true,
      admin: { disabled: true },
      hooks: {
        afterRead: [({ data, req }) => siteOf(req, data).then((site) => site?.domain ?? null)],
      },
    },
    {
      // A list column alone: `site` is `admin.disabled`, so it cannot be one
      // itself. The form shows the domain in the Atlas tab's install summary,
      // and a false `condition` hides the field there without dropping the
      // column, which `admin.hidden` would.
      name: 'domain',
      type: 'text',
      label: 'Domain',
      virtual: true,
      admin: { readOnly: true, condition: () => false },
      hooks: {
        afterRead: [({ data, req }) => siteOf(req, data).then((site) => site?.domain ?? null)],
      },
    },
    {
      // What the CMS observed, for an admin working out what a website or app is
      // doing. Every value here is the server's alone.
      type: 'collapsible',
      label: 'System',
      admin: { initCollapsed: true, condition: adminsOnly },
      fields: [
        {
          name: 'canonical',
          type: 'group',
          label: false,
          admin: { hideGutter: true },
          access: adminWrites,
          fields: [
            {
              // The home for its region's atlas links, never a switch (`docs/rules/clients.md`).
              // `admin.disabled` keeps it out of form state, so saving a form opened
              // before a claim cannot write the older answer back. An admin sends it alone,
              // from Make this website official.
              name: 'owned',
              type: 'checkbox',
              defaultValue: false,
              index: true,
              admin: { disabled: true },
            },
            {
              type: 'collapsible',
              label: 'Pages checked by us',
              admin: { initCollapsed: true },
              fields: [
                jsonField({
                  // Written only by the VerifyEmbeds job and verify-on-demand, from what
                  // the CMS saw on each page itself — never by a client report, so a
                  // forged report can nominate a page but never reshape a public URL
                  // (sydevs/SahajAtlasWeb#667).
                  name: 'pages',
                  label: false,
                  schemaTitle: 'ClientMapPages',
                  schema: { type: 'object', additionalProperties: mapPageRecordSchema },
                  admin: {
                    readOnly: true,
                    description:
                      'Every map page we loaded ourselves. “routingProbe” says whether addresses under the page work, which decides the shape of public links. None yet means “query”.',
                  },
                }),
              ],
            },
            {
              name: 'nextVerifyAt',
              type: 'date',
              // A real indexed column, not part of the JSON above: it is the
              // VerifyEmbeds job's only query predicate, so it has to stay cheap
              // (the role `events.nextCheckAt` plays for ExpireEvents).
              index: true,
              admin: { hidden: true },
            },
            {
              // Compatibility for the widget, which still selects the
              // primary page as `canonical.embed` (its `routing=path`
              // prefix). Computed, never stored; removed with the
              // SahajAtlasWeb change that reads `site` instead.
              name: 'embed',
              type: 'text',
              virtual: true,
              admin: { hidden: true },
              hooks: { afterRead: [({ data, req }) => siteOf(req, data).then(primaryPageUrl)] },
            },
          ],
        },
        {
          type: 'collapsible',
          label: 'Pages reported by the widget',
          admin: { initCollapsed: true },
          fields: [
            jsonField({
              // Observed data, not configuration — written only by
              // `POST /api/clients/report`, hence read-only here. One record per
              // mount, keyed by origin + pathname; see ./embedMetadata.ts.
              name: 'embedMetadata',
              label: false,
              access: adminWrites,
              schemaTitle: 'ClientEmbedMetadata',
              schema: embedMetadataJsonSchema,
              admin: {
                readOnly: true,
                description:
                  'What the map said about each page it opened on. “routing” is what the embed asked for, so it can differ from our own check.',
              },
            }),
          ],
        },
        {
          type: 'collapsible',
          label: 'Pages the site says it has',
          admin: { initCollapsed: true },
          fields: [
            jsonField({
              // Named by the site rather than observed on it — written only by
              // `POST /api/clients/report`, from the pages the host page lists
              // as its own translations. Keyed by origin + pathname, as the
              // reports beside it are; `mergeNominations` in
              // @/lib/clients/embedMetadata is the merge.
              name: 'nominatedPages',
              label: false,
              access: adminWrites,
              schemaTitle: 'ClientNominatedPages',
              // Closed, and both keys required, as `embedMetadata`'s records are:
              // the report endpoint is the column's one writer, so a record
              // missing a key or inventing one is a bug rather than an old row.
              schema: z
                .record(
                  z.string(),
                  z.strictObject({
                    locale: z.string().describe('The language the site publishes this page in.'),
                    lastSeen: z
                      .string()
                      .describe('ISO 8601 stamp of the most recent report naming this page.'),
                  }),
                )
                .nullable(),
              admin: {
                readOnly: true,
                description:
                  'Pages the site named as translations of a page the map runs on, before anyone opened them. Each counts for its language once the nightly check has loaded it.',
              },
            }),
          ],
        },
      ],
    },
    ...legacyMigrationFields([
      {
        name: 'clientId',
        type: 'text',
        admin: {
          readOnly: true,
          description:
            'Public identifier. Auto-generated, or the Atlas public key for an imported one.',
        },
      },
    ]),
  ],
  endpoints: [
    clientEmailPreview,
    clientEmbedReport,
    verifyEmbedOnDemand,
    forgetMapPage,
    ...secretFieldEndpoints('clients'),
  ],
  hooks: {
    beforeChange: [ensureClientId, validateCanonicalOwnership, validateMailingList],
  },
}
