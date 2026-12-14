import type { CollectionConfig } from 'payload'

import { createBreadcrumbsField } from '@payloadcms/plugin-nested-docs'
import { z } from 'zod'

import { hideUntilCreated, legacyMigrationFields, publicUrlFields, slugField } from '@/fields'
import { jsonField } from '@/fields/jsonField'
import { getCanonicalUrl } from '@/lib/atlas/ownerPages'
import { RESERVED_SEGMENTS } from '@/lib/atlas/reservedSegments'
import { revalidateAtlasSidebarHook } from '@/lib/atlasSidebar/cache'
import { deleteChildren } from '@/lib/cascadeDeletion'
import { serverEnv } from '@/lib/env/server'
import { livePreviewUrl } from '@/lib/livePreview/url'
import { isManualMapboxId } from '@/lib/mapbox/manualLocation'
import { requestedLocale } from '@/lib/utilities/requestLocale'
import type { Region } from '@/payload-types'
import { ownedRegionFilterOptions, regionManagersFieldAccess } from '@/plugins/access'
import { virtualFieldInputs } from '@/plugins/virtualFields'

import { fillRegionPoint } from './hooks/fillRegionPoint'
import { queueEventLabelRefresh } from './hooks/queueEventLabelRefresh'
import { refuseDeleteWhileInUse } from './hooks/refuseDeleteWhileInUse'
import { requireCountryIsoCode } from './hooks/requireCountryIsoCode'
import { requireIsoCodeShape } from './hooks/requireIsoCodeShape'
import { requireParent } from './hooks/requireParent'
import { ALLOWED_PARENT_LEVELS, levelTakesParent, REGION_LEVEL_OPTIONS } from './regionLevels'
import { regionShapeSchema, shapeOf } from './shapeOf'
import { buildRegionWebPath } from './webPath'

/**
 * Manual coordinates apply only to nodes whose location was entered by
 * hand: a `manual`-prefixed `mapboxId` (see isManualMapboxId). A
 * Mapbox-identified node's point is looked up from its id by the
 * `fillRegionPoint` hook. This is used as each coordinate field's own
 * `condition`, so Payload keeps the columns nullable — the field is `required`
 * only when visible. A `required` field with no condition of its own would
 * force a NOT NULL column, and reject every Mapbox-identified region.
 */
const isManualLocation = (data: Record<string, unknown>): boolean =>
  isManualMapboxId(data?.mapboxId)

/**
 * Condition for a per-level `children` join. It shows the tab only once the
 * document exists, and only when the current node's level is an allowed
 * parent of `childLevel` (the inverse of ALLOWED_PARENT_LEVELS). So the
 * Venues tab appears only under a City, never a Country or Region, and a
 * venue (a leaf) shows no child tabs at all.
 */
const childLevelVisible = (childLevel: Region['level']) => {
  const parentLevels: string[] = ALLOWED_PARENT_LEVELS[childLevel] ?? []
  return (data: Record<string, unknown>): boolean =>
    hideUntilCreated(data) && parentLevels.includes(data?.level as string)
}

/**
 * One tab per child level. Each holds a single `join` on the denormalized
 * `breadcrumbs` ancestor path, not `parent`, so it lists every descendant at
 * that level, not just direct children. It is filtered to the level, and
 * shown only when it is a valid child of the current node
 * (`childLevelVisible`). A Country sees all three tabs. A venue (a leaf)
 * sees none.
 */
