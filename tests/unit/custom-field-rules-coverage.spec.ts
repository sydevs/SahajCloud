/**
 * The three `docs/rules/admin-ui.md` rules a custom field component can break silently
 * — the width merge, the id's home, the focus ring — walked over the whole population,
 * not the components that happened to be fixed (#1247). The fourth, a `<div onClick>`
 * control, is `jsx-a11y/no-static-element-interactions`, which also covers the frontend.
 *
 * ⚠ **This measures text, not behaviour.** It cannot tell which element an attribute
 * sits on beyond the one opening tag it reads, so each rule fails on the *shape* of the
 * defect, not the defect. `admin-field-markup.spec.ts` is the behavioural half for its
 * two fields, where `label.control` is the browser's own resolution.
 */
import { readFileSync } from 'node:fs'
import { join, relative as relativeTo } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  reaches,
  registeredComponents,
  resolveSpec,
  SRC,
  sourceFiles,
} from '../utils/adminRegistrations'

const ADMIN = join(SRC, 'components/admin')

const relative = (path: string) => relativeTo(SRC, path)

/**
 * A declaration, never a comment: the rule forbids the one, not talk of it. Under
 * `src/components/admin/`, a `//` note on why a ring must not be suppressed is the
 * likeliest place the forbidden text appears. The strip takes a `//` inside a string
 * with it, a URL's included, which can hide a suppression on that line, never invent one.
 */
const withoutComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '')

const fields = registeredComponents('Field')

