/**
 * The preview paths the two translations schemas actually declare (#708).
 *
 * The claim no other spec makes: **a declared path carries no origin.** The
 * declaration reaches the browser through `admin.custom`, so a path parsing as
 * an absolute URL would point the admin's own iframe elsewhere.
 * `composeTargetUrl` refuses one, turning the mistake into a preview that
 * silently never moves — cheap to catch here, invisible otherwise.
 *
 * Composition against each global's real URL is
 * `tests/int/translations-globals.int.spec.ts`.
 */
import { describe, expect, it } from 'vitest'

import type { PreviewTarget } from '@/fields/previewTargetField'
import atlasSchema from '@/globals/SahajAtlasTranslations/widget.schema.json' with { type: 'json' }
import webSchema from '@/globals/WeMeditateWebTranslations/translationsSchema.json' with { type: 'json' }
import { isAdminPreviewPage } from '@/lib/livePreview/adminPages'

type Group = { preview?: PreviewTarget; type: string }
type Schema = { properties?: Record<string, Group> }

const targets = (schema: Schema): [string, PreviewTarget][] =>
  Object.entries(schema.properties ?? {})
    .filter(([, group]) => !!group.preview)
    .map(([slug, group]) => [slug, group.preview!])

/**
 * The declarations this file judges: one naming a path, one naming a page this
 * admin hosts.
 *
 * A target may name neither — `autoOpen` alone is a supported shape — and
 * neither can reach another origin, so neither is this spec's subject.
 */
const judged = (schema: Schema, slugPrefix: string) =>
  targets(schema)
    .filter(([, target]) => target.path !== undefined || target.adminPage !== undefined)
    .map(([slug, target]) => [`${slugPrefix} ${slug}`, target] as const)

const declared = [
  ...judged(atlasSchema as unknown as Schema, 'sy-atlas-translations'),
  ...judged(webSchema as unknown as Schema, 'wm-web-translations'),
]

describe('declared preview targets', () => {
  // Without this, deleting every declaration would leave the case below
  // passing over an empty list. The `adminPage` arm takes its own floor:
  // only the atlas schema declares one, and that branch sat unreachable
  // and unnoticed until #1362.
  it('both schemas declare a path, and the atlas schema an admin page', () => {
    const atlas = targets(atlasSchema as unknown as Schema)
    const web = targets(webSchema as unknown as Schema)

    expect(atlas.some(([, target]) => target.path !== undefined)).toBe(true)
    expect(web.some(([, target]) => target.path !== undefined)).toBe(true)
    expect(atlas.some(([, target]) => target.adminPage !== undefined)).toBe(true)
  })

  it.each(declared)(
    '%s declares an origin-free path, or a page this admin hosts',
    (_label, target) => {
      if (target.adminPage !== undefined) expect(isAdminPreviewPage(target.adminPage)).toBe(true)
      // A target naming both is judged on both: neither claim covers the other.
      if (target.path === undefined) return

      expect(target.path).toBeTruthy()
      // Not an absolute URL, and not one of the forms a browser resolves to
      // another origin: `//host`, a leading backslash, or a stripped control
      // character before the second slash.
      expect(() => new URL(target.path!)).toThrow()
      expect(target.path).not.toMatch(/^[/\\\t\n\r]{2}|^\/[\\\t\n\r]/)
    },
  )
})
