import type { CollectionConfig } from 'payload'

import {
  HeadingFeature,
  InlineToolbarFeature,
  ItalicFeature,
  LinkFeature,
  lexicalEditor,
} from '@payloadcms/richtext-lexical'
import { checkbox, email, text } from 'payload/shared'

import type { PillCellProps } from '@/components/admin/PillCell'
import {
  addressFields,
  hideUntilCreated,
  legacyMigrationFields,
  logField,
  publicUrlFields,
  scheduleFields,
  systemMetaField,
  urlField,
} from '@/fields'
import { jsonField } from '@/fields/jsonField'
import { stateMachineField } from '@/fields/stateMachineField'
import { contentChangedAtField, stampContentChange } from '@/lib/atlas/contentChange'
import { mailingListClientFor } from '@/lib/atlas/mailingListOwners'
import { getCanonicalUrl, requestedLocale } from '@/lib/atlas/ownerPages'
import { EVENT_PAGE_FIELDS } from '@/lib/atlas/pageFields'
import { revalidateAtlasSidebarHook } from '@/lib/atlasSidebar/cache'
import { CONTACT_EMAIL } from '@/lib/contact'
import { serverEnv } from '@/lib/env/server'
import {
  eventQualityReportZodSchema,
  EVENT_QUALITY_CHECK_METADATA,
  SKIP_REASON_LABELS,
} from '@/lib/eventQuality'
import { hasContactRoute } from '@/lib/events/contactRoute'
import { communityFeedbackJsonSchema } from '@/lib/eventVerification/communityFeedback'
import { EVENT_MACHINE } from '@/lib/eventVerification/machine'
import {
  isPreAdoptionStage,
  isUnmanagedStage,
  type VerificationStage,
} from '@/lib/eventVerification/stages'
import { livePreviewUrl } from '@/lib/livePreview/url'
import { getLanguageOptions, localeForRead } from '@/lib/locales'
import { EVENT_REGISTRATION_QUESTIONS } from '@/lib/registrations/questions'
import { getServerUrl } from '@/lib/utilities/serverUrl'
import type { Region } from '@/payload-types'
import {
  adminOnlyCondition,
  eventContactsFieldAccess,
  eventManagerFieldAccess,
  ownedRegionFilterOptions,
} from '@/plugins/access'
import { relationId } from '@/plugins/access/documentManagers'
import { translatable } from '@/plugins/translatableFields'
import { virtualFieldInputs } from '@/plugins/virtualFields'

import { signEventCalendarToken } from './calendarToken'
import { calendarFeedAnswer, eventCalendarFeed } from './endpoints/calendarFeed'
import { eventsGeoJson } from './endpoints/geojson'
import { registrationsCsv } from './endpoints/registrationsCsv'
import { verifyEventAction } from './endpoints/verifyEventAction'
import {
  EVENT_REGISTRATION_MODE_OPTIONS,
  EVENT_SYNC_SOURCE_OPTIONS,
  EVENT_TYPE_OPTIONS,
  VERIFICATION_STAGE_LABELS,
} from './eventOptions'
import { clearRestoredDeletedAt } from './hooks/clearRestoredDeletedAt'
import { computeEventQualityReport, stampEventQuality } from './hooks/eventQuality'
import { eventTitleFallback, eventTitleValidate, stampEventLabel } from './hooks/eventTitle'
import { noteEventWriteArgs } from './hooks/eventWrite'
import { excludeFinishedEvents } from './hooks/excludeFinishedEvents'
import { keepRegionInSubtree } from './hooks/keepRegionInSubtree'
import { queueAddressLocalization } from './hooks/queueAddressLocalization'
import { refuseDuplicateClass } from './hooks/refuseDuplicateClass'
import { requireRegion } from './hooks/requireRegion'
import { stampPublicStatus } from './hooks/stampPublicStatus'
import { stampRegionsOnDelete, stampRegionsOnListing } from './hooks/stampRegions'
import { syncEventFullness } from './hooks/syncFullness'
import { syncVerificationOnSave } from './hooks/syncVerificationOnSave'
import { refuseContactWithoutBox, withheldUnlessAllowed } from './hooks/withholdContact'
import { type PublicStatus, publicStatusOf } from './lifecycle/publicStatus'
import { buildEventWebPath } from './webPath'

const TOGGLE_GROUP_FIELD = '@/components/admin/ToggleGroupField'
const MANAGER_CONTACTS = '@/components/admin/ManagerContacts'

/** Bound for the free-text contact fields. Matches the address fields' limit. */
const CONTACT_TEXT_MAX = 100
/** Bound for a contact email address: the longest one RFC 5321 admits. */
const CONTACT_EMAIL_MAX = 254

