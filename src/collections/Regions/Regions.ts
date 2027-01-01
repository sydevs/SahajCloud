import type { CollectionConfig } from 'payload'

import { createBreadcrumbsField } from '@payloadcms/plugin-nested-docs'
import { z } from 'zod'

import type { NewChildDocument } from '@/components/admin/NewChildDocumentButton/NewChildDocumentButton'
import type { DocumentTreeConfig } from '@/components/admin/TreeTable/DocumentTree'
import type { TreeTableTab } from '@/components/admin/TreeTable/TreeTableField'
import {
  defaultFromQueryParam,
  hideUntilCreated,
  idFromQueryParam,
  legacyMigrationFields,
  publicUrlFields,
  slugField,
} from '@/fields'
import { jsonField } from '@/fields/jsonField'
import { contentChangedAtField, stampContentChange } from '@/lib/atlas/contentChange'
import { getCanonicalUrl, requestedLocale } from '@/lib/atlas/ownerPages'
import { REGION_PAGE_FIELDS } from '@/lib/atlas/pageFields'
import { RESERVED_SEGMENTS } from '@/lib/atlas/reservedSegments'
import { revalidateAtlasSidebarHook } from '@/lib/atlasSidebar/cache'
import { regionLevelLabel } from '@/lib/atlasSidebar/sidebarModel'
import { deleteChildren } from '@/lib/cascadeDeletion'
import { serverEnv } from '@/lib/env/server'
import { livePreviewUrl } from '@/lib/livePreview/url'
import { isManualMapboxId } from '@/lib/mapbox/manualLocation'
import type { Region } from '@/payload-types'
import { ownedRegionFilterOptions, regionManagersFieldAccess } from '@/plugins/access'
import { virtualFieldInputs } from '@/plugins/virtualFields'

import { fillName } from './hooks/fillName'
import { fillRegionPoint } from './hooks/fillRegionPoint'
import { refuseDeleteWhileInUse } from './hooks/refuseDeleteWhileInUse'
import { requireCountryIsoCode } from './hooks/requireCountryIsoCode'
import { requireIsoCodeShape } from './hooks/requireIsoCodeShape'
import { requireParent } from './hooks/requireParent'
import { stampMovedRegion } from './hooks/stampMovedRegion'
import {
  ALLOWED_PARENT_LEVELS,
  AREA_LEVELS,
  canParent,
  levelTakesParent,
  REGION_LEVEL_OPTIONS,
} from './regionLevels'
import { regionShapeSchema, shapeOf } from './shapeOf'
import { buildRegionWebPath } from './webPath'

/**
 * Each coordinate field's own `condition`, so Payload keeps the columns nullable:
 * `required` applies only while the field is visible. A `required` field with no condition
 * would force a NOT NULL column and reject every Mapbox-identified region, whose point
 * `fillRegionPoint` looks up from its `mapboxId` instead.
 */
const isManualLocation = (data: Record<string, unknown>): boolean =>
  isManualMapboxId(data?.mapboxId)

/**
 * Shows a child tab once the document exists, and only where a node of one of
 * its `levels` may sit directly beneath this one.
 */
const childTabVisible =
  (levels: Region['level'][]) =>
  (data: Record<string, unknown>): boolean =>
    hideUntilCreated(data) && levels.some((level) => canParent(data?.level, level))

/**
 * Regions: the nested Sahaj Atlas geo tree. `@payloadcms/plugin-nested-docs`
 * injects `parent` and `breadcrumbs` (configured in payload.config.ts). All
 * fields apply uniformly to every level, venues included.
 */
