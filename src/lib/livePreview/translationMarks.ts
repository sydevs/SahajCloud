/**
 * Invisible translation-key marks: a string carries the key it was translated from, in characters
 * a browser never draws, so a translation preview can find every place one key is on screen.
 *
 * ⚠ **One protocol in two repos, kept byte-identical rather than shared as a package**:
 * SahajAtlasWeb's `src/config/live-preview/translation-marks.ts` (the widget) and SahajCloud's
 * `src/lib/livePreview/translationMarks.ts` (its email preview). A consumer marks its strings, and
 * the admin's translation row sends `{ type: TRANSLATION_FOCUS_MESSAGE, key }` to the preview
 * frame. Change both or neither.
 *
 * The four digit characters are the zero-width set `@vercel/stega` also encodes in, and both
 * delimiters are default-ignorable, so no font draws them. Hand-rolled rather than depending on
 * that package: the key alphabet here is ASCII, and a 40-line codec needs no dependency in either
 * repo.
 *
 * ⚠ **Marked copy is only for a preview.** A mark makes an empty string non-empty and adds
 * characters a `.length`, a comparison or a `split` will see, so nothing outside a preview
 * session may ever mark.
 */

/** The admin → preview message: highlight this key, or nothing for `null`. */
export const TRANSLATION_FOCUS_MESSAGE = 'translation-focus'

/** The preview → admin answer: how many visible places show the key. */
export const TRANSLATION_FOCUS_RESULT_MESSAGE = 'translation-focus-result'

const DIGITS = ['​', '‌', '‍', '﻿'] as const
const OPEN = '⁣'
const CLOSE = '⁤'
const MARK = /⁣([​‌‍﻿]+)⁤/g

/** The mark for one key: each character code as four base-4 digits, between the delimiters. */
export function encodeKey(key: string): string {
  let digits = ''

  for (const char of key) {
    const code = char.charCodeAt(0) & 0xff

    for (let shift = 6; shift >= 0; shift -= 2) digits += DIGITS[(code >> shift) & 3]
  }

  return `${OPEN}${digits}${CLOSE}`
}

/** Text with its key appended. An empty or blank string stays as it is, so it still reads as empty. */
export function markText(text: string, key: string): string {
  return text.trim() ? `${text}${encodeKey(key)}` : text
}

const decodeDigits = (digits: string): string => {
  let key = ''

  for (let i = 0; i + 4 <= digits.length; i += 4) {
    let code = 0

    for (let j = 0; j < 4; j++)
      code = (code << 2) | DIGITS.indexOf(digits[i + j] as (typeof DIGITS)[number])
    key += String.fromCharCode(code)
  }

  return key
}

/** Every key marked in a string, in order. */
export function readMarks(text: string): string[] {
  return [...text.matchAll(MARK)].map((match) => decodeDigits(match[1]))
}

/** Whether a string carries any mark, without decoding it. */
export function hasMarks(text: string): boolean {
  return text.includes(OPEN)
}

/** The text with every mark taken out. */
export function stripMarks(text: string): string {
  return text.replace(MARK, '')
}