const CHILD_LEVEL_TABS = [
  {
    level: 'region',
    label: 'Regions',
    name: 'childrenRegions',
    description: 'Region-level nodes anywhere beneath this one.',
  },
  {
    level: 'city',
    label: 'Cities',
    name: 'childrenCities',
    description: 'Cities anywhere beneath this one.',
  },
  {
    level: 'venue',
    label: 'Venues',
    name: 'childrenVenues',
    description: 'Venues anywhere beneath this one.',
  },
] as const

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
    useAsTitle: 'name',
    defaultColumns: ['name', 'level'],
    groupBy: true,
    // A relationship cell on another list — the Events list's City / Venue
    // column — batch-fetches this collection whole, which costs four join
    // subqueries and the public-URL virtuals per page. With this on, that
    // batch selects `name` alone.
    enableListViewSelectAPI: true,
    components: {
      // The Events tab's heading carries the same link. The edit menu offers
      // it from every tab.
      edit: { editMenuItems: ['@/components/admin/EventImport/ImportClassesMenuItem'] },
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
    },
  },
  // The child joins below are recursive, over all descendants via
  // breadcrumbs.doc. So skip them when a region is hydrated through a
  // relationship (depth 1 or more) elsewhere. They render only in the
  // single-document edit view, and have no relationship or API consumer.
  // This mirrors Meditations' `{ tagAssignments: false }`.
  defaultPopulate: {
    childrenRegions: false,
    childrenCities: false,
    childrenVenues: false,
    // An outline runs to tens of kilobytes. Only a read that names it gets it.
    shape: false,
    bbox: false,
  },
  hooks: {
    beforeChange: [fillRegionPoint, requireCountryIsoCode],
    // A region goes with every region beneath it, or not at all — in this
    // order, so nothing is deleted until the whole subtree has been checked.
    beforeDelete: [
      refuseDeleteWhileInUse,
      deleteChildren({ collection: 'regions', field: 'parent' }),
    ],
    // Clear the Atlas manager sidebar cache (region tree and counts) on any
    // region write.
    afterChange: [revalidateAtlasSidebarHook, queueEventLabelRefresh],
    afterDelete: [revalidateAtlasSidebarHook],
  },
  fields: [
    {
      // Renders nothing. It seeds level and parent from the URL when the
      // Atlas sidebar's "add child region" (+) links open the create form.
      name: 'createPrefill',
      type: 'ui',
      admin: { components: { Field: '@/components/admin/RegionCreatePrefill' } },
    },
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
                  defaultValue: 'country',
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
                  // Declared here so it sits in the main area rather than the
                  // sidebar the nested-docs plugin would put it in, with this
                  // `filterOptions` rather than the plugin's default. Unlike
                  // `breadcrumbs` below, the plugin never finds this one — see
                  // `parentFieldSlug` in REGION_NESTED_DOCS_CONFIG.
                  name: 'parent',
                  type: 'relationship',
                  relationTo: 'regions',
                  maxDepth: 1,
                  hooks: { beforeValidate: [requireParent] },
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
              // The owning side of Managers.managedRegions, a join on this
              // field. The Atlas `managed_records` import populates it.
              // Optional: most Atlas regions have no manager on file, so
              // requiring it would block the import. Managers are assigned
              // where they exist.
              //
              // ⚠ Listing someone here grants them `atlas-region-manager` over
              // this region and everything under it, so the write is itself a
              // delegation — see `regionManagersFieldAccess`.
              name: 'managers',
              type: 'relationship',
              relationTo: 'managers',
              hasMany: true,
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
              // A real Mapbox feature id identifies exactly one region.
              // Manual locations also satisfy this: each gets a unique
              // `manual-<id>` (the admin generates a uuid, and the importer
              // a per-node key), so the bare shared `'manual'` sentinel is
              // never written here.
              unique: true,
              admin: {
                components: { Field: '@/components/admin/AddressSearchField' },
                custom: {
                  // Scope the search to what each level resolves to: a
                  // country, a region or state, a city, or a venue — which
                  // Geocoding v6 holds no POI layer for, so it is picked by
                  // its address. AddressSearchField reads this live off the
                  // `level` field.
                  searchTypesField: 'level',
                  searchTypesByValue: {
                    country: 'country',
                    region: 'region',
                    city: 'place,locality',
                    venue: 'address,street',
                  },
                  searchTypes: 'country,region,place,address', // fallback if level unset
                  populateName: true,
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
              name: 'isoCode',
              type: 'text',
              label: 'ISO code',
              unique: true,
              hooks: { beforeValidate: [requireIsoCodeShape] },
              admin: {
                condition: (data) => data?.level === 'country' || data?.level === 'region',
                description:
                  "A country's two-letter ISO code, such as IN for India, or a state's ISO 3166-2 code, such as IN-MH for Maharashtra or FR-IDF for Île-de-France. Filled in from the location you pick. The atlas outlines the place from it. No two regions share a code. A country must have one. Leave a state's empty where no code names it, such as a grouping of counties.",
              },
            },
            {
              type: 'row',
              fields: [
                {
                  name: 'name',
                  type: 'text',
                  required: true,
                  // Only meaningful once a location is chosen. AddressSearchField
                  // populates the name from the picked place. Hidden, and — per
                  // the conditional-validation rule — not required and kept
                  // nullable, until `mapboxId` has any value, manual or a real
                  // Mapbox id.
                  admin: { condition: (data) => !!data?.mapboxId },
                },
                {
                  name: 'subtitle',
                  type: 'text',
                  admin: {
                    description: 'Text that appears below the region name in listings',
                    condition: (data) =>
                      ['city', 'venue'].includes(data?.level as string) && !!data.name,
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
                defaultColumns: ['title', 'region'],
                components: { Field: '@/components/admin/RegionEvents' },
              },
            },
          ],
        },
        // Reverse side of the tree, one tab per child level (see
        // CHILD_LEVEL_TABS). Valid parents per level live in
        // ALLOWED_PARENT_LEVELS, so each tab shows only once the document
        // exists AND the current node is an allowed parent of that level.
        // `childLevelVisible` (on the tab) folds both checks together, and
        // `where` filters the join to that single level. A Country shows
        // Regions and Cities. A Region shows Cities. A City shows Venues. A
        // venue (a leaf) shows none.
        ...CHILD_LEVEL_TABS.map(({ level, label, name, description }) => {
          // Singular human label for the "New …" button, for example venue → "Venue".
          const levelLabel =
            REGION_LEVEL_OPTIONS.find((option) => option.value === level)?.label ?? label
          return {
            label,
            admin: { condition: childLevelVisible(level) },
            fields: [
              {
                // A "New <Level>" link above the table, pre-filled with the
                // right level and parent, through the create-page query
                // params RegionCreatePrefill reads. The recursive join
                // cannot carry that through its native, disabled "Add New".
                name: `${name}Add`,
                type: 'ui' as const,
                admin: {
                  custom: { childLevel: level, levelLabel },
                  components: { Field: '@/components/admin/AddChildRegionButton' },
                },
              },
              {
                name,
                // The tab already names it (Regions, Cities, or Venues). The
                // field's own "Children …" heading is redundant, so suppress it.
                label: false as const,
                type: 'join' as const,
                collection: 'regions' as const,
                // Join on the denormalized ancestor path, not `parent`. A
                // join is a single reverse-lookup, so `on: 'parent'` would
                // return only direct children. Every node's breadcrumb trail
                // holds all of its ancestors, from root to self, so a
                // `breadcrumbs.doc` match on this node selects every
                // descendant at any depth. The per-level `where` scopes each
                // tab to one level. Self-exclusion does not come from
                // `where` alone. It also comes from `childLevelVisible`, the
                // tab condition: it shows a tab only when the node's level
                // is a strict ancestor of `level`, so the node's own row, at
                // the node's own level, never matches the filter. Read
                // outside that gating, the bare field would include a
                // same-level node — moot, since these fields have no API
                // consumer. (Payload's sanitizer supports a relationship
                // nested in a localized array, and auto-indexes the column.
                // See sanitizeJoinField.)
                on: 'breadcrumbs.doc',
                where: { level: { equals: level } },
                // Result sets are larger now (all descendants), so paginate.
                defaultLimit: 50,
                admin: {
                  // The native "Add New" button seeds the `on` field
                  // (breadcrumbs.doc), which is useless here, so hide it.
                  // The AddChildRegionButton above replaces it with a level-
                  // and parent-prefilled create link.
                  allowCreate: false,
                  // `level` is constant within a tab, filtered above, so
                  // surface `parent` instead. It shows where each
                  // descendant sits.
                  defaultColumns: ['name', 'parent'],
                  description,
                },
              },
            ],
          }
        }),
      ],
    },
    // A stable, URL-friendly identity for Sahaj Atlas routing. Without it, a
    // region exposes only an opaque `mapboxId` and a display `name`.
    // Required, unique, and indexed, all hardcoded by the helper.
    // `collectionSlug` adds app-layer uniqueness validation. A handful of
    // regions share a `name` across the tree (for example Georgia the
    // country versus the US state), so the Atlas importer assigns
    // collision-free slugs, instead of the bare `name`.
    slugField({
      useAsSlug: 'name',
      collectionSlug: 'regions',
      reservedSlugs: RESERVED_SEGMENTS,
      description:
        'Stable identifier for Atlas routing (auto-generated from {sourceField}). Picking a country fills it with that country\'s code. Cannot be a route word such as "world", "search" or "calendar".',
      overrides: (field) => {
        // generateSlug defaults OFF for regions. The slugField default keeps
        // native letters (Москва → "москва"), so this is not about empty
        // slugs. The importer assigns
        // *disambiguated* slugs for duplicate names (Georgia the country
        // versus the US state → `georgia` / `georgia-united-states`), and an
        // on-by-default checkbox would rewrite those back to the bare,
        // colliding `slugify(name)` on any save, including the nested-docs
        // breadcrumb cascade that re-saves descendants. New regions still
        // get an auto-slug: the create hook fills it from `name`,
        // regardless of the checkbox. Off also keeps the
        // column default off, so the production backfill of existing rows
        // stays cascade-safe.
        if (field.fields[0].type === 'checkbox') {
          field.fields[0].defaultValue = false
        }
        return field
      },
    }),
    // plugin-nested-docs populates breadcrumbs. Defining the field here, at
    // the top level, makes the plugin reuse it instead of injecting its own,
    // which lets us hide it. It is an internal denormalization, not
    // something managers edit.
    //
    // `localized: false` overrides the plugin's localized-by-default. Region
    // `name` (the breadcrumb label) is not localized, so the trail is
    // identical in every locale. Keeping it localized would partition it
    // per locale, and break any reverse-lookup on `breadcrumbs.doc` in a
    // locale where the trail was not written. The recursive child joins
    // above would return nothing, and the document-manager descendant query
    // (documentManagers.ts) would resolve zero descendants. Non-localized
    // makes this one denormalized path locale-stable. (The joins key on
    // `doc` id, which is locale-invariant. If `name` ever becomes localized,
    // only the hidden breadcrumb labels would go stale.)
    createBreadcrumbsField('regions', { localized: false, admin: { hidden: true } }),
    // The canonical Atlas web path and URL: the ordered ancestor slug chain
    // that includes this region (`/belgium/flanders/antwerp`), built from
    // the breadcrumbs above. Region-optional and venue-optional shapes
    // collapse naturally, because they reflect actual ancestry. Regions have
    // no `_status`, so `requirePublished: false` exposes `webPath` and
    // `webUrl`. (`appUrl` is null. There is no Atlas app deep-link.)
    ...publicUrlFields({
      // Per-region base (#634): the client that owns this region, or its
      // nearest owning ancestor, on its own domain, falling back to the We
      // Meditate surface. Not `SAHAJATLAS_URL`, which is `noindex` by policy.
      // The region a client claims is its mount page itself (#1384).
      // On the page the read asked for in its own `?locale=`, else the owner's
      // setup page (#1391).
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
    ...legacyMigrationFields(),
  ],
}
