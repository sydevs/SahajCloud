/**
 * `applyGlossary` — the one pass that decides how a Sahaja Yoga word is
 * spelled in a transcript (#897, success lines 7 and 8).
 *
 * Fixture pre-mortem: the cases below assume `glossary.json`'s `spellings` is an array of
 * `{ heard, written, language }` whose `language` lists base languages — `en`, never `en-AU` —
 * and that every entry names `en` and none names `ru`. The prompt cases assume one more: every
 * entry names `pt` as well, so the two languages' prompts are the same string. Verified against
 * `src/lib/glossary/glossary.json` and `src/lib/locales/index.ts`; the `glossary.json` `describe`
 * asserts the shape rather than trusting it.
 */
import { describe, expect, it } from 'vitest'

import atlasSchema from '@/globals/SahajAtlasTranslations/widget.schema.json' with { type: 'json' }
import appSchema from '@/globals/WeMeditateAppTranslations/translationsSchema.json' with { type: 'json' }
import webSchema from '@/globals/WeMeditateWebTranslations/translationsSchema.json' with { type: 'json' }

import { applyGlossary, glossaryPrompt } from '@/collections/Transcripts/glossary'
import { GLOSSARY, STYLE, TERMS } from '@/lib/glossary/spellings'
import { baseLanguage, localeLanguages } from '@/lib/locales'
import { machineLocales } from '@/lib/translations/machineFiles'

describe('applyGlossary', () => {
  it.each([
    ['the fontanel area', 'the fontanelle area'],
    ['the fentanyl bone', 'the fontanelle bone'],
    ['the kundalini rises', 'the Kundalini rises'],
    ['two bandhanas', 'two bandhans'],
    ['at the sahasrara', 'at the Sahasrara'],
    ['the anahata chakra', 'the Anahata chakra'],
    ['the swadhisthana', 'the Swadhisthana'],
  ])('rewrites %j to %j', (heard, written) => {
    expect(applyGlossary(heard, 'en')).toBe(written)
  })

  it.each([
    ['at the muladhara', 'at the Mooladhara'],
    ['the condalini rises', 'the Kundalini rises'],
    ['the kundalinee rises', 'the Kundalini rises'],
    ['the svadhisthana', 'the Swadhisthana'],
    ['the ajna chakra', 'the Agnya chakra'],
  ])('rewrites the IAST form %j to %j', (heard, written) => {
    // What a request carrying no prompt wrote (#1084). The prompt makes these
    // less likely; this pass is what guarantees they never reach a reader.
    expect(applyGlossary(heard, 'en')).toBe(written)
  })

  it.each([
    ['the manipura', 'the Manipur'],
    ['the vishuddha', 'the Vishuddhi'],
  ])('writes the classical name %j our way, giving %j', (heard, written) => {
    // Our spelling wins wherever it does not contradict the narration (#1087
    // review): `Manipur` and `Vishuddhi` are the word the narrator said, so
    // they are endings. `Nabhi` is a different word for the same chakra.
    expect(applyGlossary(heard, 'en')).toBe(written)
    expect(applyGlossary(written, 'en')).toBe(written)
  })

  it('still writes no synonym, so Nabhi never replaces Manipur', () => {
    expect(applyGlossary('the manipura chakra', 'en')).toBe('the Manipur chakra')
    expect(applyGlossary('Nabhi, Vishuddhi and Agnya', 'en')).toBe('Nabhi, Vishuddhi and Agnya')
  })

  it('leaves an already-correct form alone, so the pass is idempotent', () => {
    const once = applyGlossary('the Kundalini reaches the Sahasrara through bandhans', 'en')

    expect(once).toBe('the Kundalini reaches the Sahasrara through bandhans')
    expect(applyGlossary(once, 'en')).toBe(once)
  })

  it.each([
    ['the fontanelle area', 'the fontanelle area'],
    ['Raise the Kundalini.', 'Raise the Kundalini.'],
    [
      'anahat, anahata, swadhistan and swadhisthana',
      'Anahat, Anahata, Swadhistan and Swadhisthana',
    ],
    ['nothing here is a glossary word', 'nothing here is a glossary word'],
  ])('settles %j at %j and stays there', (text, settled) => {
    // Pinned against a literal, not a recomputation: comparing `f(f(x))` to
    // `f(x)` alone would pass for an `applyGlossary` that returned its input.
    expect(applyGlossary(text, 'en')).toBe(settled)
    expect(applyGlossary(settled, 'en')).toBe(settled)
  })

  it('keeps `fontanel` from matching inside `fontanelle`', () => {
    expect(applyGlossary('the fontanelle area', 'en')).toBe('the fontanelle area')
  })

  it('keeps `anahat` from matching inside `anahata`', () => {
    // Both are accepted transliterations, so the list fixes each one's capital
    // and never rewrites one into the other.
    expect(applyGlossary('anahat and anahata', 'en')).toBe('Anahat and Anahata')
  })

  it('matches a multi-word entry, and only whole words', () => {
    expect(applyGlossary('a sahaja yoga class', 'en')).toBe('a Sahaja Yoga class')
    expect(applyGlossary('unkundalinied', 'en')).toBe('unkundalinied')
  })

  it.each([
    ['Fontanel bone', 'Fontanelle bone'],
    ['Bandhanas help', 'Bandhans help'],
    ['Chakra by chakra', 'Chakra by chakra'],
    ['Vibrations flow', 'Vibrations flow'],
  ])('keeps the capital %j already carries, giving %j', (heard, written) => {
    // Without this the lower-case `written` of a vocabulary-record entry would
    // rewrite a sentence opening to lower case (#952 §5, review round two).
    expect(applyGlossary(heard, 'en')).toBe(written)
  })

  it('applies no entry to a language none of them names', () => {
    // Success line 8. A Latin `Sahasrara` is wrong for Russian, which wants
    // its own script, so no entry claims `ru` and a Russian transcript must
    // come back byte-identical.
    const russian = 'kundalini sahasrara'

    expect(applyGlossary(russian, 'ru')).toBe(russian)
    expect(GLOSSARY.some((entry) => entry.language.includes('ru'))).toBe(false)
  })

  it.each([
    ['en-AU', 'at the sahasrara', 'at the Sahasrara'],
    ['pt-BR', 'a kundalini sobe', 'a Kundalini sobe'],
  ] as const)('corrects a %s transcript through its base language', (locale, heard, written) => {
    // `en` covers every `en-*`, so no entry names a region. Without the
    // reduction in `applyGlossary` an Australian transcript takes no pass at
    // all, which is the silent skip a required `language` exists to prevent.
    expect(applyGlossary(heard, locale)).toBe(written)
  })

  it('corrects a Latin-script language the same way as English', () => {
    // The point of the list: these are Sanskrit words, so French wants the
    // same spelling English does rather than nothing at all.
    expect(applyGlossary('la kundalini monte vers le sahasrara', 'fr')).toBe(
      'la Kundalini monte vers le Sahasrara',
    )
    expect(applyGlossary('two bandhanas', 'nl')).toBe('two bandhans')
  })

  it('does not depend on the file’s row order', () => {
    const forwards = applyGlossary('kundalini sahasrara fontanel bandhanas', 'en')

    expect(forwards).toBe('Kundalini Sahasrara fontanelle bandhans')
    expect(applyGlossary('bandhanas fontanel sahasrara kundalini', 'en')).toBe(
      'bandhans fontanelle Sahasrara Kundalini',
    )
  })
})

