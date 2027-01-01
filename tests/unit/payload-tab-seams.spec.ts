/**
 * The Payload tab markup the admin components stand on, read off the installed
 * source. Payload exposes no tab API, so a component reaches a tab's own button
 * by class: `EventScheduleNotice` clicks it, `TranslationsProgress` portals a
 * count into it, and the dashboard's own tabs borrow its look. A release that
 * renames a class breaks nothing loudly, so it fails here instead.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

const ROOT = resolve(__dirname, '../..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

const UI = 'node_modules/@payloadcms/ui/dist'
const tab = read(`${UI}/fields/Tabs/Tab/index.js`)
const tabs = read(`${UI}/fields/Tabs/index.js`)
const styles = read(`${UI}/styles.css`)

const COMPONENTS = 'src/components'
/** Every tab class a component or its stylesheet names, whichever file holds it. */
const named = [
  ...new Set(
    readdirSync(join(ROOT, COMPONENTS), { encoding: 'utf8', recursive: true })
      .filter((file) => /\.(tsx?|s?css)$/.test(file))
      .flatMap((file) => read(join(COMPONENTS, file)).match(/tabs-field[\w-]*/g) ?? []),
  ),
]

describe('the Payload tab markup the admin reaches by class', () => {
  it('classes a tab’s button `tabs-field__tab-button`', () => {
    expect(tab).toContain("const baseClass = 'tabs-field__tab-button'")
    expect(tab).toMatch(/\[baseClass,[^\]]*\]\.filter\(Boolean\)/)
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

  /** Named ⊆ shipped. The floor is the other direction: with none named, delete this file. */
  it('still styles every tab class a component names', () => {
    expect(named).toContain('tabs-field__tab-button')
    expect(named.filter((name) => !styles.includes(`.${name}`))).toEqual([])
  })
})
