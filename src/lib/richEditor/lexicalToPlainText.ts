import { convertLexicalToPlaintext } from '@payloadcms/richtext-lexical/plaintext'

/**
 * A Lexical rich-text value as plain text — the inverse of `plainTextToLexical`
 * next door, and the only flattener to plain text in this repo (#961);
 * `@/lib/translations/richText` writes Markdown instead. Blocks separate with a
 * blank line and a soft break stays one newline, so `/\n{2,}/` splits the blocks.
 *
 * It adds totality: Payload's converter throws a `TypeError` on a malformed tree,
 * and every caller here reads a value another party stored — an events
 * `description`, or a `proposed` patch `validateProposal` deliberately does not
 * check — and wants a projection, not an exception.
 */
export function lexicalToPlainText(value: unknown): string {
  if (!value || typeof value !== 'object') return ''
  try {
    return convertLexicalToPlaintext({ data: value as never }).trim()
  } catch {
    return ''
  }
}