type SchemaNode = { default?: unknown; properties?: Record<string, SchemaNode> }

/** Every English the three schemas declare, lower-cased — what `todoEntries` matches against. */
function declaredText(): string {
  const texts: string[] = []
  const walk = (node: SchemaNode) => {
    if (typeof node.default === 'string') texts.push(node.default)
    // A plural key declares one CLDR form per category instead of a single string.
    else if (node.default && typeof node.default === 'object')
      texts.push(...Object.values(node.default).filter((form) => typeof form === 'string'))
    for (const child of Object.values(node.properties ?? {})) walk(child)
  }
  for (const schema of [atlasSchema, appSchema, webSchema]) walk(schema as SchemaNode)
  return texts.join('\n').toLowerCase()
}

// No fixture: the committed file is the subject, because a key `baseLanguage` cannot
// resolve compiles and reads as blank, so only the data can be the gate.
describe('glossary.json', () => {
  const declaredEnglish = declaredText()
  const languages = new Set<string>(localeLanguages())
  // `todoEntries` and `styleFor` are only ever given a machine locale, so `en` is a key
  // nothing resolves — the three proper nouns' English is `term.en` itself. Two shapes,
  // because a key read off the file is a `string` and a key this spec iterates indexes a
  // `Partial<Record<BaseLanguage, …>>`; one collection types only one of those.
  const machine = machineLocales().map(baseLanguage)
  const machineKeys = new Set<string>(machine)
  // Derived, never listed: `todoEntries` attaches a term by `includes` against each key's
  // English, so a list of its own would pin today's spelling of a term as a rule, and a
  // term dead on a one-letter mismatch would read as one deliberately left blank.
  const attached = TERMS.filter((term) => declaredEnglish.includes(term.en.toLowerCase()))

  it('is not empty, so the cases above are not vacuous', () => {
    expect(GLOSSARY.length).toBeGreaterThan(10)
  })

  it('gives every entry a heard, a written and at least one base language', () => {
    for (const entry of GLOSSARY) {
      expect(typeof entry.heard).toBe('string')
      expect(entry.heard.length).toBeGreaterThan(0)
      expect(typeof entry.written).toBe('string')
      expect(entry.written.length).toBeGreaterThan(0)
      // An empty list is an entry that corrects nothing, which reads as a
      // working entry in the file and is a silent no-op in the pass.
      expect(entry.language.length).toBeGreaterThan(0)
      for (const language of entry.language) {
        expect(languages.has(language)).toBe(true)
        // A region here holds for one variant and silently leaves its
        // siblings uncorrected, so the file may not spell one.
        expect(language).not.toContain('-')
      }
      expect(new Set(entry.language).size).toBe(entry.language.length)
    }
  })

  it('carries every word #952 §5 names, correction or record', () => {
    const heard = new Set(GLOSSARY.map((entry) => entry.heard))

    // The five already written lower-case are inert passes today. They are the
    // vocabulary record, and the capital rule above is what makes them safe.
    for (const word of ['chakra', 'nadi', 'bandhan', 'puja', 'vibrations']) {
      expect(heard.has(word)).toBe(true)
    }
  })

  it('keys every rendering and style note by a language a locale resolves to', () => {
    // A key `baseLanguage` never produces is not a wrong rendering — it is no rendering
    // at all, and nothing downstream can tell that apart from one nobody wrote.
    for (const term of TERMS) {
      for (const [language, rendering] of Object.entries(term.rendering ?? {})) {
        expect(machineKeys.has(language), `${term.en}: ${language}`).toBe(true)
        // A padded value is a different string to every reader that compares one.
        expect(rendering, `${term.en}: ${language}`).toBe(rendering.trim())
        expect(rendering.length, `${term.en}: ${language}`).toBeGreaterThan(0)
      }
    }

    const styleKeys = new Set<string>(['all', ...machine])
    for (const language of Object.keys(STYLE)) {
      expect(styleKeys.has(language), language).toBe(true)
    }
  })

  it('writes a style note for every machine language, and one every language takes', () => {
    // `styleFor` falls back to `STYLE.all` alone, so a language with no note of its own
    // loses its form of address with nothing to show for it.
    expect(STYLE.all).toBeTruthy()
    for (const language of machine) {
      expect(STYLE[language], language).toBeTruthy()
    }
  })

  it('renders every term a work list can attach, in each machine language', () => {
    // The other direction: a key set that is entirely valid still drops a locale
    // silently, and that locale's next pass picks its own word again.
    // A walk that read no English would leave `attached` empty and this case vacuous.
    expect(attached.map((term) => term.en)).toContain('class')

    for (const term of attached) {
      for (const language of machine) {
        expect(term.rendering?.[language], `${term.en}: ${language}`).toBeTruthy()
      }
    }

    // And back: a rendering on a term no English names guides nobody. The likeliest
    // cause is an `en` spelled as no schema spells it, which reads as a term nobody uses.
    for (const term of TERMS.filter((term) => !attached.includes(term))) {
      expect(Object.keys(term.rendering ?? {}), term.en).toEqual([])
    }
  })

  it('names each heard form once per language', () => {
    // Two entries claiming one language for the same heard word make the pass
    // depend on row order, which the alternation is built to avoid.
    const seen = new Set<string>()

    for (const entry of GLOSSARY) {
      for (const language of entry.language) {
        const key = `${language}:${entry.heard.toLowerCase()}`
        expect(seen.has(key)).toBe(false)
        seen.add(key)
      }
    }
  })
})

