/**
 * Integration tests for translations globals after the #414 refactor.
 *
 * Verifies:
 * - The tabs field is the first (and only) top-level field in each global.
 * - The tabs structure preserves Title-Case labels per global.
 * - Each leaf group emits one JSON field. richText keys live as siblings.
 * - Nested tabs (all three globals) are wrapped in a Payload group named after
 *   the tab slug so the API response is namespaced: `{ onboarding: { welcome:
 *   {…} } }` instead of `{ onboarding_welcome: {…} }`.
 * - Sy-atlas and wm-web both mix leaf tabs with nested ones (#706). Which
 *   sy-atlas tab is which is read off its declaration rather than listed here,
 *   because SahajAtlasWeb owns those tabs. Every nested wm-web tab declares a
 *   `general` sub-group, so its field names repeat across tabs and only the
 *   `<group>.<field>` PAIR identifies a leaf group.
 * - richText fields inside nested tabs keep the sub-slug prefix (the group
 *   wrapper supplies the tab namespace), so the field name is
 *   `welcome_legal_disclaimer` and the API path is
 *   `onboarding.welcome_legal_disclaimer`.
 * - Since #705 each sub-group renders as a collapsible rather than an inner
 *   tabs row, `localizeStatus` is on for the two web-project globals and off
 *   for `wm-app-translations`, the JSON columns enforce their own schema on
 *   write, and an API client reading a partly translated locale gets English
 *   for the blanks.
 */
import type { Field, JSONField, Payload, TabsField } from 'payload'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { composeTargetUrl } from '@/components/admin/PreviewTarget/composeTargetUrl'
import type { PreviewTarget } from '@/fields/previewTargetField'
import type { SchemaEntry } from '@/fields/translationsField'
import atlasSchemaJson from '@/globals/SahajAtlasTranslations/widget.schema.json' with { type: 'json' }
import { isAdminPreviewPage } from '@/lib/livePreview/adminPages'
import { PLURAL_CATEGORIES } from '@/lib/translations/pluralCategories'

import { createTestEnvironment } from '../utils/testHelpers'

/** The synced atlas declaration, under the shape this file reads it by. */
const atlasSchema = atlasSchemaJson as unknown as { properties?: Record<string, SchemaEntry> }

const TRANSLATION_GLOBAL_SLUGS = [
  'wm-web-translations',
  'wm-app-translations',
  'sy-atlas-translations',
] as const

type Slug = (typeof TRANSLATION_GLOBAL_SLUGS)[number]