describe('every registered custom Field that builds a field-type root merges its field styles', () => {
  /**
   * The population is the registrations that build Payload's field markup. A
   * `ui` field rendering a banner, a button or a preview frame builds no
   * `field-type` root, so there is no root for a width to reach.
   */
  const rooted = fields.resolved.filter((field) => reaches(/\bfield-type\b/, field))

  it('resolves every registration it found', () => {
    // A specifier that resolves nowhere would leave the population silently,
    // and still satisfy any floor placed under its size.
    expect(fields.unresolved).toEqual([])
  })

  /** A scan finding nothing would make the assertion below pass by vacuum. */
  it('finds the registrations that build one', () => {
    expect(rooted.length).toBeGreaterThan(15)
  })

  it('reaches mergeFieldStyles from each one', () => {
    // `admin.width` becomes `--field-width` only through the helper, and a
    // field that merges nothing is content-width while its siblings flex.
    const skipped = rooted.filter((field) => !reaches(/\bmergeFieldStyles\(/, field))
    expect(skipped.map(relative)).toEqual([])
  })
})

describe('no FieldLabel is left resolving to a non-control', () => {
  /**
   * A `path` or `htmlFor` on `FieldLabel` claims some control carries that id. The subject
   * is the module building the `field-type` root, the markup a label resolves against — a
   * child it renders can make the claim, as the Regions join table's heading did. A
   * standalone `Label:` on a built-in field is not asked: its control is Payload's input.
   */
  const CLAIMS_A_CONTROL = /<FieldLabel\b[^>]*\b(?:path|htmlFor)=/

  /**
   * The id on a real control: on a focusable element, as `inputId` (which `ReactSelect`
   * forwards to react-select's input), or inside `TextInput`, which spells `field-<path>`
   * itself (`dist/fields/Text/Input.js`). ⚠ **`htmlFor` is not one of them**: it is the
   * claim being checked, and accepting it here let every claimant pass until a proof run.
   */
  const ID_ON_A_CONTROL =
    /<(?:input|select|textarea|button)\b[^>]*\bid=\{fieldId\(|\binputId=\{fieldId\(|<TextInput\b/

  const roots = sourceFiles(ADMIN, /\.tsx$/).filter((path) =>
    /\bfield-type\b/.test(readFileSync(path, 'utf8')),
  )

  const claimants = roots.filter((path) => reaches(CLAIMS_A_CONTROL, path))

  it('finds the roots whose label claims a control', () => {
    expect(claimants.length).toBeGreaterThan(3)
  })

  it('puts that id on a control, never on the wrapper', () => {
    // Every one of these orphans put it on the `field-type` root instead, so
    // the label resolved to a `<div>`.
    const orphaned = claimants.filter((path) => !reaches(ID_ON_A_CONTROL, path))
    expect(orphaned.map(relative)).toEqual([])
  })

  /**
   * ⚠ **This check holds one direction only**, and `tests/AGENTS.md` asks which: a label
   * that claims a control must have one. The converse — a composite claiming nothing must
   * name its control with `aria-label` — is not asserted: most of this population is a
   * read-only panel with no control to name, whose label text is its whole accessible name.
   */
})

describe('no admin module suppresses the focus ring without replacing it', () => {
  /**
   * Payload paints the ring from one global rule, `:focus-visible { outline:
   * var(--accessibility-outline) }` (`@payloadcms/ui/dist/scss/app.scss`), so an
   * `outline` of `none` or `0` on a keyboard-operable control removes the only focus
   * indicator it has. A replacement is a stylesheet rule, so a suppression belongs there.
   */
  const SUPPRESSION = /outline:\s*(?:'none'|"none"|none\b|0\b)/

  /**
   * `:focus` and `:focus-within` count as a redraw: a text-entry control answers focus
   * however it was reached, as Payload's own `formInput` does with a border colour. Only
   * a *button* owes the narrower selector.
   */
  const FOCUS_SELECTOR = /:focus-visible\b|:focus-within\b|:focus\b/

  it('suppresses none of it inline, where no focus selector can reach', () => {
    // An inline suppression cannot be conditioned on focus at all, and the `onFocus`
    // handler standing in for it fires on a mouse click too — the thing
    // `:focus-visible` exists to tell apart.
    const inline = sourceFiles(ADMIN).filter((path) =>
      SUPPRESSION.test(withoutComments(readFileSync(path, 'utf8'))),
    )
    expect(inline.map(relative)).toEqual([])
  })

  it('redraws it under a focus selector in every sheet that suppresses it', () => {
    // The granularity is the file, not the declaration: this cannot tell that
    // the replacement covers the control that was suppressed. It fails the
    // shape the defect took — a suppression with no focus rule in the sheet.
    const sheets = sourceFiles(ADMIN, /\.(css|scss)$/)
      .map((path) => ({ path, source: withoutComments(readFileSync(path, 'utf8')) }))
      .filter(({ source }) => SUPPRESSION.test(source) && !FOCUS_SELECTOR.test(source))
    expect(sheets.map(({ path }) => relative(path))).toEqual([])
  })
})

describe('the shared registration walk', () => {
  it('resolves a folder barrel, a bare file, and an export suffix alike', () => {
    // The three spellings a registration takes. An earlier resolver dropped
    // the first and the third, taking their components out of every rule above.
    const from = join(SRC, 'collections/Regions/Regions.ts')
    expect(resolveSpec('@/components/admin/RegionEvents', from)).toBe(
      join(ADMIN, 'RegionEvents/index.tsx'),
    )
    expect(resolveSpec('@/components/admin/TimestampInput', from)).toBe(
      join(ADMIN, 'TimestampInput.tsx'),
    )
    expect(resolveSpec('@/components/admin/TranscriptPanel#FileTranscriptField', from)).toBe(
      join(ADMIN, 'TranscriptPanel/index.ts'),
    )
  })

  it('reads a registration written as a constant', () => {
    // These three are registered no other way, so a walk that reads quoted
    // paths alone leaves them out — and out of `unresolved` too, where the
    // assertion above would have caught them.
    expect(fields.resolved).toEqual(
      expect.arrayContaining([
        join(ADMIN, 'StringSelectField/index.ts'),
        join(ADMIN, 'ReadinessField/index.ts'),
        join(ADMIN, 'SubmissionReview/SubmissionData.tsx'),
      ]),
    )
  })
})