/**
 * Why a dormant class owes a phone or an email: with no schedule to show, a
 * reachable person is the only way a seeker can learn more.
 */
const DORMANT_CONTACT_REASON =
  'an on-demand class has no schedule, so this is the only way a seeker can reach you.'

/**
 * Minimal rich-text editor for the event description.
 * It supports italic, one heading level (H3), links, and the inline toolbar. Nothing heavier.
 */
const eventDescriptionEditor = lexicalEditor({
  features: () => [
    ItalicFeature(),
    HeadingFeature({ enabledHeadingSizes: ['h3'] }),
    LinkFeature(),
    InlineToolbarFeature(),
  ],
})

/**
 * Sahaj Atlas events: offline meetups and online sessions.
 *
 * **Finished-event read contract, for `sahaj-atlas-client`.** A run-out event is
 * marked `finished` but stays **published** (#603, `finishEvent`): its Atlas page must
 * keep resolving for a late seeker, and `webPath`/`webUrl` are publish-gated. So
 * `GET /api/events/:id` stays readable and the widget renders an "Ended" panel, while
 * `excludeFinishedEvents` and `notFinishedWhere` drop it from the feeds
 * (`GET /api/events`, `GET /api/events/geojson`). `gateRegistration` answers
 * `event_ended`, so the open read cannot leak a registration into one.
 */