export const Regions: CollectionConfig = {
  slug: 'regions',
  labels: { singular: 'Region', plural: 'Regions' },
  admin: {
    group: 'Classes',
    useAsTitle: 'label',
    defaultColumns: ['label', 'level'],
    groupBy: true,
    // A relationship cell on another list — the Events list's City / Venue
    // column — batch-fetches this collection whole, which costs a subquery
    // per join and the public-URL virtuals per page. With this on, that
    // batch selects `label` alone.
    enableListViewSelectAPI: true,
    // The tree draws the rows Payload already fetched for the page, so one page
    // holds the whole collection. Above this, the list pages and a row whose
    // parent fell on another page is drawn at the top level.
    pagination: { defaultLimit: 500, limits: [25, 50, 100, 250, 500] },
    components: {
      // The Events tab's heading carries the same link. The edit menu offers
      // it from every tab.
      edit: { editMenuItems: ['@/components/admin/EventImport/ImportClassesMenuItem'] },
      views: {
        list: {
          Component: {
            clientProps: { parentField: 'parent' } satisfies DocumentTreeConfig,
            path: '@/components/admin/TreeTable/TreeListView',
          },
        },
      },
    },
    // Live Preview loads the Atlas widget's /preview route (same contract as
    // Events — see Events.ts for the CORS and draft-unlock notes). Regions
    // have no drafts. The preview shows published data, plus unsaved form
    // edits streamed through Payload's postMessage sender.
    livePreview: {
      // An unsaved document has nothing to fetch yet. Returning null disables the panel.
      // The region's own map path, shared with `webPath` through
      // `buildRegionWebPath`.
      url: async ({ data, locale, req }) =>
        livePreviewUrl({
          base: serverEnv.SAHAJATLAS_URL,
          path: await buildRegionWebPath({ data, req }),
          params: { locale: locale.code },
        }),
      breakpoints: [{ label: 'Mobile', name: 'mobile', width: 390, height: 844 }],
      // Applies until an editor toggles the panel; their stored preference wins after that.
      openByDefault: true,
    },
  },
  // The venues join is recursive, over every descendant, and only the edit view
  // reads it. So a region hydrated through a relationship leaves it out, as
  // Meditations does its `tagAssignments`.
  defaultPopulate: {
    childrenVenues: false,
    // An outline runs to tens of kilobytes. Only a read that names it gets it.
    shape: false,
    bbox: false,
  },
  hooks: {
    beforeChange: [
      fillRegionPoint,
      requireCountryIsoCode,
      // `nameRegion` writes `name` after the save, and dates the page itself.
      stampContentChange({ ...REGION_PAGE_FIELDS, name: false }),
    ],
    // A region goes with every region beneath it, or not at all — in this
    // order, so nothing is deleted until the whole subtree has been checked.
    beforeDelete: [
      refuseDeleteWhileInUse,
      deleteChildren({ collection: 'regions', field: 'parent' }),
    ],
    // Clear the Atlas manager sidebar cache (region tree and counts) on any
    // region write.
    afterChange: [revalidateAtlasSidebarHook, fillName, stampMovedRegion],
    afterDelete: [revalidateAtlasSidebarHook],
  },
  fields: [
    {
      type: 'tabs',
      tabs: [
        {
          label: 'Details',
          fields: [
            {
              type: 'row',
              fields: [
                {
                  name: 'level',
                  type: 'select',
                  label: 'Type',
                  required: true,
                  defaultValue: defaultFromQueryParam('level', REGION_LEVEL_OPTIONS, 'country'),
                  options: [...REGION_LEVEL_OPTIONS],
                  admin: {
                    components: { Field: '@/components/admin/ToggleGroupField' },
                    // Per-value help text, rendered by ToggleGroupField's
                    // embedded SelectDescription (reads admin.custom.descriptions).
                    custom: {
                      descriptions: {
                        country: 'A country — the root of the geographic tree.',
                        region: 'A state, province, or other sub-national region.',
                        city: 'A city or town.',
                        venue:
                          'A place that hosts more than one class — a shared venue, whether a Sahaja Yoga centre or a library that lends its hall. (A venue used by a single event belongs in that event’s own address instead.)',
                      },
                    },
                  },
                },
                {
                  // Declared here so it sits in the main area rather than the sidebar the
                  // nested-docs plugin would use, with this `filterOptions` rather than the
                  // plugin's default. Unlike `breadcrumbs` below, the plugin never finds this
                  // one — see `parentFieldSlug` in REGION_NESTED_DOCS_CONFIG.
                  name: 'parent',
                  type: 'relationship',
                  relationTo: 'regions',
                  maxDepth: 1,
                  hooks: { beforeValidate: [requireParent] },
                  // A parent beside a level that takes none sits hidden in the form, and `requireParent` lets it save.
                  defaultValue: (args) =>
                    levelTakesParent(
                      defaultFromQueryParam('level', REGION_LEVEL_OPTIONS, 'country')(args),
                    )
                      ? idFromQueryParam('parent')(args)
                      : undefined,
                  filterOptions: async (args) => {
                    // Exactly one level up, except City (Country or Region).
                    // See ALLOWED_PARENT_LEVELS. A Country, or an unset
                    // level, has no valid parent. This also prevents cycles:
                    // a parent is never the same level or lower.
                    const level = args.data?.level
                    const allowed = levelTakesParent(level)
                      ? ALLOWED_PARENT_LEVELS[level]
                      : undefined
                    if (!allowed) return false
                    // For a region manager, also restrict to their owned subtree.
                    const levelFilter = { level: { in: allowed } }
                    const owned = await ownedRegionFilterOptions(args, args.data?.parent)
                    if (owned === true) return levelFilter
                    if (owned === false) return false
                    return { and: [levelFilter, owned] }
                  },
                  admin: {
                    // A country is the tree root, so it has no parent.
                    condition: (data) => levelTakesParent(data?.level),
                    description:
                      'The geographic parent of this node (a higher level). Every level but Country needs one.',
                  },
                },
              ],
            },
            {
              // The owning side of Managers.managedRegions, a join on this field. Optional:
              // most Atlas regions have no manager on file, and requiring one would block
              // the `managed_records` import.
              name: 'managers',
              type: 'relationship',
              relationTo: 'managers',
              hasMany: true,
              // ⚠ Listing someone here grants them `atlas-region-manager` over this region
              // and everything under it, so the write is itself a delegation.
              access: { update: regionManagersFieldAccess },
              admin: {
                description:
                  'Managers responsible for this region. Type an email address to invite someone who has no account yet.',
                // The description, then the contacts table (#908). ⚠ The empty
                // `afterInput` makes Payload re-render it after a save.
                components: {
                  // The picker, plus an Invite option for an email address.
                  Field: '@/components/admin/ManagerPicker',
                  Description: '@/components/admin/ManagerContacts',
                  afterInput: [],
                },
              },
            },
            {
              name: 'mapboxId',
              type: 'text',
              label: 'Location',
              required: true,
              // A real Mapbox feature id identifies exactly one region, and a manual location
              // gets a unique `manual-<id>` too (a uuid from the admin, a per-node key from
              // the importer), so the bare shared `'manual'` sentinel is never written here.
              unique: true,
              admin: {
                components: { Field: '@/components/admin/AddressSearchField' },
                custom: {
                  // Geocoding v6 holds no POI layer, so a venue is picked by its address
                  // rather than as a place. AddressSearchField reads this live off `level`.
                  searchTypesField: 'level',
                  searchTypesByValue: {
                    country: 'country',
                    region: 'region',
                    city: 'place,locality',
                    venue: 'address,street',
                  },
                  searchTypes: 'country,region,place,address', // fallback if level unset
                  populateLabel: true,
                  populateCountrySlug: true,
                  populateIsoCode: true,
                  allowManual: true,
                  // A country must be geocoded (no hand-entered coordinates).
                  allowManualByValue: { country: false },
                  placeholder: 'Search for location...',
                },
                description:
                  'Search for this place (country, region, city, or venue) to set its geographic identity, or "Enter manually" to provide your own coordinates.',
              },
            },
            {
              type: 'row',
              fields: [
                {
                  name: 'label',
                  type: 'text',
                  label: 'Internal Name',
                  required: true,
                  // Only meaningful once a location is chosen: AddressSearchField populates
                  // it from the picked place. Hidden until `mapboxId` has any value, manual
                  // or a real Mapbox id, which keeps the column nullable too.
                  admin: {
                    condition: (data) => !!data?.mapboxId,
                    description: 'Only shown inside SahajCloud. Visitors see the Name below.',
                  },
                },
                {
                  name: 'name',
                  type: 'text',
                  // Written by `fillName` (`nameRegion`), never by an editor.
                  localized: true,
                  access: { create: () => false, update: () => false },
                  admin: {
                    readOnly: true,
                    condition: (data) => !!data?.name,
                    description:
                      'What visitors see in this language: Mapbox’s name, or the Internal Name where Mapbox has none. Choose another place to change it.',
                  },
                },
                {
                  name: 'subtitle',
                  type: 'text',
                  admin: {
                    description:
                      'An alternate name for this region, or the towns in this area, e.g. "Bangalore" or "Mississauga, Brampton".',
                    condition: (data) =>
                      ['city', 'venue'].includes(data?.level as string) && !!data.label,
                  },
                },
              ],
            },
            {
              type: 'row',
              admin: { condition: isManualLocation },
              fields: [
                {
                  name: 'latitude',
                  type: 'number',
                  required: true,
                  admin: { condition: isManualLocation },
                },
                {
                  name: 'longitude',
                  type: 'number',
                  required: true,
                  admin: { condition: isManualLocation },
                },
                {
                  name: 'radius',
                  type: 'number',
                  required: true,
                  admin: { description: 'Radius in meters.', condition: isManualLocation },
                },
              ],
            },
            jsonField({
              name: 'shape',
              schemaTitle: 'RegionShape',
              schema: regionShapeSchema,
              // Computed from Natural Earth files kept in the repo (`./shapeOf.ts`), so nobody
              // edits it and no row stores it.
              virtual: true,
              custom: virtualFieldInputs('level', 'isoCode'),
              hooks: { afterRead: [({ siblingData }) => shapeOf(siblingData)] },
              admin: { disabled: true },
            }),
            // Filled by `fillRegionPoint`, so nobody edits it (docs/rules/api-clients.md).
            jsonField({
              name: 'bbox',
              schemaTitle: 'RegionBbox',
              schema: z
                .tuple([z.number(), z.number(), z.number(), z.number()])
                .nullable()
                .describe(
                  '`[west, south, east, north]`, WGS84: Mapbox’s own box for the place, or the box round a manual location’s circle, grown about its centre to at least 1 km a side. ⚠ West exceeds east where the box crosses the antimeridian. Null for a venue, and where Mapbox gives none.',
                ),
              admin: { disabled: true },
            }),
          ],
        },
        {
          label: 'Events',
          admin: { condition: hideUntilCreated },
          fields: [
            {
              name: 'events',
              type: 'join',
              collection: 'events',
              // The stored answer, and all an API reader gets: the classes
              // held directly against this node. The tab renders the whole
              // subtree instead — RegionEvents owns that widening, and the
              // "Import classes" heading, which it renders as its own Label.
              on: 'region',
              defaultLimit: 50,
              admin: {
                // `level` is constant within a subtree only for a venue, so
                // name the city or venue each class is actually held at.
                defaultColumns: ['label', 'region', 'publicStatus', 'verificationStage'],
                components: { Field: '@/components/admin/RegionEvents' },
              },
            },
          ],
        },
        {
          label: 'Regions & Cities',
          // On the tab, not on the `ui` field below: a `ui` field's `admin`
          // carries no description, and Payload draws a tab's above its fields.
          admin: {
            condition: childTabVisible(AREA_LEVELS),
            description: 'Regions and cities anywhere beneath this one.',
          },
          fields: [
            {
              // Not a join: a join's table orders rows by a sort, and this one
              // nests each city under its region.
              name: 'areas',
              type: 'ui',
              admin: {
                custom: {
                  collectionSlug: 'regions',
                  // A breadcrumb trail holds every ancestor, so this matches the
                  // whole subtree rather than the direct children `parent` gives.
                  descendantsField: 'breadcrumbs.doc',
                  emptyLabel: 'No regions or cities here yet.',
                  levelField: 'level',
                  newChildren: AREA_LEVELS.map((level) => ({
                    label: `New ${regionLevelLabel(level)}`,
                    params: { level },
                    under: ALLOWED_PARENT_LEVELS[level] ?? [],
                  })),
                  parentField: 'parent',
                  // `level` sorts in REGION_LEVEL_OPTIONS order, so regions lead.
                  sort: ['level', 'label'],
                  where: { level: { in: AREA_LEVELS } },
                } satisfies TreeTableTab,
                components: { Field: '@/components/admin/TreeTable/TreeTableField' },
              },
            },
          ],
        },
        {
          label: 'Venues',
          admin: { condition: childTabVisible(['venue']) },
          fields: [
            {
              name: 'addVenue',
              type: 'ui',
              admin: {
                custom: {
                  collectionSlug: 'regions',
                  label: 'New Venue',
                  params: { level: 'venue' },
                } satisfies NewChildDocument,
                components: { Field: '@/components/admin/NewChildDocumentButton' },
              },
            },
            {
              name: 'childrenVenues',
              // The tab already names it.
              label: false,
              type: 'join',
              collection: 'regions',
              // A breadcrumb trail holds every ancestor, so this selects
              // descendants at any depth, where `parent` would give only direct
              // children. Payload indexes the nested column itself.
              on: 'breadcrumbs.doc',
              where: { level: { equals: 'venue' } },
              defaultLimit: 50,
              admin: {
                // The native "Add New" button seeds the `on` field
                // (breadcrumbs.doc), which is useless here. `addVenue`
                // replaces it.
                allowCreate: false,
                // `level` is constant here, so `parent` earns the column.
                defaultColumns: ['label', 'parent'],
                description: 'Venues anywhere beneath this one.',
              },
            },
          ],
        },
      ],
    },
    {
      // The identifiers a pick in Location fills in, which an editor rarely
      // touches. An unnamed collapsible adds no data path.
      label: 'System',
      type: 'collapsible',
      admin: { initCollapsed: true },
      fields: [
        // A stable, URL-friendly identity for Sahaj Atlas routing; without it a region
        // exposes only an opaque `mapboxId`. `collectionSlug` adds the app-layer uniqueness
        // a tree with duplicate names needs — Georgia the country versus the US state,
        // which the Atlas importer slugs apart.
        slugField({
          useAsSlug: 'label',
          collectionSlug: 'regions',
          reservedSlugs: RESERVED_SEGMENTS,
          description:
            'Stable identifier for Atlas routing (auto-generated from {sourceField}). Picking a country fills it with that country\'s code. Cannot be a route word such as "world", "search" or "calendar".',
          overrides: (field) => {
            // The importer disambiguates duplicate names (`georgia` / `georgia-united-states`),
            // and an on-by-default checkbox would rewrite those back to the colliding
            // `slugify(label)` on any save — the nested-docs cascade over descendants included.
            // New regions still get an auto-slug from the create hook.
            if (field.fields[0].type === 'checkbox') {
              field.fields[0].defaultValue = false
            }
            return field
          },
        }),
        {
          name: 'isoCode',
          type: 'text',
          label: 'ISO code',
          unique: true,
          hooks: { beforeValidate: [requireIsoCodeShape] },
          admin: {
            condition: (data) => data?.level === 'country' || data?.level === 'region',
            description:
              "Two-letter country code (IN) or ISO 3166-2 state code (IN-MH), filled in from the location you pick. Required for a country; leave a state's empty if it has none.",
          },
        },
      ],
    },
    // Declared here so plugin-nested-docs reuses the field rather than injecting its own,
    // which is what lets it be hidden. `localized: false` overrides the plugin's default:
    // a per-locale trail resolves nothing on a `breadcrumbs.doc` reverse-lookup — the child
    // tabs above, the descendant query in documentManagers.ts — in a locale that wrote none.
    createBreadcrumbsField('regions', { localized: false, admin: { hidden: true } }),
    // The canonical Atlas web path and URL: the ancestor slug chain including this region
    // (`/belgium/flanders/antwerp`), built from the breadcrumbs above. Regions have no
    // `_status`, so `requirePublished: false` exposes `webPath` and `webUrl`; `appUrl` is
    // null, as there is no Atlas app deep-link.
    ...publicUrlFields({
      // Per-region base (#634): the client that owns this region, or its
      // nearest owning ancestor, on its own domain, falling back to the We
      // Meditate surface. Not `SAHAJATLAS_URL`, which is `noindex` by policy.
      // The region a client claims is its mount page itself (#1384).
      web: ({ data, req }, path) =>
        getCanonicalUrl(
          req,
          typeof data?.id === 'number' ? data.id : null,
          path,
          requestedLocale(req),
        ),
      // Shared with the live-preview panel through `buildRegionWebPath`, so
      // the published URL and the previewed one cannot drift.
      buildPath: buildRegionWebPath,
      requirePublished: false,
      // Nothing to put back: the breadcrumb path is resolved from `id`, which
      // every `select` returns, and there is no `_status` to gate on.
      inputs: [],
    }),
    contentChangedAtField(),
    ...legacyMigrationFields(),
  ],
}
