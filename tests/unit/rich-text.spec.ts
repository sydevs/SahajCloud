/** The Markdown subset a richText translation key's code copy is written in. */
import { describe, expect, it } from 'vitest'

import { lexicalToMarkdown, markdownLinks, markdownToLexical } from '@/lib/translations/richText'

type Inline = {
  type: string
  format?: number
  text?: string
  fields?: { url: string }
  children?: Inline[]
}
const paragraphs = (markdown: string) =>
  (markdownToLexical(markdown).root.children as unknown as { children: Inline[] }[]).map(
    (p) => p.children,
  )

describe('markdownToLexical', () => {
  it('builds a bold, an italic and a bold italic text node', () => {
    const [nodes] = paragraphs('**b** *i* ***both***')
    expect(
      nodes!.filter((n) => n.type === 'text' && n.format).map((n) => [n.text, n.format]),
    ).toEqual([
      ['b', 1],
      ['i', 2],
      ['both', 3],
    ])
  })

  it('builds a link node holding its url and text', () => {
    const [nodes] = paragraphs('See [the guide](https://example.test/a) now')
    const link = nodes!.find((n) => n.type === 'link')!
    expect(link.fields?.url).toBe('https://example.test/a')
    expect(link.children?.[0]?.text).toBe('the guide')
  })

  it('splits paragraphs on a blank line', () => {
    expect(paragraphs('one\n\ntwo\n  \nthree')).toHaveLength(3)
  })

  it('keeps a single newline inside its paragraph as a line break', () => {
    const [nodes] = paragraphs('one\ntwo')
    expect(paragraphs('one\ntwo')).toHaveLength(1)
    expect(nodes!.map((n) => n.type)).toEqual(['text', 'linebreak', 'text'])
  })

  it('builds no paragraph for empty input', () => {
    expect(markdownToLexical('  \n\n ').root.children).toEqual([])
  })
})

describe('lexicalToMarkdown', () => {
  it.each([
    ['plain text', 'Just text'],
    ['bold', 'a **bold** word'],
    ['italic', 'an *italic* word'],
    ['bold italic', 'a ***both*** word'],
    ['a link', 'read [the guide](https://example.test/a) now'],
    ['paragraphs', 'first\n\nsecond'],
    ['a single line break', 'first\nsecond'],
    ['everything', '**Hi** [x](https://e.test)\nline *two*\n\nNext'],
  ])('round-trips %s', (_name, markdown) => {
    expect(lexicalToMarkdown(markdownToLexical(markdown))).toBe(markdown)
  })

  it('is empty for anything that is not a Lexical document', () => {
    expect(lexicalToMarkdown(null)).toBe('')
    expect(lexicalToMarkdown('x')).toBe('')
    expect(lexicalToMarkdown({})).toBe('')
  })

  it('drops a format the subset has no mark for, keeping the text', () => {
    const tree = {
      root: {
        children: [{ type: 'paragraph', children: [{ type: 'text', format: 8, text: 'under' }] }],
      },
    }
    expect(lexicalToMarkdown(tree)).toBe('under')
  })
})

describe('markdownLinks', () => {
  it('lists every link target in order', () => {
    expect(markdownLinks('[a](https://a.test) and [b](/b)')).toEqual(['https://a.test', '/b'])
    expect(markdownLinks('none')).toEqual([])
  })
})
