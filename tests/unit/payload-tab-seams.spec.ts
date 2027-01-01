/**
 * The Payload tab markup two admin pieces stand on, read off the installed
 * source. Payload exposes no tab API, so each reaches the tab's own button by
 * class: `EventScheduleNotice` clicks it, and `TranslationsProgress` portals a
 * count into it. A release that renames either class breaks nothing loudly —
 * the jump does nothing and the counts vanish — so it fails here instead.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

const ROOT = resolve(__dirname, '../..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

const TABS = 'node_modules/@payloadcms/ui/dist/fields/Tabs'
const tab = read(`${TABS}/Tab/index.js`)
const tabs = read(`${TABS}/index.js`)

const notice = read('src/components/admin/EventScheduleNotice/EventScheduleNotice.tsx')
const progress = read('src/components/admin/TranslationsRow/TranslationsProgress.tsx')

describe('the Payload tab markup the admin reaches by class', () => {
  it('classes a tab’s button `tabs-field__tab-button`', () => {
    expect(tab).toContain("const baseClass = 'tabs-field__tab-button'")
    expect(tab).toMatch(/_jsxs\("button", \{\s*className: \w+\.join\(" "\)/)
  })

  it('holds a form’s buttons in `tabs-field__tabs`', () => {
    expect(tabs).toContain("const baseClass = 'tabs-field'")
    expect(tabs).toContain('className: `${baseClass}__tabs`')
  })

  it('puts the label first in the button, ahead of its error count', () => {
    // `revealField` finds a tab by the button's first text.
    expect(tab).toMatch(
      /children: \[tab\.label \? getTranslation\(tab\.label, i18n\)[^\]]*ErrorPill/,
    )
  })

  /** Once neither names a class, this file has nothing left to guard. */
  it('is still what both pieces query', () => {
    expect(notice).toContain("'.tabs-field__tab-button'")
    expect(progress).toContain("'.tabs-field__tabs'")
    expect(progress).toContain("'.tabs-field__tab-button'")
  })
})
