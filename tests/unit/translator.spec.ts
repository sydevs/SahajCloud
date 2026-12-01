import { describe, expect, it } from 'vitest'

import { EMAIL_STRING_DEFAULTS } from '@/lib/translations/emailStrings'
import { createTranslator } from '@/lib/translations/translator'

describe('createTranslator — placeholders', () => {
  const t = createTranslator({
    greeting: 'Hi %{name}, welcome',
    repeated: '%{count} of %{count}',
    subject: "You're registered for %{event}",
  })

  it('substitutes %{...} placeholders', () => {
    expect(t('greeting', { name: 'Jo' })).toBe('Hi Jo, welcome')
  })

  it('substitutes numbers and repeated placeholders', () => {
    expect(t('repeated', { count: 8 })).toBe('8 of 8')
  })

  it('leaves an unknown placeholder intact so the copy error is visible', () => {
    expect(t('greeting', { nope: 'Jo' })).toBe('Hi %{name}, welcome')
  })

  it('fills a placeholder named like an i18next option instead of obeying it', () => {
    const named = createTranslator({ line: '%{ns} %{lng} %{context}' })
    expect(named('line', { ns: 'a', lng: 'b', context: 'c' })).toBe('a b c')
  })

  it('returns the key for a key the table does not hold', () => {
    expect(t('missing' as 'greeting')).toBe('missing')
  })

  it('never expands a placeholder or nesting inside a value', () => {
    // An event title is manager-authored, and reaches a Subject line.
    expect(t('subject', { event: 'Class %{event} $t(greeting)' })).toBe(
      "You're registered for Class %{event} $t(greeting)",
    )
  })

  it('leaves markup in a value unescaped, for React to escape where it renders', () => {
    expect(t('subject', { event: 'Tom & <Jerry>' })).toBe("You're registered for Tom & <Jerry>")
  })
})

describe('createTranslator — plurals', () => {
  // Forms that name their own CLDR category, so the selected one is visible in
  // the output. (In production these are localized copy, not category labels.)
  const forms = {
    sessions_count_one: 'ONE:%{count}',
    sessions_count_few: 'FEW:%{count}',
    sessions_count_many: 'MANY:%{count}',
    sessions_count_other: 'OTHER:%{count}',
  }

  it('selects English one/other and interpolates the count', () => {
    const t = createTranslator(forms, 'en')
    expect(t('sessions_count', { count: 1 })).toBe('ONE:1')
    expect(t('sessions_count', { count: 8 })).toBe('OTHER:8')
  })

  it('defaults to English when no locale is given', () => {
    expect(createTranslator(forms)('sessions_count', { count: 2 })).toBe('OTHER:2')
    expect(createTranslator(forms, null)('sessions_count', { count: 2 })).toBe('OTHER:2')
  })

  it('selects Russian one/few/many by CLDR', () => {
    // ru: 1,21 → one; 2–4 → few; 5–20 → many
    const t = createTranslator(forms, 'ru')
    expect(t('sessions_count', { count: 1 })).toBe('ONE:1')
    expect(t('sessions_count', { count: 2 })).toBe('FEW:2')
    expect(t('sessions_count', { count: 5 })).toBe('MANY:5')
    expect(t('sessions_count', { count: 21 })).toBe('ONE:21')
  })

  it('selects Ukrainian one/few/many by CLDR', () => {
    const t = createTranslator(forms, 'uk')
    expect(t('sessions_count', { count: 1 })).toBe('ONE:1')
    expect(t('sessions_count', { count: 3 })).toBe('FEW:3')
    expect(t('sessions_count', { count: 8 })).toBe('MANY:8')
  })

  it('selects Czech one/few/other — integer 5 is `other`, not `many`', () => {
    // cs integers: 1 → one; 2–4 → few; 5+ → other (many is fractions only)
    const t = createTranslator(forms, 'cs')
    expect(t('sessions_count', { count: 1 })).toBe('ONE:1')
    expect(t('sessions_count', { count: 3 })).toBe('FEW:3')
    expect(t('sessions_count', { count: 5 })).toBe('OTHER:5')
  })

  it('falls back to _other when the selected form is missing or blank', () => {
    // Russian 2 → few, but with `few` absent it must fall back, not blank out.
    const { sessions_count_few: _few, ...withoutFew } = forms
    expect(createTranslator(withoutFew, 'ru')('sessions_count', { count: 2 })).toBe('OTHER:2')
    const blankFew = { ...forms, sessions_count_few: '' }
    expect(createTranslator(blankFew, 'ru')('sessions_count', { count: 2 })).toBe('OTHER:2')
  })

  it('refuses a plural family read without a count, or by one of its forms', () => {
    const t = createTranslator(forms, 'en')
    // @ts-expect-error -- no `count`, so i18next would render the key itself
    expect(t('sessions_count')).toBe('sessions_count')
    // @ts-expect-error -- `values` carrying no `count` is no better
    expect(t('sessions_count', { name: 'Jo' })).toBe('sessions_count')
    // Resolves, but only the English form: a hand-picked category is wrong in
    // every locale whose rules differ, so the type refuses it.
    // @ts-expect-error -- a form is picked by `Intl.PluralRules`, never by hand
    expect(t('sessions_count_one', { count: 1 })).toBe('ONE:1')
  })

  it('renders the real English defaults with correct singular/plural', () => {
    const t = createTranslator(EMAIL_STRING_DEFAULTS, 'en')
    expect(t('sessions_count', { count: 1 })).toBe('1 session')
    expect(t('sessions_count', { count: 8 })).toBe('8 sessions')
  })
})
