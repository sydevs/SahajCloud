import type { GlobalConfig } from 'payload'

import { availableLocalesField } from '@/fields/availableLocalesField'
import { weMeditatePreviewUrl } from '@/lib/env'
import { livePreviewUrl } from '@/lib/livePreview/url'
import { SERVICE_PAGE_TAGS_FIELD } from '@/lib/pageServices'
import { PAGE_TAGS } from '@/lib/pageTags'

export const WeMeditateWebConfig: GlobalConfig = {
  slug: 'wm-web-config',
  admin: {
    group: 'WeMeditate Web',
    livePreview: {
      // The site root, which is what this global configures. It used to
      // resolve `homePage` and preview that page by id — a data-dependent URL,
      // which #708 established re-resolves on every save and clobbers a
      // repointed panel. The root renders the home page anyway.
      url: ({ locale }) =>
        livePreviewUrl({
          base: weMeditatePreviewUrl(),
          // Trailing slash for the same reason as the translations global:
          // a relative target must resolve under the locale, not beside it.
          path: locale.code === 'en' ? '' : `${locale.code}/`,
          // Without this the consumer falls back to "the route's own primary
          // document", and reads drafts for the home *page* rather than for
          // the config global being edited. `wm-web-config` is a declared
          // scope in WeMeditateWeb's closed set; this is its only emitter.
          params: { scope: 'wm-web-config' },
        }),
    },
    // The session is scoped, so the consumer mounts no subscriber and answers
    // no handshake. A watchdog over it would call a working preview blocked.
    custom: { livePreviewSubscribes: false },
  },
  // ⚠ Distinct across the three projects: payload-oapi names a global's components after its
  // label, and a shared name fails the whole OpenAPI document (docs/rules/openapi.md).
  label: 'Web Configuration',
  fields: [
    {
      name: 'homePage',
      label: 'Home Page',
      type: 'relationship',
      relationTo: 'pages',
      required: true,
      // The site root sits under nothing. `pages` refuses the home page a
      // parent, but only from its own side — pointing this field at a page that
      // is already nested is the other ordering, and composes `section/` as the
      // root's address.
      filterOptions: { parent: { exists: false } },
      admin: {
        description:
          'The page the site serves at its root. Only a page that sits under no other page can ' +
          'be chosen — the root has no address above it.',
      },
    },
    availableLocalesField({
      translationsSlug: 'wm-web-translations',
      description:
        'Languages We Meditate is offered in. Drives the site’s language picker and the ' +
        'hreflang links on every page. A language can only be selected once code carries ' +
        'machine translations for it — ask a developer to add them. Publishing the ' +
        'translations global in a language releases editors’ overrides, and does not open ' +
        'this gate.',
    }),
    {
      name: 'audiences',
      type: 'relationship',
      relationTo: 'audiences',
      hasMany: true,
      required: true,
      minRows: 1,
      admin: {
        description:
          'Audience(s) the public We Meditate Web site targets for audience-gated content (e.g. related lectures). ' +
          'The site has no per-user login, so this fixed set is what it passes as the `audiences` param.',
      },
    },
    {
      name: 'featuredPages',
      type: 'relationship',
      relationTo: 'pages',
      hasMany: true,
      minRows: 2,
      maxRows: 3,
      required: true,
      admin: {
        description: 'Select 2-3 pages to feature in the website header and footer.',
      },
    },
    {
      name: 'featuredArticles',
      type: 'relationship',
      relationTo: 'pages',
      hasMany: true,
      minRows: 2,
      required: true,
      admin: {
        description: 'Select 2 or more article pages to feature in the website header dropdown.',
      },
    },
    {
      name: 'classPages',
      type: 'relationship',
      relationTo: 'pages',
      hasMany: true,
      maxRows: 5,
      admin: {
        description:
          'Select up to 5 pages for seekers to start meditating. The first one will be featured in the header. (eg. Classes Near Me, Online Meditations, Recorded Meditations, WeMeditate App',
      },
    },
    {
      name: 'knowledgePages',
      type: 'relationship',
      relationTo: 'pages',
      hasMany: true,
      maxRows: 5,
      admin: {
        description:
          'Select up to 5 pages for seeker to learn more about meditation. (eg. Shri Mataji, Kundalini, Subtle System, etc)',
      },
    },
    {
      name: 'infoPages',
      type: 'relationship',
      relationTo: 'pages',
      hasMany: true,
      maxRows: 5,
      admin: {
        description:
          'Select up to 5 meta pages about the website. eg. Privacy Notice, Contact Form, etc.',
      },
    },
    {
      // The site owns two detail routes in code — a meditation's page and a
      // talk's — so neither can carry a `parent` of its own. Naming the page
      // each sits under is what lets the site give them an address and a
      // breadcrumb trail. No `parent`, because a route the site builds is
      // mounted at the named page, not beneath it.
      name: 'indexPages',
      type: 'group',
      label: 'Index Pages',
      fields: [
        {
          name: 'meditations',
          type: 'relationship',
          relationTo: 'pages',
          filterOptions: { slug: { equals: 'meditations' }, parent: { exists: false } },
          admin: {
            description:
              'The site shows this page as the parent of every meditation page. Only a page ' +
              'whose slug is “meditations” and that sits under no other page can be chosen.',
          },
        },
        {
          name: 'lectures',
          type: 'relationship',
          relationTo: 'pages',
          filterOptions: { slug: { equals: 'lectures' }, parent: { exists: false } },
          admin: {
            description:
              'The site shows this page as the parent of every talk page. Only a page whose ' +
              'slug is “lectures” and that sits under no other page can be chosen.',
          },
        },
      ],
    },
    // ⚠ Every page field above also places its pages on the website, beside
    // these tags: an API key in the website's project reads no other page
    // (`src/lib/pageServices`, `docs/rules/access.md`).
    {
      name: SERVICE_PAGE_TAGS_FIELD,
      label: 'Page tags',
      type: 'select',
      hasMany: true,
      options: PAGE_TAGS,
      admin: {
        description:
          'Published pages carrying any of these tags belong to the website, as well as every ' +
          'page this configuration names. Each page says where it is available.',
      },
    },
  ],
}
