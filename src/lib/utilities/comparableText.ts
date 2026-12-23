/**
 * Text as two spellings of one name compare: case, accents and punctuation
 * dropped, so `Saint-Étienne` is `saint etienne`. Only the combining diacritics
 * (U+0300–U+036F) are dropped; any other mark splits its word instead.
 */
export function comparableText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}
