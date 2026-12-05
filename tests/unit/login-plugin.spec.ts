/**
 * `loginPlugin`'s wiring (#837, #847).
 *
 * The property under test is **which collections the plugin touches, and what
 * it does to the ones it leaves alone**. Every failure here is silent at
 * runtime: a replaced `endpoints` array deletes the project switcher, a missed
 * collection produces a 404 nobody reads as a config bug, and a slug nobody
 * declared would take the whole config down at boot if it threw.
 *
 * Folded by hand rather than by booting Payload — the plugin is a pure function
 * over a config, and it runs *before* `sanitizeConfig`, which is the state these
 * assertions have to reproduce (`endpoints` still `undefined`).
 */
import type { CollectionConfig, Config, Endpoint, Plugin } from 'payload'

import { describe, expect, it } from 'vitest'

import { loginPlugin, type LoginCollectionConfig } from '@/plugins/login'

const managers: LoginCollectionConfig = {
  slug: 'managers',
  requestPagePath: '/admin/login',
}

const setProject: Endpoint = { path: '/set-project', method: 'post', handler: () => new Response() }

/** A collection as a plugin sees it: pre-`sanitizeConfig`. */
function collection(slug: string, endpoints?: Endpoint[]): CollectionConfig {
  return { slug, fields: [{ name: 'email', type: 'email' }], ...(endpoints ? { endpoints } : {}) }
}

function fold(plugin: Plugin, ...collections: CollectionConfig[]): CollectionConfig[] {
  return foldConfig(plugin, { collections } as Config).collections as CollectionConfig[]
}

function foldConfig(plugin: Plugin, config: Config): Config {
  return (plugin as (c: Config) => Config)(config)
}

/**
 * The admin block as `src/payload.config.ts` declares it — every component slot
 * it actually uses, so a spread that dropped one shows up here.
 */
function adminConfig(): Config {
  return {
    admin: {
      user: 'managers',
      components: {
        providers: ['@/components/AdminProvider.tsx'],
        beforeNavLinks: ['@/components/admin/ProjectSelector'],
        Nav: '@/components/admin/AtlasNav/AtlasNav',
        graphics: { Logo: '@/components/branding/Logo' },
        views: {
          analytics: { Component: '@/components/admin/AnalyticsView', path: '/analytics' },
          dashboard: { Component: '@/components/admin/Dashboard/DashboardView' },
        },
      },
    },
    collections: [collection('managers')],
  } as unknown as Config
}

/**
 * `<method> <path>` per endpoint. The method is asserted, not just the path:
 * any redeem route answering a GET at all is what would let a mail scanner
 * spend the link, so the absent verb is as load-bearing as the present one.
 */
const routes = (c: CollectionConfig) =>
  (c.endpoints || []).map((e) => `${(e as Endpoint).method} ${(e as Endpoint).path}`)

/** What the plugin wires onto a served collection, in fold order. */
const WIRED_ROUTES = [
  'post /request-magic-link',
  // Every kind of link — the token's own audience picks the rules.
  'post /redeem',
  // A public page's link, recorded on its way out. It signs nobody in.
  'get /follow',
]

/**
 * And onto `managers`, which also carries support impersonation. Both lists are
 * the whole set on purpose: an auth route arriving here unnoticed is the bug.
 */
const MANAGER_ROUTES = [...WIRED_ROUTES, 'post /impersonate/:id', 'post /stop-impersonating']
const fieldNames = (c: CollectionConfig) => c.fields.map((f) => ('name' in f ? f.name : null))