describe('glossaryPrompt', () => {
  const english = glossaryPrompt('en')

  it('names our own spellings, not the forms they correct', () => {
    expect(english).toContain('Mooladhara')
    expect(english).toContain('Kundalini')
    expect(english).toContain('Sahasrara')
    // The prompt tells the vendor what to write, so a heard form in it would
    // ask for the misspelling this list exists to replace.
    expect(english).not.toContain('muladhara')
    expect(english).not.toContain('condalini')
  })

  it('names each spelling once, however many forms correct to it', () => {
    // `kundalini`, `condalini` and `kundalinee` all write `Kundalini`.
    expect(english?.match(/Kundalini/g)).toHaveLength(1)
  })

  it('carries today’s whole list, so nothing is silently cut', () => {
    // The cap bounds a list that grows; it fires on nothing today. When this
    // fails the list has outgrown the window and the cap dropped its tail —
    // decide what to leave out rather than raising the cap.
    for (const entry of GLOSSARY.filter((row) => row.language.includes('en'))) {
      expect(english, entry.written).toContain(entry.written)
    }
  })

  it('stays inside the prompt window', () => {
    // The literal, not the module's own constant: asserting against that would
    // hold for any cap, including one past the window.
    expect(english?.length).toBeLessThanOrEqual(448)
  })

  it('answers nothing for a language no entry claims', () => {
    // Russian wants its own script, so there is no prompt to send — the same
    // condition under which the pass is a no-op.
    expect(glossaryPrompt('ru')).toBeUndefined()
  })

  it('answers a regional locale through its base language', () => {
    // No entry names a region, so without the reduction both are undefined.
    expect(glossaryPrompt('en-AU')).toBe(english)
    expect(glossaryPrompt('pt-BR')).toBe(english)
  })
})
