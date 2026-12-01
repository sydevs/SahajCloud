/**
 * `t()` over a flat table of `%{name}` strings, through i18next.
 *
 * SahajAtlasWeb and WeMeditateWeb read SahajCloud's translations through
 * i18next too, with the same `%{`/`}` delimiters and `_one`/`_few`/`_many`/
 * `_other` plural keys, so a string renders the same in an email, in the admin
 * and on either site. Their fallback and key-nesting options are their own.
 */

import type { PluralCategory } from './pluralCategories'

import i18next from 'i18next'

import { DEFAULT_LOCALE, type LocaleCode } from '@/lib/locales'

/** The base key of each plural family in `K`: `sessions_count_one` → `sessions_count`. */
type PluralBase<K extends string> = K extends `${infer Base}_${PluralCategory}` ? Base : never

/** Every key in `K` that is not one form of a plural family. */
type SingularKey<K extends string> = K extends `${string}_${PluralCategory}` ? never : K

type Values = Record<string, string | number>

/** Two call shapes: a plural base needs a `count`, any other key needs nothing. */
type Translate<K extends string> = {
  (key: PluralBase<K>, values: Values & { count: number }): string
  (key: SingularKey<K>, values?: Values): string
}

/**
 * A plural family is read by its base key with a `count` — never by one of its
 * forms, and never without a `count`: i18next has no bare `<key>` to fall back
 * to, so a countless call would render the key itself into a registrant's
 * email. It picks `<key>_<category>` by `Intl.PluralRules`, and falls back to
 * `<key>_other`. `values` fill `%{name}` placeholders. An unknown placeholder
 * is left in place, and a missing key returns the key, so either mistake shows
 * in the output instead of rendering blank.
 */
export function createTranslator<K extends string>(
  strings: Readonly<Record<K, string>>,
  locale?: LocaleCode | null,
): Translate<K> {
  const lng = locale ?? DEFAULT_LOCALE
  const instance = i18next.createInstance()

  void instance.init({
    lng,
    fallbackLng: false,
    initAsync: false,
    resources: { [lng]: { translation: strings } },
    keySeparator: false,
    nsSeparator: false,
    interpolation: {
      // React escapes what it renders, and a subject line is plain text.
      escapeValue: false,
      prefix: '%{',
      suffix: '}',
    },
  })

  return (key: string, values: Values = {}) =>
    instance.t(key, {
      // Under `replace`, a placeholder named like an i18next option (`ns`, `lng`, `context`) is text.
      replace: values,
      ...(typeof values.count === 'number' && { count: values.count }),
    })
}
