import { DEFAULT_LOCALE } from '@/lib/locales'
import { isEnglish } from '@/lib/translations/machineFiles'

/**
 * What a row calls the text it shows when the editor saved none: what a
 * reader of the locale gets in its place.
 */
export function sourceLabel(locale: string): string {
  if (locale === DEFAULT_LOCALE) return 'Default'
  if (isEnglish(locale)) return 'From English'
  return 'Machine translated'
}