describe('Translations Globals Configuration', () => {
  let payload: Payload
  let cleanup: () => Promise<void>

  beforeAll(async () => {
    const testEnv = await createTestEnvironment()
    payload = testEnv.payload
    cleanup = testEnv.cleanup
  })

  afterAll(async () => {
    await cleanup()
  })

  function findGlobal(slug: Slug) {
    const g = payload.globals.config.find((cfg) => cfg.slug === slug)
    if (!g) throw new Error(`Global ${slug} not found`)
    return g
  }

  function collectFieldsByPredicate(
    fields: ReadonlyArray<Field>,
    predicate: (f: Field) => boolean,
  ): Field[] {
    const out: Field[] = []
    for (const f of fields) {
      if (f.type === 'tabs') {
        for (const tab of f.tabs) out.push(...collectFieldsByPredicate(tab.fields, predicate))
      } else if (f.type === 'row' || f.type === 'collapsible') {
        out.push(...collectFieldsByPredicate(f.fields, predicate))
      } else if (f.type === 'group') {
        if (predicate(f)) {
          out.push(f)
        } else {
          out.push(...collectFieldsByPredicate(f.fields, predicate))
        }
      } else if (predicate(f)) {
        out.push(f)
      }
    }
    return out
  }

  /** The global's tabs, which sit below its review progress. */
  function tabsOf(slug: Slug): TabsField {
    const tabs = findGlobal(slug).fields.find((f): f is TabsField => f.type === 'tabs')
    if (!tabs) throw new Error(`No tabs on ${slug}`)
    return tabs
  }

  /**
   * Every leaf group's JSON field, keyed by its API path: `<group>.<field>`
   * inside a nested tab, `<field>` in a flat one. That path is also the column
   * name with `_` for the dot, so it is the identity a leaf group has
   * everywhere it matters.
   */
  function jsonFields(slug: Slug): Array<{ field: JSONField; path: string }> {
    const tabsField = tabsOf(slug)
    const out: Array<{ field: JSONField; path: string }> = []
    for (const tab of tabsField.tabs) {
      for (const field of tab.fields) {
        // Payload's `group` is a union — an unnamed group has no `name`, and
        // the wrapper this builder emits is always named after its tab.
        if (field.type === 'group' && 'name' in field) {
          for (const child of collectFieldsByPredicate(field.fields, (f) => f.type === 'json')) {
            out.push({
              field: child as JSONField,
              path: `${field.name}.${(child as JSONField).name}`,
            })
          }
        } else if (field.type === 'json') {
          out.push({ field, path: field.name })
        }
      }
    }
    return out
  }

  const jsonFieldPaths = (slug: Slug) => jsonFields(slug).map((entry) => entry.path)

  function leafJsonField(slug: Slug, path: string): JSONField {
    const match = jsonFields(slug).find((entry) => entry.path === path)
    if (!match) throw new Error(`No JSON field ${path} on ${slug}`)
    return match.field
  }

  /** Every sub-group collapsible, across every nested tab. */
  function collapsibles(slug: Slug) {
    const tabsField = tabsOf(slug)
    return tabsField.tabs.flatMap((tab) =>
      tab.fields.flatMap((field) =>
        field.type === 'group' ? field.fields.filter((f) => f.type === 'collapsible') : [],
      ),
    ) as Array<{ admin?: { initCollapsed?: boolean }; label: unknown }>
  }

  it.each(TRANSLATION_GLOBAL_SLUGS)('%s has its review progress above its tabs', (slug) => {
    const global = findGlobal(slug)
    expect(global.fields.slice(0, 2).map((f) => f.type)).toEqual(['ui', 'tabs'])
  })

  describe('Tab structure', () => {
    // The order is the reading order of the site, not an accident of the
    // schema file — a translator works down the page, not down a data model.
    it('wm-web-translations has the #707 tabs plus Discover, in order', () => {
      const tabsField = tabsOf('wm-web-translations')
      const labels = tabsField.tabs.map((t) => t.label)
      expect(labels).toEqual([
        'Common',
        'Navigation',
        'Footer',
        'Errors',
        'Discover',
        'Article',
        'Meditation',
        'Lecture',
        'Map',
        'Forms',
        'Media',
        'Location',
        'Blocks',
      ])
    })

    // One tab per widget view since #706 — Region is gone (RegionView owns no
    // key of its own), and the seven views that had no CMS home now have one.
    // `Seo` and `Emails` are the two exceptions: no widget view reads either.
    // `Seo` holds the atlas landing page's own `<head>` copy (#739) — the one
    // group here a visitor never sees, read by crawlers and link previews.
    // Derived, not pinned: the widget's tabs are SahajAtlasWeb's to name, and a
    // literal here would red the lane on a sync commit rather than on a change
    // to the builder. What this holds is that every declared tab becomes one,
    // labelled by its slug in title case, in the composed order.
    it('sy-atlas-translations has one tab per declared group, in order', () => {
      const tabsField = tabsOf('sy-atlas-translations')
      const titleCase = (slug: string) =>
        slug
          .split('_')
          .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
          .join(' ')

      expect(tabsField.tabs.map((t) => t.label)).toEqual(
        Object.keys(atlasSchema.properties ?? {}).map(titleCase),
      )
    })
  })

  describe('Per-leaf-group JSON fields + richText siblings', () => {
    // `general` repeats across eleven tabs, so a bare name proves nothing. The
    // pair is what maps to the `<tab>_<sub>` column, and asserting the exact
    // set is what catches a sub-group dropped from the schema. No tab carries
    // an `a11y` group: WeMeditate Web owns its screen-reader strings.
    it('wm-web-translations emits one JSON field per leaf group, namespaced by tab', () => {
      expect(jsonFieldPaths('wm-web-translations')).toEqual([
        'common.general',
        'navigation',
        'footer',
        'errors.general',
        'discover.general',
        'article.general',
        'meditation.general',
        'lecture.general',
        'map.general',
        'forms.general',
        'media.general',
        'location.general',
        'blocks.general',
      ])
    })

    // Derived from the composed schema, by the nesting rule the builder itself
    // follows: a flat tab emits one field named after the tab, a nested one a
    // field per sub-group. So this holds the schema-to-field mapping in both
    // directions — a dropped sub-group and a field with no declaration each
    // fail it — without naming a key SahajAtlasWeb owns.
    it('sy-atlas-translations emits a JSON field named after each leaf slug', () => {
      const tabsField = tabsOf('sy-atlas-translations')
      const fields = tabsField.tabs.flatMap((t) =>
        collectFieldsByPredicate(t.fields, (f) => f.type === 'json'),
      ) as Array<{ name: string }>

      const expected: string[] = []
      for (const [tab, node] of Object.entries(atlasSchema.properties ?? {})) {
        const props = (node as { properties?: Record<string, { type?: string }> }).properties ?? {}
        const subGroups = Object.entries(props).filter(([, child]) => child.type === 'object')
        if (subGroups.length === 0) expected.push(tab)
        else for (const [sub] of subGroups) expected.push(sub)
      }

      expect(fields.map((f) => f.name)).toEqual(expected)
    })

    it('wm-app-translations uses namespaced sub-group field names (no tab prefix, no `strings` sub-field)', () => {
      const tabsField = tabsOf('wm-app-translations')
      const fields = tabsField.tabs.flatMap((t) =>
        collectFieldsByPredicate(t.fields, (f) => f.type === 'json'),
      ) as Array<{ name: string }>
      const names = fields.map((f) => f.name)
      expect(names).toContain('welcome')
      expect(names).toContain('name')
      expect(names).not.toContain('strings')
      expect(names).not.toContain('onboarding_welcome')
    })

    it('wm-app-translations names richText fields <subSlug>_<key> inside the onboarding group', () => {
      const tabsField = tabsOf('wm-app-translations')
      const richText = tabsField.tabs.flatMap((t) =>
        collectFieldsByPredicate(t.fields, (f) => f.type === 'richText'),
      ) as Array<{ name: string }>
      const names = richText.map((f) => f.name)
      // The group wrapper supplies the `onboarding` namespace, so the field name
      // keeps the sub-slug prefix but not the tab prefix.
      expect(names).toContain('welcome_legal_disclaimer')
      expect(names).not.toContain('legal_disclaimer')
      expect(names).not.toContain('onboarding_welcome_legal_disclaimer')
    })

    it('wm-web wraps each nested tab in one group of collapsibles, and leaves the flat two alone', () => {
      const tabsField = tabsOf('wm-web-translations')
      const flatTabs = new Set(['Navigation', 'Footer'])
      for (const tab of tabsField.tabs) {
        const label = String(tab.label)
        const groups = tab.fields.filter((f) => f.type === 'group') as Array<{
          type: 'group'
          fields: Field[]
        }>
        if (flatTabs.has(label)) {
          expect(groups, label).toHaveLength(0)
          continue
        }
        expect(groups, label).toHaveLength(1)
        expect(
          groups[0]!.fields.every((f) => f.type === 'collapsible'),
          label,
        ).toBe(true)
      }
    })

    it('wm-web opens every General collapsible', () => {
      const groups = collapsibles('wm-web-translations')

      // Derived, not hand-maintained: one sub-group per nested tab, and its
      // only job is to prove the walk found something to assert on.
      const nestedTabs = jsonFieldPaths('wm-web-translations').filter((path) => path.includes('.'))
      expect(groups.length).toBe(nestedTabs.length)
      expect(groups.length).toBeGreaterThan(0)

      for (const group of groups) {
        expect(String(group.label)).toBe('General')
        expect(group.admin?.initCollapsed).toBe(false)
      }
    })

    it('wm-app-translations wraps each nested-tab in a single group of collapsibles', () => {
      const tabsField = tabsOf('wm-app-translations')
      for (const tab of tabsField.tabs) {
        const groups = tab.fields.filter((f) => f.type === 'group') as Array<{
          type: 'group'
          name: string
          fields: Field[]
        }>
        // Each tab has either 0 groups (simple leaf tab) or exactly 1 group (nested sub-groups)
        expect(groups.length === 0 || groups.length === 1).toBe(true)
        if (groups.length === 1) {
          expect(groups[0]!.fields.every((f) => f.type === 'collapsible')).toBe(true)
        }
      }
    })

    // Which tabs nest is read off the declaration, by the same rule the
    // builder follows, so a sync commit that moves a group between the two
    // shapes reds nothing here. Both directions still hold: a nested tab
    // missing its wrapper, and a leaf tab that grew one, each fail.
    it('sy-atlas-translations wraps every nested tab in a single group of collapsibles', () => {
      const tabsField = tabsOf('sy-atlas-translations')
      const declared = Object.entries(atlasSchema.properties ?? {}) as Array<
        [string, { properties?: Record<string, { type?: string }> }]
      >
      expect(tabsField.tabs).toHaveLength(declared.length)

      for (const [index, tab] of tabsField.tabs.entries()) {
        const [slug, node] = declared[index]!
        const groups = tab.fields.filter((f) => f.type === 'group') as Array<{
          type: 'group'
          fields: Field[]
        }>
        const nested = Object.values(node.properties ?? {}).some((child) => child.type === 'object')
        if (nested) {
          // A nested tab wraps its sub-groups in exactly one group, whose
          // fields are one collapsible each (#705 — no inner tabs row).
          expect(groups, slug).toHaveLength(1)
          expect(
            groups[0]!.fields.every((f) => f.type === 'collapsible'),
            slug,
          ).toBe(true)
        } else {
          expect(groups, slug).toHaveLength(0)
        }
      }
    })
  })

  // A plural key is declared once and stored four times. The two sides read
  // different things off it — the admin renders the ONE declared key as a
  // grouped row, and the column stores the whole CLDR family — so a builder
  // that expanded in both places, or neither, would still look plausible.
  describe('plural keys expand for storage and stay collapsed for the admin', () => {
    it.each([
      ['map', 'general', 'classes_shown'],
      ['media', 'general', 'duration_minutes'],
    ])('%s.%s.%s', (groupName, fieldName, key) => {
      const field = leafJsonField('wm-web-translations', `${groupName}.${fieldName}`)

      const entries = (field.admin?.custom?.schemaEntries ?? []) as SchemaEntry[]
      const entry = entries.find((candidate) => candidate.key === key)
      expect(entry, `${key} in schemaEntries`).toBeDefined()
      expect(entry!.plural).toBe(true)
      // The admin gets the declared key, never the expanded ones — it renders
      // one row of per-category inputs from `plural`.
      expect(entries.map((candidate) => candidate.key)).not.toContain(`${key}_one`)

      const properties = (field.jsonSchema?.schema as { properties: Record<string, unknown> })
        .properties
      for (const category of PLURAL_CATEGORIES) {
        expect(Object.keys(properties), `${key}_${category}`).toContain(`${key}_${category}`)
      }
      expect(Object.keys(properties)).not.toContain(key)
    })

    // `strict` is what turns a budget into a save gate, and it has to survive
    // the plural expansion to reach every stored form.
    it('carries a strict limit onto every expanded form of duration_minutes', () => {
      const field = leafJsonField('wm-web-translations', 'media.general')
      const properties = (
        field.jsonSchema?.schema as {
          properties: Record<string, { maxLength?: number }>
        }
      ).properties
      for (const category of PLURAL_CATEGORIES) {
        expect(properties[`duration_minutes_${category}`]?.maxLength).toBe(18)
      }
      // An advisory limit stays out of the schema, so it never blocks a save.
      expect(properties.playlist).not.toHaveProperty('maxLength')
    })
  })

  // The root `experimental.localizeStatus` flag alone changes nothing: Payload
  // forces it off per entity unless the global also asks for it. #709 opted
  // `wm-app-translations` in, so all three now read `true` — and that is still
  // what catches a test config missing the root flag, because without it
  // Payload would sanitise all three back to `false` however they are written.
  describe('per-locale publish status', () => {
    it('is on for all three translations globals', () => {
      const localizeStatus = (slug: Slug) => {
        const versions = findGlobal(slug).versions as { drafts?: { localizeStatus?: boolean } }
        return versions.drafts?.localizeStatus === true
      }
      expect(localizeStatus('sy-atlas-translations')).toBe(true)
      expect(localizeStatus('wm-web-translations')).toBe(true)
      expect(localizeStatus('wm-app-translations')).toBe(true)
    })

    it('publishing one locale leaves the others unpublished', async () => {
      await payload.updateGlobal({
        slug: 'sy-atlas-translations',
        locale: 'fr',
        publishSpecificLocale: 'fr',
        data: {
          _status: 'published',
          countries: { title: 'Cours de méditation gratuits' },
        } as never,
        overrideAccess: true,
      })

      const all = (await payload.findGlobal({
        slug: 'sy-atlas-translations',
        locale: 'all',
        fallbackLocale: false,
        depth: 0,
        overrideAccess: true,
      })) as unknown as { _status: Record<string, string> }

      expect(all._status.fr).toBe('published')
      expect(all._status.de).not.toBe('published')
    })
  })

  // The JSON columns carry a `jsonSchema` and no `validate` of their own, so
  // Payload's built-in validator enforces the schema. These assertions exist
  // because a `validate` accidentally reintroduced anywhere would REPLACE that
  // validator, and every shape check would silently stop running. The value
  // checks are what carry that now: the shape itself is open on purpose, so a
  // site can retire a key without making its global unsaveable
  // (`src/fields/translationsField.ts`).
  describe('the JSON columns enforce their schema on write', () => {
    const write = (data: Record<string, unknown>) =>
      payload.updateGlobal({
        slug: 'sy-atlas-translations',
        locale: 'en',
        data: data as never,
        overrideAccess: true,
      })

    it('accepts a key the schema does not declare', async () => {
      await expect(write({ common: { chrome: { mystery: 'nope' } } })).resolves.toBeTruthy()
    })

    // The save hook keeps only filled strings for declared keys, and it runs
    // before field validation, so a wrong shape is dropped rather than refused.
    it('drops a non-string value for a declared key instead of storing it', async () => {
      const saved = await write({ common: { chrome: { widget_label: 42 } } })
      expect(saved.common?.chrome).not.toHaveProperty('widget_label')
    })

    it('accepts a partial object, and null', async () => {
      await expect(
        write({ common: { chrome: { widget_label: 'Free meditation classes' } } }),
      ).resolves.toBeDefined()
      await expect(write({ common: { chrome: null } })).resolves.toBeDefined()
    })

    // #706 turned the advisory budgets strict, so the limit is emitted into
    // the column's JSON Schema and Payload refuses the write itself.
    it('rejects a strict key over its maxLength', async () => {
      await expect(
        write({ event: { display: { chip_today: 'Today, this very evening' } } }),
      ).rejects.toThrow()
      await expect(write({ event: { display: { chip_today: 'Today' } } })).resolves.toBeDefined()
    })

    it('drops an array where a key group is expected', async () => {
      const saved = await write({ common: { chrome: ['a'] } })
      expect(saved.common?.chrome).toEqual({})
    })
  })
  /**
   * Live preview per tab (#708). The panel's URL is resolved on the server and
   * cannot see which tab is open, so each targeted tab carries a zero-height
   * `ui` field that repoints it on mount.
   */
  describe('live preview targets', () => {
    const TARGETED = ['sy-atlas-translations', 'wm-web-translations'] as const

    /** The global's own URL, resolved for one locale and nothing else. */
    const previewUrl = async (slug: Slug, code = 'fr'): Promise<string> => {
      const url = findGlobal(slug).admin?.livePreview?.url
      if (typeof url !== 'function') throw new Error(`${slug} resolves no live-preview URL`)
      // Deliberately called with no document: a URL that reached for `data`
      // would throw here, and mid-edit it would re-resolve and clobber the
      // repoint instead.
      //
      // Async since the credential became a minted token rather than a
      // constant read from the environment.
      return (await url({ locale: { code } } as never)) as string
    }

    /** Every `preview` a global's schema declares, by the field that carries it. */
    const declaredTargets = (slug: Slug): [string, PreviewTarget][] => {
      const tabsField = tabsOf(slug)
      return tabsField.tabs.flatMap((tab) => {
        const first = tab.fields[0]
        if (!first || first.type !== 'ui') return []
        const custom = first.admin?.custom as { previewTarget?: PreviewTarget } | undefined
        return custom?.previewTarget ? [[first.name, custom.previewTarget] as const] : []
      })
    }

    /**
     * Whether a declaration composes a URL at all.
     *
     * One naming neither a path nor a parameter changes the panel's origin
     * instead, which `composeTargetUrl` answers with `null` by design.
     */
    const composes = (target: PreviewTarget) =>
      target.path !== undefined || target.params !== undefined

    /** The declarations the two compose cases below judge. */
    const composingTargets = (slug: Slug): [string, PreviewTarget][] =>
      declaredTargets(slug).filter(([, target]) => composes(target))

    it.each(TARGETED)('%s resolves its URL from the locale alone', async (slug) => {
      const [fr, de] = await Promise.all([previewUrl(slug, 'fr'), previewUrl(slug, 'de')])
      // Compared without the token, which differs per mint by design.
      const withoutToken = (url: string) => {
        const parsed = new URL(url)
        parsed.searchParams.delete('live-preview')
        return parsed.toString()
      }
      expect(withoutToken(fr)).not.toBe(withoutToken(de))
    })

    // ⚠ **This inverts what it used to assert.** #773 had to strip the
    // credential, because a secret was read only on the one route that also
    // scrubbed it from the address bar — so sending it anywhere else parked a
    // permanent credential in the panel's URL for a whole editing session.
    //
    // Every route reads and scrubs a short-lived token now, and the token
    // expires on its own, so the URL carries one again. That is what #776 was
    // filed for: without it a translator previews published copy.
    it.each(TARGETED)('%s carries a live-preview token', async (slug) => {
      const url = new URL(await previewUrl(slug))
      const token = url.searchParams.get('live-preview')

      expect(token).toBeTruthy()
      // A compact JWS — header, payload, signature — not a secret copied
      // verbatim, and not a bespoke wire format either.
      expect(token!.split('.')).toHaveLength(3)
      expect(url.searchParams.get('secret')).toBeNull()
    })

    // The scope tells the consumer which document the panel is editing, so it
    // reads drafts for the translations global rather than for whatever
    // document the route happens to render.
    it.each(TARGETED)('%s names its own scope', async (slug) => {
      expect(new URL(await previewUrl(slug)).searchParams.get('scope')).toBe(slug)
    })

    // This URL is what the eight untargeted tabs show, and what every targeted
    // tab restores to. A consumer's `/preview` boot route wants a `collection`
    // and an `id`: given neither, SahajAtlasWeb renders "Save this document to
    // preview it." over a click-swallowing `fixed inset-0`, and WeMeditateWeb
    // answers 403. So a global points at a view that renders with no document.
    it.each(TARGETED)('%s points at a view, not a document-less preview route', async (slug) => {
      expect(new URL(await previewUrl(slug)).pathname).not.toMatch(/(^|\/)preview\/?$/)
    })

    // A relative target resolves against this URL, so the trailing slash is
    // what keeps `map` under `/fr` instead of hoisting it to the site root.
    // Asserted through the composition, not just the shape, because the slash
    // is otherwise a character nobody would think to defend.
    it('wm-web-translations composes a relative target under the edited locale', async () => {
      const base = await previewUrl('wm-web-translations', 'fr')
      const map = declaredTargets('wm-web-translations').find(([, target]) => target.path === 'map')
      expect(map).toBeDefined()

      expect(new URL(composeTargetUrl(base, map![1])!).pathname).toBe('/fr/map')
    })

    it.each(TARGETED)('%s declares targets that compose onto its own origin', async (slug) => {
      const base = await previewUrl(slug)
      const targets = composingTargets(slug)
      expect(targets.length).toBeGreaterThan(0)

      for (const [name, target] of targets) {
        const composed = composeTargetUrl(base, target)
        expect(composed, `${name} composed to nothing`).not.toBeNull()
        expect(new URL(composed!).origin).toBe(new URL(base).origin)
      }
    })

    // The base's query rides along verbatim, so a repoint never loses the
    // locale being edited. Asserted on the Atlas because that is where the
    // locale IS a query parameter — wm-web carries it in the path, checked
    // above. Dropping `secret` left `locale` the only parameter either sends,
    // so without this case nothing would notice the carry-forward going.
    it('sy-atlas-translations keeps the edited locale across a repoint', async () => {
      const base = await previewUrl('sy-atlas-translations', 'de')
      expect(new URL(base).searchParams.get('locale')).toBe('de')

      const targets = composingTargets('sy-atlas-translations')
      expect(targets.length).toBeGreaterThan(0)

      for (const [name, target] of targets)
        expect(new URL(composeTargetUrl(base, target)!).searchParams.get('locale'), name).toBe('de')
    })

    // Narrowing the two cases above to what composes a URL is what lets an
    // origin-changing tab declare one at all. Without this, a declaration
    // nothing here acts on — a typo, or a key only a newer build reads — would
    // drop out of every case in this file unnoticed.
    //
    // An `adminPage` this build lacks is a failure rather than the fall-through
    // `PreviewTarget` performs: the page is this repo's to ship, and the panel
    // quietly showing the consumer site instead is the defect.
    it.each(TARGETED)('%s declares nothing this server cannot act on', (slug) => {
      for (const [name, target] of declaredTargets(slug)) {
        if (composes(target)) continue

        if (target.adminPage !== undefined) {
          expect(isAdminPreviewPage(target.adminPage), name).toBe(true)
          continue
        }

        expect(
          target.unavailable !== undefined || !!target.autoOpen || !!target.autoClose,
          `${name} composes no URL and names nothing else this server acts on`,
        ).toBe(true)
      }
    })

    // The mobile app has no web surface to preview, so it gains neither.
    it('wm-app-translations declares no live preview and no target', () => {
      expect(findGlobal('wm-app-translations').admin?.livePreview).toBeUndefined()
      expect(declaredTargets('wm-app-translations')).toHaveLength(0)
    })
  })
})