describe('loginPlugin', () => {
  it('adds the field and every endpoint to a configured collection', () => {
    const [wired] = fold(loginPlugin({ collections: [managers] }), collection('managers'))

    expect(fieldNames(wired)).toContain('magicLinkIssuedAt')
    expect(routes(wired)).toEqual(MANAGER_ROUTES)
  })

  it('appends to the endpoints a collection already declares', () => {
    // `Managers` declares `[setProject]`. Replacing rather than appending
    // deletes the Current Project switcher, and nothing else would say so.
    const [wired] = fold(
      loginPlugin({ collections: [managers] }),
      collection('managers', [setProject]),
    )

    expect(routes(wired)).toEqual(['post /set-project', ...MANAGER_ROUTES])
  })

  it('leaves a collection the option does not name untouched', () => {
    const [, other] = fold(
      loginPlugin({ collections: [managers] }),
      collection('managers'),
      collection('media'),
    )

    expect(fieldNames(other)).not.toContain('magicLinkIssuedAt')
    expect(routes(other)).toEqual([])
  })

  it('wires every collection the option names', () => {
    const [a, b] = fold(
      loginPlugin({
        collections: [managers, { requestPagePath: '/staff/signin', slug: 'staff' as never }],
      }),
      collection('managers'),
      collection('staff'),
    )

    // Impersonation reads `Managers.type`, so it is wired on that entry alone.
    expect(routes(a)).toEqual(MANAGER_ROUTES)
    expect(routes(b)).toEqual(WIRED_ROUTES)
  })

  it('ignores an option slug that names no collection', () => {
    // A plugin folds before `sanitizeConfig`, so a throw here takes the whole
    // config down at boot — on a typo in an option. Folded against a real
    // collection on purpose: an empty config never reaches the lookup, so the
    // same assertion over `fold(plugin)` alone would pass without testing it.
    const folded = fold(
      loginPlugin({
        collections: [managers, { requestPagePath: '/nope/signin', slug: 'nope' as never }],
      }),
      collection('managers'),
    )

    expect(folded).toHaveLength(1)
    expect(folded[0]!.slug).toBe('managers')
    expect(routes(folded[0]!)).toEqual(MANAGER_ROUTES)
  })

  it('wires nothing when no collection is named, or when disabled', () => {
    const bare = fold(loginPlugin(), collection('managers'))
    const empty = fold(loginPlugin({ collections: [] }), collection('managers'))
    const off = fold(
      loginPlugin({ collections: [managers], enabled: false }),
      collection('managers'),
    )

    for (const [wired] of [bare, empty, off].map((c) => c)) {
      expect(fieldNames(wired)).not.toContain('magicLinkIssuedAt')
      expect(routes(wired)).toEqual([])
    }
  })

  describe('the admin login view', () => {
    const passwordless: LoginCollectionConfig = { ...managers, passwordless: true }
    const SIGN_IN_VIEW = '@/components/admin/SignIn'

    it("replaces Payload's login view for a passwordless admin collection", () => {
      const folded = foldConfig(loginPlugin({ collections: [passwordless] }), adminConfig())

      expect(folded.admin?.components?.views?.login).toEqual({ Component: SIGN_IN_VIEW })
    })

    it('keeps every component slot and every view the config already declared', () => {
      // The regression: assigning `components` or `views` rather than spreading
      // them deletes the project selector, the custom nav, the dashboard prompt
      // and both custom views — and nothing fails until someone opens the admin
      // panel.
      const before = adminConfig()
      const folded = foldConfig(loginPlugin({ collections: [passwordless] }), before)
      const components = folded.admin!.components!

      // `header` is the impersonation banner, added below; everything else the
      // config declared must still be here.
      expect(Object.keys(components).sort()).toEqual(
        [...Object.keys(before.admin!.components!), 'header'].sort(),
      )
      expect(components.views).toEqual({
        ...before.admin!.components!.views,
        login: expect.anything(),
      })
      expect(components.beforeNavLinks).toEqual(before.admin!.components!.beforeNavLinks)
      expect(components.Nav).toBe(before.admin!.components!.Nav)
      expect(components.graphics).toEqual(before.admin!.components!.graphics)
    })

    it('appends the impersonation banner beside whatever the header already holds', () => {
      const before = adminConfig()
      before.admin!.components!.header = ['@/components/admin/SomeNotice']
      const folded = foldConfig(loginPlugin({ collections: [passwordless] }), before)

      expect(folded.admin?.components?.header).toEqual([
        '@/components/admin/SomeNotice',
        '@/components/admin/ImpersonationBanner',
      ])
    })

    it('leaves the view alone while the collection still has passwords', () => {
      // The sign-in view has no password field, so replacing the login view of a
      // collection that still uses one would hide the only form that does.
      const folded = foldConfig(loginPlugin({ collections: [managers] }), adminConfig())

      expect(folded.admin?.components?.views?.login).toBeUndefined()
    })

    it('adds nothing for a collection the admin panel does not authenticate', () => {
      // The admin panel has one login view, and it belongs to `admin.user`.
      const other: LoginCollectionConfig = {
        passwordless: true,
        requestPagePath: '/clients/signin',
        slug: 'clients' as never,
      }
      const folded = foldConfig(loginPlugin({ collections: [other] }), adminConfig())

      expect(folded.admin?.components?.views?.login).toBeUndefined()
    })

    it('serves no GET on the redeem path', () => {
      // The scanner defence, stated as an absence: the emailed link addresses
      // `requestPagePath`'s page instead, which writes nothing.
      const [wired] = fold(loginPlugin({ collections: [managers] }), collection('managers'))

      expect(routes(wired)).not.toContain('get /redeem')
    })
  })
})

