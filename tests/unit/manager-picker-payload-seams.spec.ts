/**
 * The Payload internals `ManagerPicker` stands on, read off the installed
 * source. None of them is a public contract, and a Payload release that moves
 * one breaks nothing loudly: the Invite option or a held manager's label just
 * disappears. So a bump that changes one fails here instead, naming the seam.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

const UI = join(resolve(__dirname, '../..'), 'node_modules/@payloadcms/ui/dist')
const read = (path: string) => readFileSync(join(UI, path), 'utf8')

describe("the Payload seams ManagerPicker's invite option relies on", () => {
  const input = read('fields/Relationship/Input.js')

  it('builds the menu through formatDisplayedOptions, the one hook that can add an option', () => {
    // The call existing is the seam; the ternary around it is a reformat away.
    expect(input).toMatch(/formatDisplayedOptions\(options\)/)
  })

  it('records the pick before onChange runs, which is why the picker remounts the input', () => {
    // If this stops holding, the `generation` remount may be removable.
    expect(input).toMatch(/valueRef\.current = selected;\s*onChange\(selected\)/)
  })

  it('puts `field-<path>` on its root, which the search listeners match', () => {
    expect(input).toMatch(/id: `field-\$\{path\.replace\(\/\\\.\/g, '__'\)\}`/)
  })

  it("names react-select's control `rs__control`, which the search listener matches", () => {
    expect(read('elements/ReactSelect/index.js')).toContain('classNamePrefix: "rs"')
  })

  it('clears its options whenever `relationTo` changes identity, so ours is module-level', () => {
    expect(input).toMatch(/type: 'CLEAR'[\s\S]{0,400}?\}, \[[^\]]*relationTo[^\]]*\]/)
  })

  it('filters options by their label, which is what the invite label has to carry', () => {
    expect(input).toMatch(/const filterOption = useCallback\([\s\S]{0,600}?String\(item\.label\)/)
  })
})
