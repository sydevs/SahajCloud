import type { CollectionConfig } from 'payload'

import type { TreeListConfig } from '@/components/admin/TreeTable/config'
import { slugField, publicUrlFields } from '@/fields'
import { weMeditatePreviewUrl } from '@/lib/env'
import { livePreviewUrl } from '@/lib/livePreview/url'
import { loadServicePages, pagePlacement } from '@/lib/pageServices'
import { PAGE_TAGS } from '@/lib/pageTags'
import { fullRichTextEditor } from '@/lib/richEditor'
import { pageBlocks } from '@/lib/richEditor/blocks'
import { removeDanglingLexicalReferencesAfterRead } from '@/lib/richEditor/lexicalHooks'
import { adminOnlyFieldAccess } from '@/plugins/access'
import { virtualFieldInputs } from '@/plugins/virtualFields'

import { pageParentField } from './parentField'
import { buildPagePath, buildPageWebPath, homePageId } from './webPath'

export const Pages: CollectionConfig = {
  slug: 'pages',
  defaultPopulate: { appUrl: false },
  trash: true,
  admin: {
    group: 'Content',
    useAsTitle: 'title',
    defaultColumns: ['title', '_status'],
    // The tree draws the rows Payload already fetched for the page, so one page
    // holds the whole collection. Above this, the list pages and a page whose
    // parent fell on another page is drawn at the top level.
    pagination: { defaultLimit: 500, limits: [25, 50, 100, 250, 500] },
    // What bounds the read that page costs: without it Payload selects every
    // field of every row, and a page's address is walked per read (`webPath.ts`).
    enableListViewSelectAPI: true,
    // Read by that list view on the server, which is why it is `admin.custom`
    // rather than a client prop.
    custom: { tree: { parentField: 'parent' } } satisfies TreeListConfig,
    components: {
      views: { list: { Component: '@/components/admin/TreeTable/TreeListView' } },
    },
    livePreview: {
      // The real page, not a preview route: `buildPageWebPath` is the composer
      // `webPath` publishes, so the two cannot disagree; a page with no slug has
      // no address and lands on the explanation. ⚠ This re-resolves on every
      // autosave, so keep the ancestor walk, not `buildEventWebPath`'s tree load.
      url: async ({ data, locale, req }) =>
        livePreviewUrl({
          base: weMeditatePreviewUrl(),
          path: await buildPageWebPath({
            slug: data?.slug,
            parent: data?.parent,
            locale: locale.code,
            req,
          }),
        }),
    },
  },
  versions: {
    maxPerDoc: 3,
    drafts: {
      autosave: {
        interval: 60000, // 60 seconds
      },
      schedulePublish: true,
      // `_status` is stored per locale, so publishing German says nothing about
      // French, and `?locale=all&select[_status]=true` answers which languages a
      // page is live in — the `hreflang` contract WeMeditateWeb reads (#718).
      // Needs `experimental.localizeStatus` at the root, or Payload sanitises it back.
      localizeStatus: true,
    },
  },
  fields: [
    {
      type: 'tabs',
      tabs: [
        {
          label: 'Content',
          fields: [
            {
              name: 'title',
              type: 'text',
              required: true,
              localized: true,
            },
            {
              name: 'content',
              type: 'richText',
              localized: true,
              editor: fullRichTextEditor(pageBlocks),
              hooks: {
                afterRead: [removeDanglingLexicalReferencesAfterRead],
              },
            },
          ],
        },
      ],
    },
    {
      // Where each service's configuration places this page, and which one to
      // name it in. A table rather than a column: nothing stores it, and a
      // consumer reads the answer from `webUrl` and `appUrl`. First among the
      // sidebar fields, above the slug and parent that decide its address.
      name: 'availability',
      type: 'ui',
      label: 'Availability',
      admin: {
        position: 'sidebar',
        components: { Field: '@/components/admin/PageAvailability/PageAvailability' },
      },
    },
    slugField({
      useAsSlug: 'title',
      collectionSlug: 'pages',
      // The home page, served at `/`, keeps `''` — a WeMeditateWeb contract
      // (`src/globals/AGENTS.md`).
      blankAllowed: async ({ originalDoc, req }) => {
        if (originalDoc?.id == null) return false
        return (await homePageId(req)) === originalDoc.id
      },
    }),
    pageParentField,
    {
      // Not published-gated, unlike the three public links below: its reader is
      // the sidebar beside the picker above, which has to answer before anyone
      // publishes. Gating it would buy a consumer nothing either — a client
      // reads no unpublished page at all.
      name: 'path',
      type: 'text',
      virtual: true,
      // Declares what the hook reads, or an include-mode `select` naming `path`
      // alone strips `parent` before it runs and the field answers null (#1084).
      custom: virtualFieldInputs('slug', 'parent'),
      admin: {
        position: 'sidebar',
        readOnly: true,
        disableListColumn: true,
        disableListFilter: true,
        description: 'Where this page is served, as of the last save.',
      },
      hooks: {
        afterRead: [
          ({ data, req }) => buildPagePath({ slug: data?.slug, parent: data?.parent, req }),
        ],
      },
    },
    {
      name: 'author',
      type: 'relationship',
      relationTo: 'authors',
      admin: {
        position: 'sidebar',
        description: 'Article author (for article pages)',
      },
    },
    {
      name: 'featuredVideo',
      type: 'relationship',
      relationTo: 'videos',
      admin: {
        position: 'sidebar',
        description: 'Featured video displayed on this page',
      },
    },
    {
      name: 'tags',
      type: 'select',
      hasMany: true,
      options: PAGE_TAGS,
      admin: {
        position: 'sidebar',
      },
    },
    {
      // Document-level access: managers listed here can read + update this page
      // even without role-based access (see src/plugins/access/documentManagers.ts).
      // ⚠ Listing someone here also grants them the derived `page-editor` role
      // (config/roles.ts), so assigning editors stays admin-only.
      name: 'managers',
      type: 'relationship',
      relationTo: 'managers',
      hasMany: true,
      label: 'Page Editors',
      access: {
        update: adminOnlyFieldAccess,
      },
      admin: {
        position: 'sidebar',
        description: 'Managers who can edit this page without broader permissions.',
      },
    },
    // ⚠ **The segments are the ancestors' slugs, then this page's — and no tag.**
    // WeMeditateWeb routes a page at its nested address (sydevs/WeMeditateWeb#333),
    // and its sitemap publishes the same shape. No site has ever served a tag
    // segment: the legacy Rails site has `wisdom` only as a category index.
    ...publicUrlFields({
      // Raw `process.env`, deliberately: this callback runs per read, so the
      // late bind is what lets a spec stub the base with `vi.stubEnv`. The
      // guard already degrades to `null` rather than interpolating `undefined`,
      // which is the failure mode `serverEnv` exists to prevent elsewhere.
      web: (_ctx, path) =>
        process.env.WEMEDITATE_WEB_URL
          ? `${process.env.WEMEDITATE_WEB_URL}/${encodeURI(path)}`
          : null,
      app: 'wemeditate://',
      // Every deep link reads `slug`, and an include-mode `select` strips it
      // before the afterRead field hooks run, so `?select[webUrl]=true` answered
      // null for every published page (#1084). The factory adds `_status`;
      // `tags` is what places a page in a service (`exposeWhen`).
      inputs: ['slug', 'tags', 'parent'],
      buildPath: ({ platform, data, req }) => {
        // The app deep-links by bare slug: it hands `webUrl` to a WebView verbatim
        // for four config pages, so a nested one needs no app release, while
        // `appUrl` is a route the app resolves itself and stays one segment.
        // `buildPageWebPath` is shared with the live-preview panel, so neither drifts.
        if (platform === 'app') {
          return typeof data?.slug === 'string' && data.slug.length > 0 ? data.slug : null
        }
        return buildPageWebPath({ slug: data?.slug, parent: data?.parent, locale: req.locale, req })
      },
      // Beyond the factory's publish gate, each link needs its page placed in
      // that service by the service's own configuration — a `webUrl` for a page
      // the website never reads is an address that 404s.
      exposeWhen: async ({ platform, data, req }) =>
        pagePlacement(data ?? {}, await loadServicePages(req, platform)) !== null,
    }),
  ],
}