describe('invitations', () => {
  /**
   * `managers` with two of the joins `Managers` declares, the collections they
   * point at, one that names nobody, and the `jobs` block `payload.config.ts`
   * declares.
   */
  function withJoins(): Config {
    return {
      collections: [
        {
          slug: 'managers',
          fields: [
            { name: 'email', type: 'email' },
            { name: 'managedRegions', type: 'join', collection: 'regions', on: 'managers' },
            { name: 'managedEvents', type: 'join', collection: 'events', on: 'manager' },
          ],
        },
        collection('regions'),
        collection('events'),
        collection('media'),
      ],
      jobs: { tasks: [], autoRun: [{ cron: '0 * * * *', queue: 'nightly' }] },
    } as unknown as Config
  }

  const bySlug = (config: Config, slug: string) =>
    (config.collections ?? []).find((c) => c.slug === slug)!

  const afterChange = (config: Config, slug: string) =>
    bySlug(config, slug).hooks?.afterChange ?? []

  it('keeps the queue on the manager', () => {
    const folded = foldConfig(loginPlugin({ collections: [managers] }), withJoins())

    expect(fieldNames(bySlug(folded, 'managers'))).toEqual(
      expect.arrayContaining(['pendingInvitation', 'invitationDueAt']),
    )
  })

  it('stops a create from sending Payload’s own verify mail', async () => {
    const folded = foldConfig(loginPlugin({ collections: [managers] }), withJoins())
    const [hook] = bySlug(folded, 'managers').hooks?.beforeOperation ?? []
    const run = hook as (a: { args: object; operation: string }) => object

    expect(await run({ args: {}, operation: 'create' })).toEqual({ disableVerificationEmail: true })
    expect(await run({ args: { id: 1 }, operation: 'update' })).toEqual({ id: 1 })
  })

  it('queues on every collection that names a manager, and on the manager’s roles', () => {
    const folded = foldConfig(loginPlugin({ collections: [managers] }), withJoins())

    expect(afterChange(folded, 'regions')).toHaveLength(1)
    expect(afterChange(folded, 'events')).toHaveLength(1)
    expect(afterChange(folded, 'managers')).toHaveLength(1)
    expect(afterChange(folded, 'media')).toHaveLength(0)
  })

  it('registers the task, and a queue that runs it, beside what is already there', () => {
    const folded = foldConfig(loginPlugin({ collections: [managers] }), withJoins())

    expect(folded.jobs?.tasks?.map((task) => task.slug)).toEqual(['sendInvitations'])
    expect(folded.jobs?.autoRun).toEqual([
      { cron: '0 * * * *', queue: 'nightly' },
      { cron: '*/5 * * * *', queue: 'invitations' },
    ])
  })

  it('queues nothing when switched off — the seed scripts — and keeps the schema', () => {
    const folded = foldConfig(
      loginPlugin({ collections: [managers], invitations: false }),
      withJoins(),
    )

    expect(afterChange(folded, 'regions')).toHaveLength(0)
    expect(afterChange(folded, 'managers')).toHaveLength(0)
    // A seed run and a server must agree on the columns.
    expect(fieldNames(bySlug(folded, 'managers'))).toContain('pendingInvitation')
    expect(folded.jobs?.tasks?.map((task) => task.slug)).toEqual(['sendInvitations'])
  })
})
