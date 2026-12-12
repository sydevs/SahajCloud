/**
 * The preview paths the two translations schemas actually declare (#708).
 *
 * One claim, which no other spec makes: **a declared path carries no origin.**
 * The declaration reaches the browser through `admin.custom`, so a path that
 * parsed as an absolute URL would be an attempt to point the admin's own
 * iframe elsewhere. `composeTargetUrl` refuses one, which turns the mistake
 * into a preview that silently never moves — cheap to catch here, invisible
 * otherwise.
 *
 * That the declarations compose correctly against each global's real URL is
 * asserted in `tests/int/translations-globals.int.spec.ts`, which can read the
 * URL rather than restate it.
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
 * The declarations naming a path, which is the only claim this file holds.
 *
 * A target may name none — `autoOpen` alone is a supported shape, and a
 * producer may also declare a key this server does not read, which
 * `composeTargetUrl` answers by leaving the panel where it is. Neither can
 * reach another origin, so neither is this spec's subject.
 */
const withPath = (schema: Schema, slugPrefix: string) =>
  targets(schema)
    .filter(([, target]) => target.path !== undefined)
    .map(([slug, target]) => [`${slugPrefix} ${slug}`, target] as const)

const declared = [
  ...withPath(atlasSchema as unknown as Schema, 'sy-atlas-translations'),
  ...withPath(webSchema as unknown as Schema, 'wm-web-translations'),
]

describe('declared preview targets', () => {
  // Without this, deleting every declaration would leave the case below
  // passing over an empty list.
  it('both schemas declare at least one path', () => {
    expect(withPath(atlasSchema as unknown as Schema, '').length).toBeGreaterThan(0)
    expect(withPath(webSchema as unknown as Schema, '').length).toBeGreaterThan(0)
  })

  it.each(declared)(
    '%s declares an origin-free path, or a page this admin hosts',
    (_label, target) => {
      if (target.adminPage !== undefined) {
        expect(isAdminPreviewPage(target.adminPage)).toBe(true)
        return
      }

      expect(target.path).toBeTruthy()
      // Not an absolute URL, and not one of the forms a browser resolves to
      // another origin: `//host`, a leading backslash, or a stripped control
      // character before the second slash.
      expect(() => new URL(target.path!)).toThrow()
      expect(target.path).not.toMatch(/^[/\\\t\n\r]{2}|^\/[\\\t\n\r]/)
    },
  )
})
