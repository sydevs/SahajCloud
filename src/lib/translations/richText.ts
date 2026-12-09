/**
 * A richText translation key's code copy — its English `default` and its
 * machine translations — is written as a small Markdown subset, and served as
 * the Lexical tree the admin's own editor persists.
 *
 * The subset is what `basicRichTextEditor` can hold: paragraphs (separated by a
 * blank line), a line break inside one (a single newline), `**bold**`,
 * `*italic*`, `***both***`, and `[text](url)`.
 * Payload's own `convertMarkdownToLexical` needs the sanitized editor config and
 * an async boot, and accepts far more syntax than this editor can render; the
 * values below fill the editor's own serialized node types field for field, so
 * a stored override and a served default are the same shape to a reader.
 */

import type { SerializedLinkNode } from '@payloadcms/richtext-lexical'
import type {
  SerializedEditorState,
  SerializedLineBreakNode,
  SerializedParagraphNode,
  SerializedTextNode,
} from 'lexical'

const FORMAT_BOLD = 1
const FORMAT_ITALIC = 2

type InlineNode = SerializedTextNode | SerializedLinkNode | SerializedLineBreakNode

function text(value: string, format: number): SerializedTextNode {
  return { type: 'text', version: 1, format, text: value, detail: 0, mode: 'normal', style: '' }
}

const INLINE = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*\*([^*]+)\*\*\*|\*\*([^*]+)\*\*|\*([^*]+)\*/g

function inline(source: string): InlineNode[] {
  return source
    .split('\n')
    .flatMap((line, i): InlineNode[] =>
      i === 0 ? formatted(line) : [{ type: 'linebreak', version: 1 }, ...formatted(line)],
    )
}

function formatted(source: string): (SerializedTextNode | SerializedLinkNode)[] {
  const nodes: (SerializedTextNode | SerializedLinkNode)[] = []
  let last = 0
  for (const match of source.matchAll(INLINE)) {
    const index = match.index ?? 0
    if (index > last) nodes.push(text(source.slice(last, index), 0))
    const [, linkText, url, both, bold, italic] = match
    if (linkText !== undefined && url !== undefined) {
      nodes.push({
        type: 'link',
        version: 3,
        format: '',
        indent: 0,
        direction: null,
        fields: { linkType: 'custom', url, newTab: false },
        children: [text(linkText, 0)],
      })
    } else if (both !== undefined) nodes.push(text(both, FORMAT_BOLD | FORMAT_ITALIC))
    else if (bold !== undefined) nodes.push(text(bold, FORMAT_BOLD))
    else if (italic !== undefined) nodes.push(text(italic, FORMAT_ITALIC))
    last = index + match[0].length
  }
  if (last < source.length) nodes.push(text(source.slice(last), 0))
  return nodes
}

/** The Lexical tree for one Markdown-subset value. */
export function markdownToLexical(
  markdown: string,
): SerializedEditorState<SerializedParagraphNode> {
  const paragraphs = markdown
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
  return {
    root: {
      type: 'root',
      version: 1,
      format: '',
      indent: 0,
      direction: null,
      children: paragraphs.map((p) => ({
        type: 'paragraph',
        version: 1,
        format: '',
        indent: 0,
        direction: null,
        textFormat: 0,
        textStyle: '',
        children: inline(p),
      })),
    },
  }
}

const MARKS: Record<number, string> = {
  [FORMAT_BOLD]: '**',
  [FORMAT_ITALIC]: '*',
  [FORMAT_BOLD | FORMAT_ITALIC]: '***',
}

function inlineMarkdown(node: unknown): string {
  if (typeof node !== 'object' || node === null) return ''
  const n = node as {
    type?: string
    text?: string
    format?: number
    children?: unknown[]
    fields?: { url?: string }
  }
  if (n.type === 'linebreak') return '\n'
  if (n.type === 'text') {
    const mark = MARKS[(n.format ?? 0) & (FORMAT_BOLD | FORMAT_ITALIC)] ?? ''
    return `${mark}${n.text ?? ''}${mark}`
  }
  const inner = (n.children ?? []).map(inlineMarkdown).join('')
  return n.type === 'link' && n.fields?.url ? `[${inner}](${n.fields.url})` : inner
}

/**
 * The Markdown subset for a stored Lexical value — the inverse of
 * {@link markdownToLexical} over what the editor can hold. A format the subset
 * has no mark for (underline, code) is dropped rather than refused, so any
 * stored value has a canonical text.
 */
export function lexicalToMarkdown(value: unknown): string {
  if (typeof value !== 'object' || value === null) return ''
  const root = (value as { root?: { children?: unknown[] } }).root
  return (root?.children ?? [])
    .map(inlineMarkdown)
    .filter((p) => p.trim().length > 0)
    .join('\n\n')
}

/** Every link target in a Markdown-subset value, in order. */
export function markdownLinks(markdown: string): string[] {
  return [...markdown.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1] as string)
}
