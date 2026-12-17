/**
 * Sanitizers for free text going into a single-line header or serialized
 * property, where a line break lets the remainder be read as structure. Two
 * live sinks, both fed by manager-authored fields (event title, client name):
 *
 * - an email header — a CR/LF ends it and injects the next line as another
 *   header (`Bcc:` the obvious abuse);
 * - an ICS calendar property — ical-generator escapes the VEVENT TEXT fields
 *   but not the calendar-level `name`, where a CR/LF injects calendar lines.
 *
 * Sanitizing where a value becomes a line covers rows that already exist.
 */

/**
 * Collapse a value to a single line: line breaks (and any run of whitespace)
 * become one space. Safe for an email `Subject` or an ICS property value, both
 * of which may legitimately contain quotes and punctuation.
 */
export function stripNewlines(value: string): string {
  return value
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * `stripNewlines` plus the quoting a display name needs inside
 * `Display Name <address>`.
 *
 * A comma ends an address and makes the rest of the name a second one, so an
 * unquoted manager-authored name can turn one `Reply-To` or `From` into two —
 * the second unroutable, which Resend refuses outright. So every RFC 5322 `specials`
 * character forces the quoted-string form, and `"`,
 * `<` and `>` are dropped rather than escaped: nothing inside the quotes can
 * close them.
 */
export function headerDisplayName(value: string): string {
  const text = stripNewlines(value).replace(/["<>]/g, ' ').replace(/\s+/g, ' ').trim()
  return /[(),.:;@[\\\]]/.test(text) ? `"${text}"` : text
}