export const Events: CollectionConfig = {
  slug: 'events',
  labels: { singular: 'Event', plural: 'Events' },
  // ⚠ Never add `localizeStatus` here: `updateEventWithoutPublishing` passes
  // `unpublishAllLocales`, which with this flag set writes `_status: 'draft'` for
  // every locale, turning each bookkeeping write into a mass unpublish. Nothing else
  // stops it — `tests/unit/event-localize-status-guard.spec.ts` holds the rule.
  versions: { drafts: true },
  // Soft delete: "archiving" a long-expired event means trashing it, and it
  // stays recoverable from the admin trash view. This replaces Atlas's
  // `archived` terminal state.
  trash: true,
  // Computing the listing-quality report costs two extra reads. Nothing that
  // hydrates an Event through a relationship (a registration row, the sidebar)
  // wants that report. Its `afterRead` also opts out of list reads. See the field.
  defaultPopulate: { qualityReport: false, offersMailingList: false, calendarFeedUrl: false },
  admin: {
    group: 'Classes',
    useAsTitle: 'label',
    defaultColumns: ['label', 'region', 'manager', 'publicStatus', 'verificationStage'],
    components: {
      views: {
        edit: {
          // The signups this event's own manager may read. A document view is
          // behind `Root`'s `canAccessAdmin` redirect, unlike a root view with
          // a `path` (`docs/rules/admin-ui.md`), and the component narrows it
          // from there to the manager named below.
          registrations: {
            Component: '@/components/admin/EventRegistrations',
            path: '/registrations',
            tab: {
              href: '/registrations',
              label: 'Registrations',
              order: 200,
              Pill: '@/components/admin/EventRegistrations/RegistrationsPill',
            },
          },
        },
      },
    },
    // Live Preview loads the Atlas widget's /preview route, which fetches the document
    // back **client-side**. The secret rides in the x-sahajcloud-preview-secret header,
    // unlocking drafts (@/lib/utilities/previewSecret) and needing the CORS preflight
    // (`cors` in payload.config.ts); `locale` rides along so the widget renders in it.
    livePreview: {
      // An unsaved document has nothing to fetch yet. Returning null disables the panel.
      // The event's own map path, shared with `webPath` through
      // `buildEventWebPath`. A row stored before `requireRegion` may still lack
      // a region.
      url: async ({ data, locale, req }) =>
        livePreviewUrl({
          base: serverEnv.SAHAJATLAS_URL,
          path: await buildEventWebPath({ data, req }),
          params: { locale: locale.code },
          reason: 'no-region',
        }),
      // Phone-sized frame for the widget's bottom-sheet drawer layout.
      breakpoints: [{ label: 'Mobile', name: 'mobile', width: 390, height: 844 }],
      // Applies until an editor toggles the panel; their stored preference wins after that.
      openByDefault: true,
    },
  },
  // Re-verify on any manager save. The explicit POST endpoint backs the notice
  // banner's Verify button. A reminder's link opens the `/events/verify` page,
  // which runs the shared verify operation from its button's Server Action.
  hooks: {
    // Drop finished events from API-client list reads. They stay published so
    // their pages resolve, but should not be listed. See excludeFinishedEvents.
    // The `select` repair in front of it is `virtualFieldsPlugin`'s, built from
    // the inputs this collection's own computed fields declare.
    beforeOperation: [excludeFinishedEvents, noteEventWriteArgs],
    // A class that repeats one already listed is refused before anything else
    // runs, drafts included — see refuseDuplicateClass. `keepRegionInSubtree`
    // goes first: it refuses for less, and the restore and proposal-accept
    // writes reach no other region check.
    beforeValidate: [keepRegionInSubtree, refuseDuplicateClass],
    // syncVerificationOnSave must run before the stamps: it decides the stage this save lands
    // on, and names the writer the stage column's own guard then judges. The stamping hooks
    // follow because `stampEventQuality`'s skip rules and `stampPublicStatus` read the stage.
    beforeChange: [
      syncVerificationOnSave,
      // Below the sync, whose `restored` test reads the restored version's own `deletedAt`, and
      // ahead of every stamp, so each of those reads the row Payload will store.
      clearRestoredDeletedAt,
      syncEventFullness,
      stampEventLabel,
      stampEventQuality,
      stampPublicStatus,
      // No page shows `publicStatus`, but a class that comes into public view dates its page.
      stampContentChange({ ...EVENT_PAGE_FIELDS, publicStatus: true }),
    ],
    // Clear the Atlas manager sidebar cache (event list and region counts)
    // whenever an event changes, or is trashed or restored.
    afterChange: [revalidateAtlasSidebarHook, queueAddressLocalization, stampRegionsOnListing],
    beforeDelete: [stampRegionsOnDelete],
    afterDelete: [revalidateAtlasSidebarHook],
  },
  endpoints: [verifyEventAction, eventsGeoJson, registrationsCsv, eventCalendarFeed],
  // One class per listing in each source directory, trashed ones included.
  indexes: [{ fields: ['syncSource', 'syncId'], unique: true }],
  fields: [
    {
      // The bulk import this class came from (`src/plugins/eventImport`). The
      // Events list filtered on it is where a volunteer reviews and publishes
      // the drafts an import created.
      name: 'importBatch',
      type: 'relationship',
      relationTo: 'imports',
      index: true,
      access: { update: () => false },
      admin: { hidden: true },
    },
    {
      // A contextual banner above the tabs. It warns when the event is due
      // for verification, or past due, and offers a Verify button (the
      // explicit endpoint). It renders nothing for a freshly verified or
      // unsaved event.
      name: 'verificationNotice',
      type: 'ui',
      admin: {
        components: {
          Field: '@/components/admin/EventVerificationNotice',
        },
      },
    },
    {
      type: 'tabs',
      tabs: [
        {
          label: 'Details',
          fields: [
            {
              name: 'languages',
              type: 'select',
              hasMany: true,
              required: true,
              options: getLanguageOptions(),
              admin: { description: 'Language(s) this event is conducted in.' },
            },
            {
              // The English title, or the English auto-title: what the admin
              // lists and searches by, since the title itself is computed per
              // reader (`stampEventLabel`).
              name: 'label',
              type: 'text',
              index: true,
              admin: { hidden: true, readOnly: true },
            },
            {
              name: 'description',
              type: 'richText',
              editor: eventDescriptionEditor,
              custom: translatable(),
            },
            urlField({
              name: 'website',
              label: 'Website',
              custom: translatable(),
              admin: {
                description: 'Link to a page with more information about this class.',
              },
            }),
            {
              name: 'images',
              type: 'upload',
              relationTo: 'images',
              hasMany: true,
              maxRows: 7,
              admin: { description: 'Photos for this event (up to 7).' },
            },
            {
              // One title per language the class is offered in
              // (`translatableFieldsPlugin`). A language with none reads the
              // auto-title, composed in the reader's own language
              // (`eventTitleFallback`), so a blank title is never stored.
              name: 'title',
              label: 'Custom Title',
              type: 'text',
              required: true,
              // Matches the address fields' limit. The longest title in the
              // Atlas data is 94 characters, and nothing exceeds 100.
              maxLength: 100,
              validate: eventTitleValidate,
              custom: translatable({
                onlyWhenOffered: true,
                fallback: eventTitleFallback,
                fallbackInputs: ['address', 'region', 'schedule'],
              }),
              admin: {
                placeholder: 'Meditation at …',
                description:
                  'Optional. Leave blank to name the class after its venue, in each visitor’s language.',
              },
            },
            {
              // Who a seeker can reach about this class, as the public listing
              // shows it. Unnamed, so the four columns stay top-level.
              type: 'group',
              label: 'Public Contact',
              admin: {
                description:
                  'Shown on the public listing, so seekers can ask about this class before they come.',
              },
              fields: [
                {
                  // ⚠ While this is off, the three fields behind it are withheld
                  // from every read and emptied on every save, and a contact sent
                  // without it is refused (`hooks/withholdContact.ts`).
                  name: 'allowContact',
                  type: 'checkbox',
                  label: 'Allow seekers to contact someone by phone or email',
                  defaultValue: false,
                  hooks: { beforeValidate: [refuseContactWithoutBox] },
                  // Payload never validates the phone while this hides it, so the
                  // dormant-class rule asks for the box here. Composed with
                  // `checkbox` from payload/shared, because supplying `validate`
                  // REPLACES Payload's default (src/collections/AGENTS.md).
                  validate: (
                    value: boolean | null | undefined,
                    options: { data?: { inactive?: boolean | null } },
                  ) => {
                    const base = checkbox(value, options as Parameters<typeof checkbox>[1])
                    if (base !== true) return base
                    return options.data?.inactive && !value
                      ? `Switch this on and add a phone number or an email address — ${DORMANT_CONTACT_REASON}`
                      : true
                  },
                },
                {
                  name: 'contactName',
                  type: 'text',
                  maxLength: CONTACT_TEXT_MAX,
                  ...withheldUnlessAllowed(),
                  // Not *required*: the Atlas dump holds numbers and addresses with no
                  // name against them, and refusing those would throw away the only
                  // contact route a dormant listing had.
                  admin: {
                    condition: (data) => !!data?.allowContact,
                    description: 'Who seekers will reach.',
                  },
                },
                {
                  type: 'row',
                  fields: [
                    {
                      name: 'contactEmail',
                      type: 'email',
                      ...withheldUnlessAllowed(),
                      // An `email` field takes no `maxLength` of its own, and a custom
                      // `validate` replaces the built-in check, so compose `email` first.
                      // The inactive-contact rule stays off this field: either field
                      // satisfies it, and both asserting would complain twice at once.
                      validate: (
                        value: string | null | undefined,
                        options: Parameters<typeof email>[1],
                      ) => {
                        const base = email(value, options)
                        if (base !== true) return base
                        return !value || value.length <= CONTACT_EMAIL_MAX
                          ? true
                          : `Keep the email address under ${CONTACT_EMAIL_MAX} characters.`
                      },
                      admin: {
                        condition: (data) => !!data?.allowContact,
                        description: 'An address seekers can write to.',
                      },
                    },
                    {
                      name: 'contactPhone',
                      label: 'Contact Phone Number',
                      type: 'text',
                      maxLength: CONTACT_TEXT_MAX,
                      ...withheldUnlessAllowed(),
                      // A website does not satisfy the dormant-class rule: a page is
                      // metadata, not a route to someone who can answer. Composed with
                      // `text` because `validate` replaces Payload's default, which
                      // would otherwise drop `maxLength`. See src/collections/AGENTS.md.
                      validate: (
                        value: string | null | undefined,
                        options: {
                          data?: { inactive?: boolean | null; contactEmail?: string | null }
                        },
                      ) => {
                        const base = text(value, options as Parameters<typeof text>[1])
                        if (base !== true) return base
                        return options.data?.inactive &&
                          !hasContactRoute({
                            contactEmail: options.data.contactEmail,
                            contactPhone: value,
                          })
                          ? `Add a phone number or an email address — ${DORMANT_CONTACT_REASON}`
                          : true
                      },
                      admin: {
                        condition: (data) => !!data?.allowContact,
                        description: 'A number seekers can call.',
                      },
                    },
                  ],
                },
              ],
            },
            // The public path is the event's region path plus `/<id>`, for example
            // `/belgium/flanders/antwerp/downtown-hall/12345`. Publish-gated: the verify
            // and reminder links and the ExpireEvents job all rely on null-on-unpublish.
            // `appUrl` is always null — there is no Atlas app deep-link.
            ...publicUrlFields({
              // The base is per-region (#634): the client that owns this event's region,
              // or the nearest owning ancestor, on its own domain, falling back to the
              // We Meditate surface. Not `SAHAJATLAS_URL`, which is `noindex` by policy.
              web: ({ data, req }, path) =>
                getCanonicalUrl(req, relationId(data?.region), path, requestedLocale(req)),
              // Shared with the live-preview panel through `buildEventWebPath`,
              // so the published URL and the previewed one cannot drift.
              buildPath: buildEventWebPath,
              // `region` (an id at depth 0) must be present for the path to resolve, and
              // is the input canonical ownership resolves on too — so declaring it keeps
              // `region` selectable on its own and the per-region base needs nothing more.
              inputs: ['region'],
            }),
          ],
        },
        {
          label: 'Location',
          fields: [
            {
              name: 'region',
              type: 'relationship',
              label: 'City / Venue',
              relationTo: 'regions',
              required: true,
              // Drafts skip `required`: see `requireRegion`.
              hooks: { beforeValidate: [requireRegion] },
              filterOptions: async (args) => {
                // City or venue only. For a region manager, also within their
                // owned-region subtree.
                const cityOrVenue = {
                  // `satisfies` is what fails typecheck if a level is renamed,
                  // as `center` → `venue` was (#605). Payload's `Where` types
                  // `in` as unknown, so these are otherwise plain strings.
                  level: { in: ['city', 'venue'] satisfies Region['level'][] },
                }
                const owned = await ownedRegionFilterOptions(args, args.data?.region)
                if (owned === true) return cityOrVenue
                if (owned === false) return false
                return { and: [cityOrVenue, owned] }
              },
              admin: { description: 'The city or venue this event belongs to.' },
            },
            {
              name: 'eventType',
              type: 'select',
              required: true,
              defaultValue: 'offline',
              options: [...EVENT_TYPE_OPTIONS],
              admin: { components: { Field: TOGGLE_GROUP_FIELD } },
            },
            urlField({
              name: 'onlineUrl',
              label: 'Online URL',
              required: true,
              admin: {
                condition: (data) => data?.eventType === 'online',
                description: 'Link attendees join the online event through.',
              },
            }),
            addressFields({
              label: false,
              required: ['street', 'city', 'country', 'latitude', 'longitude'],
              // The building's name is what a seeker recognizes. The title
              // auto-fill prefers this over the street — see eventTitle.ts.
              hasVenueName: true,
              // Named in every locale by `queueAddressLocalization`.
              localizedPlaceNames: true,
              translatableCopy: true,
              admin: { condition: (data) => data?.eventType === 'offline' },
            }),
          ],
        },
        {
          label: 'Schedule',
          fields: [
            {
              // Above the control it describes (`EventScheduleNotice`).
              name: 'scheduleNotice',
              type: 'ui',
              admin: { components: { Field: '@/components/admin/EventScheduleNotice' } },
            },
            {
              // One control for `inactive` and `schedule.recurrenceType`, because
              // an editor is choosing one thing. It writes both in the form;
              // each stays the only place its own fact is stored.
              name: 'frequency',
              type: 'ui',
              admin: { components: { Field: '@/components/admin/EventFrequencyField' } },
            },
            {
              // A dormant event still needs verification and can expire, but never
              // auto-finishes: the ExpireEvents finished-check skips it. Hiding the
              // schedule also drops its `required`, since Payload skips `required` and
              // `validate` under a false condition. Written by `frequency` above.
              name: 'inactive',
              type: 'checkbox',
              defaultValue: false,
              admin: { hidden: true },
            },
            scheduleFields({
              label: false,
              required: true,
              hasComplexWeekly: true,
              hasComplexMonthly: true,
              hasEndTime: true,
              hasEnding: true,
              hasExclusions: true,
              hasRecurrenceControl: false,
              admin: { condition: (data) => !data?.inactive },
            }),
          ],
        },
        {
          label: 'Registration',
          fields: [
            {
              // Signups are read on the Registrations view, a document view of
              // its own: a `join` here renders empty for every manager, since
              // `user-submissions` is restricted and no manager role reads a
              // registration row (#1069).
              name: 'registrationsNotice',
              type: 'ui',
              admin: {
                condition: hideUntilCreated,
                components: { Field: '@/components/admin/EventRegistrations/RegistrationsNotice' },
              },
            },
            {
              type: 'row',
              fields: [
                {
                  name: 'registrationMode',
                  type: 'select',
                  required: true,
                  defaultValue: 'sahaj-atlas',
                  options: [...EVENT_REGISTRATION_MODE_OPTIONS],
                  admin: { components: { Field: TOGGLE_GROUP_FIELD } },
                },
                urlField({
                  name: 'externalRegistrationUrl',
                  label: 'External Registration URL',
                  admin: {
                    condition: (data) => data?.registrationMode === 'external',
                  },
                }),
                {
                  name: 'registrationLimit',
                  type: 'number',
                  min: 0,
                  admin: {
                    description: 'Maximum registrations (blank = unlimited).',
                    condition: (data) => data?.registrationMode === 'sahaj-atlas',
                  },
                },
              ],
            },
            {
              name: 'registrationQuestions',
              type: 'group',
              admin: {
                // A checkbox per question, tightened by `.sy-checkbox-group`
                // in `custom.scss`: Payload's own field gap frames a section,
                // and these read as one list.
                className: 'sy-checkbox-group',
                description: `Optional questions to ask registrants — each enabled question appears on the registration form. Email ${CONTACT_EMAIL} to ask for another question option.`,
              },
              fields: EVENT_REGISTRATION_QUESTIONS.map((question) => ({
                name: question.name,
                type: 'checkbox' as const,
                label: question.label,
              })),
            },
          ],
        },
        {
          label: 'Verification',
          fields: [
            {
              // A tutorial banner that explains the verification lifecycle,
              // shown above the manager and stage tracker. A generic
              // InfoBanner (icon, title, and text via `custom`). See
              // @/components/admin/InfoBanner.
              name: 'verificationGuide',
              type: 'ui',
              admin: {
                custom: {
                  icon: 'tutorial',
                  title: 'How verification works',
                  text: 'Public events are re-verified periodically so the map stays accurate. If an event isn’t re-verified in time, its manager — then the region managers above it — are reminded, and it’s eventually unpublished. Saving or publishing the event re-verifies it and restarts this cycle.',
                },
                components: { Field: '@/components/admin/InfoBanner' },
              },
            },
            {
              name: 'manager',
              type: 'relationship',
              relationTo: 'managers',
              // Conditionally required, not `required: true`: the pre-adoption stages
              // have no manager by definition and the field must stay *visible* there,
              // because assigning one and saving is how an event gets adopted.
              // `finished` is exempt too — a terminal stage sends no reminders.
              validate: (
                value: unknown,
                { data }: { data?: { verificationStage?: string | null } },
              ) => {
                const stage = data?.verificationStage
                return value || stage == null || isUnmanagedStage(stage)
                  ? true
                  : 'A manager is required — only unverified, denied or finished events can be unmanaged.'
              },
              // ⚠ Naming someone here grants them `atlas-event-manager` over
              // this event, so the write is itself a delegation — and the
              // assignee must not be able to pass it on, or disown the listing
              // their own grant comes from. See `eventManagerFieldAccess`.
              access: { update: eventManagerFieldAccess },
              admin: {
                description:
                  'Manager responsible for verifying this event. Type an email address to invite someone who has no account yet. Assigning a manager to an unverified or denied event adopts it: that verifies the listing and publishes it.',
                // The description, then the contacts table (#908). ⚠ The empty
                // `afterInput` makes Payload re-render it after a save.
                components: {
                  // The picker, plus an Invite option for an email address.
                  Field: '@/components/admin/ManagerPicker',
                  Description: MANAGER_CONTACTS,
                  afterInput: [],
                },
              },
            },
            stateMachineField(EVENT_MACHINE, {
              label: 'Verification',
              labels: VERIFICATION_STAGE_LABELS,
              // Pinned so it never collides with the drafts `_status` enum
              // (`enum_events_status`).
              enumName: 'enum_events_verification_stage',
              admin: {
                components: {
                  Field: '@/components/admin/VerificationStageField',
                  // Amber while the class is still up and needs someone, red once it is
                  // down or about to be.
                  Cell: {
                    path: '@/components/admin/PillCell',
                    clientProps: {
                      pills: {
                        unverified: 'warning',
                        denied: 'error',
                        verified: 'success',
                        reminded: 'warning',
                        escalated: 'warning',
                        urgent: 'error',
                        expired: 'error',
                        finished: 'light-gray',
                      },
                    } satisfies PillCellProps<VerificationStage>,
                  },
                },
              },
            }),
            logField({
              // Resets on every verification, which is why it is its own field rather
              // than accumulating like a registration's log. The name stays generic:
              // an event's history will grow past verification.
              description:
                'Current verification cycle — the verification that opened it plus each reminder sent. Reset on every verification.',
              // ⚠ Reminder entries record the address each went to, so the log reads as
              // the contacts table does (#908).
              read: eventContactsFieldAccess,
              // Also the reminder job's exactly-once marker: it reads these entries back
              // as data and skips a recipient already logged for this stage. The builders
              // emit these cells *alongside* `stage`, `level` and `manager`, and the row's
              // ⋯ menu shows what is not a column.
              columns: [
                { key: 'activity', label: 'Event' },
                { key: 'who', label: 'Who' },
                { key: 'delivery', label: 'Delivery' },
              ],
            }),
            {
              // The Wilson lower bound of registrant confirm/deny votes, in [0, 1], null
              // until the first vote. Nothing queries this indexed column today, but the
              // two indexes are cheap and dropping them costs a migration (#831). Only
              // `UserSubmissions/hooks/eventFeedback.ts` writes it.
              name: 'confidenceScore',
              label: 'Community Confidence',
              type: 'number',
              index: true,
              admin: {
                readOnly: true,
                // Shown pre-adoption only: `unverified` is where votes are collected, and
                // on a `denied` event the score is why it was taken down. Once adopted a
                // manager vouches instead, and the number becomes a stale artifact.
                condition: (data) => isPreAdoptionStage(data?.verificationStage),
                description:
                  'How strongly attendees confirm this event is real (0–1) — your check before adopting a listing, or why a denied one stays down. Rises with confirmations, falls with denials, and stays cautious while there are few votes. Blank until the first vote.',
              },
            },
          ],
        },
      ],
    },
    jsonField({
      // Advisory listing-quality recommendations (#609), in the sidebar, computed on
      // read. No refresh control: it would have to re-save the document, churning
      // `updatedAt` and the version history. Not localized — a localized field returns
      // only the active locale, so it could not say which language is missing a title.
      name: 'qualityReport',
      // Written by the hook below, never stored; the schema mirrors `EventQualityReport`
      // in `@/lib/eventQuality`. See `src/collections/AGENTS.md`.
      virtual: true,
      schemaTitle: 'EventQualityReport',
      schema: eventQualityReportZodSchema,
      label: false,
      admin: {
        position: 'sidebar',
        readOnly: true,
        components: { Field: '@/components/admin/EventQualityPanel' },
        // Labels live with the check definitions, so the code stays the
        // single source of truth. A new check cannot ship unlabeled.
        custom: {
          checksMetadata: EVENT_QUALITY_CHECK_METADATA,
          skipReasonLabels: SKIP_REASON_LABELS,
        },
      },
      hooks: { afterRead: [computeEventQualityReport] },
    }),
    {
      // Every machine-maintained value on the document, in one collapsed
      // drawer. None of these fields are editable. Hooks and the nightly job
      // write them. But hiding them outright, as before, meant the only way
      // to see why an event behaved as it did was to query the database.
      label: 'System',
      type: 'collapsible',
      admin: { initCollapsed: true },
      fields: [
        {
          // `stampPublicStatus` writes it on every save, so a value sent here is overwritten.
          name: 'publicStatus',
          label: 'Status',
          type: 'select',
          enumName: 'enum_events_public_status',
          required: true,
          defaultValue: 'draft',
          index: true,
          // ⚠ The order is the sort order: Postgres sorts an enum by its declaration.
          options: [
            { label: 'Public', value: 'public' },
            { label: 'Draft', value: 'draft' },
            { label: 'Expired', value: 'expired' },
            { label: 'Denied', value: 'denied' },
            { label: 'Finished', value: 'finished' },
            { label: 'Trashed', value: 'trashed' },
          ],
          custom: { derive: publicStatusOf },
          admin: {
            disableBulkEdit: true,
            readOnly: true,
            description: 'Whether people can see this class, and if not, why.',
            components: {
              Cell: {
                path: '@/components/admin/PillCell',
                clientProps: {
                  pills: {
                    public: 'success',
                    draft: 'light-gray',
                    expired: 'error',
                    denied: 'error',
                    finished: 'light-gray',
                    trashed: 'light-gray',
                  },
                } satisfies PillCellProps<PublicStatus>,
              },
            },
          },
        },
        {
          // Who sent this listing in: the registrant record that the public
          // submission flow upserts, or the system user for bulk imports.
          // For record-keeping and abuse tracking only. It grants no access.
          name: 'submitter',
          type: 'relationship',
          relationTo: 'users',
          admin: {
            readOnly: true,
            description: 'Who submitted this listing (record-keeping only).',
          },
        },
        contentChangedAtField(),
        {
          // The `should_update_status_at` analog that the job filters on
          // (`nextCheckAt <= now`). This watermark makes every lifecycle
          // transition reachable. See @/lib/eventVerification/watermark.
          name: 'nextCheckAt',
          type: 'date',
          // Indexed. The daily ExpireEvents sweep selects on
          // `nextCheckAt <= now`, so this is the one column it filters on.
          index: true,
          admin: {
            readOnly: true,
            description: 'When the nightly job will next act on this event.',
          },
        },
        {
          // A boolean, never a raw count, so a public `sahaj-atlas-client` can select
          // fullness without learning exact registration numbers. Stored, not computed
          // per read, so the geojson feed and list reads stay O(1). True only for
          // `sahaj-atlas` mode with a set limit the registration count has reached.
          name: 'registrationsFull',
          type: 'checkbox',
          defaultValue: false,
          admin: { readOnly: true, description: 'Registrations have reached the limit.' },
        },
        {
          // Whether the registration form offers a mailing-list opt-in (#1022).
          // Virtual, so a client switching its list on or off shows on the next
          // read. Null on list reads and system writes, like `qualityReport`:
          // only the widget's single-event read asks.
          name: 'offersMailingList',
          type: 'checkbox',
          virtual: true,
          custom: virtualFieldInputs('region'),
          admin: {
            readOnly: true,
            description:
              'Registrants are offered a mailing list: this region, one above it, or the website every other region falls back to has one switched on.',
          },
          hooks: {
            afterRead: [
              async ({ data, findMany, req }) => {
                if (findMany || req.context?.skipVerifyHook) return null
                return (await mailingListClientFor(req, relationId(data?.region))) != null
              },
            ],
          },
        },
        {
          // The subscribable calendar address for this class, so the widget's "Add to
          // calendar" menu gets it from the single-event read it already makes rather
          // than composing one (sydevs/SahajAtlasWeb#393).
          name: 'calendarFeedUrl',
          type: 'text',
          virtual: true,
          custom: virtualFieldInputs('_status', 'deletedAt', 'inactive', 'schedule', 'updatedAt'),
          admin: {
            readOnly: true,
            disableListColumn: true,
            disableListFilter: true,
            description:
              'Calendar address for this class. Anyone who has it can subscribe. ' +
              'The calendar uses the language selected on this page.',
          },
          hooks: {
            // ⚠ The token is the feed's only access control, so it is minted for a
            // single-document read alone: `findMany` here and `defaultPopulate` above
            // both withhold it, or every reader of a registration row would be handed
            // the class's calendar address.
            afterRead: [
              async ({ data, findMany, req }) => {
                if (findMany || !data?.id) return null
                // The feed's own rule, so no address is handed out for a class it
                // refuses or answers a cancellation for.
                if (calendarFeedAnswer(data, new Date()) !== 'live') return null
                const token = await signEventCalendarToken(
                  { eventId: Number(data.id) },
                  req.payload.secret,
                )
                // The language this document was read in. Calendar servers send none, so the
                // address must carry it.
                return `${getServerUrl()}/api/events/calendar/${token}.ics?locale=${localeForRead(req)}`
              },
            ],
          },
        },
        {
          // Open document-scope items, for list-view sorting and targeted
          // queries. A query pre-filter, not a score: the per-locale checks
          // read localized titles that a write hook cannot see, so a single
          // non-localized column cannot hold a correct cross-locale figure.
          name: 'qualityOpenCount',
          type: 'number',
          index: true,
          admin: { readOnly: true, description: 'Open listing-quality recommendations.' },
        },
        {
          // Which version of the check set produced `qualityOpenCount`, so a
          // stored count stays comparable across deploys. Stamped on every
          // write. Nothing re-stamps this in bulk: production is seeded by
          // the Atlas import, which writes through the same hook.
          name: 'qualityCheckVersion',
          type: 'number',
          admin: { readOnly: true, description: 'Check-set version the count was stamped from.' },
        },
        {
          type: 'row',
          fields: [
            {
              // The directory this class is synced from, and `syncId` its id there.
              // A partner reading our classes back skips any that carry one, so
              // neither side re-imports its own: an API client reads and filters
              // on both, and only an admin sees them here.
              name: 'syncSource',
              type: 'select',
              options: [...EVENT_SYNC_SOURCE_OPTIONS],
              access: { update: () => false },
              admin: {
                readOnly: true,
                condition: adminOnlyCondition,
                description: 'The directory this class is synced from.',
              },
            },
            {
              name: 'syncId',
              type: 'text',
              access: { update: () => false },
              admin: {
                readOnly: true,
                condition: adminOnlyCondition,
                description: "This class's id in that directory.",
              },
            },
          ],
        },
        systemMetaField({
          schemaTitle: 'EventSystemMeta',
          namespaces: {
            communityFeedback: communityFeedbackJsonSchema,
            sync: {
              type: 'object',
              description: 'What the last sync read from the source directory.',
              properties: {
                sourceUpdatedAt: {
                  type: 'string',
                  description:
                    "The source's own last-change time, so an unchanged class is neither fetched nor written.",
                },
                trashedAt: {
                  type: 'string',
                  description:
                    'The `deletedAt` the sync wrote when it trashed the class. A class in the trash with any other `deletedAt` was put there by a person, and the sync leaves it there.',
                },
              },
            },
          },
          admin: {
            // Raw internal state. Useful when debugging why an event was
            // ranked or denied. Noise for a region manager grooming a listing.
            condition: adminOnlyCondition,
            description: 'Raw system metadata (community vote tallies, and future internals).',
          },
        }),
      ],
    },
    // Off the lists: `publicStatus` answers for it, and a second "Status" would contradict it.
    {
      name: '_status',
      type: 'select',
      options: [],
      admin: { disableListColumn: true, disableListFilter: true },
    },
    ...legacyMigrationFields(),
  ],
}
