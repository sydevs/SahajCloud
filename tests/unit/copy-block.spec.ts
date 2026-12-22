/**
 * @vitest-environment jsdom
 *
 * Every prefilled value on the Install tab has a Copy button that copies it
 * **exactly** (#1055).
 *
 * What needs a DOM is that the rendered value and the copied value are one string.
 * Either half can drift silently — markup that trimmed its own whitespace, a Copy
 * button handed a label — and a volunteer pastes something that looks right. A
 * generated `routers.js` is 70 lines whose first wrong character breaks a site.
 *
 * The stand-in records `CopyToClipboard`'s `value` prop, which Payload's own
 * copies verbatim (`@payloadcms/ui/dist/elements/CopyToClipboard`).
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Snippet } from '@/components/admin/CopyBlock'

const copied = vi.hoisted(() => ({ values: [] as string[], shown: [] as string[] }))
vi.mock('@payloadcms/ui', () => ({
  CopyToClipboard: ({ value }: { value: string }) => {
    copied.values.push(value)
    return createElement('button', { type: 'button' }, 'Copy')
  },
  // Monaco cannot boot in jsdom; what matters is the `value` it is handed,
  // which Payload's editor renders verbatim.
  CodeEditor: ({ value }: { value: string }) => {
    copied.shown.push(value)
    return createElement('div', { 'data-editor': true })
  },
}))

const { CopyBlock } = await import('@/components/admin/CopyBlock')
const { tracksFor } = await import('@/components/admin/InstallGuide/steps/steps')
const { DEFAULT_EMBED } = await import('@/lib/clients/site')

const VALUES = {
  apiKey: 'abc-123',
  prefix: 'free-classes',
  atlasUrl: '/free-classes',
  cmsUrl: 'https://cms.sahajatlas.com',
  pageUrl: 'https://sahajayoga.ca/free-classes',
  widgetUrl: 'https://sahajatlas.com',
  embed: DEFAULT_EMBED,
}

let container: HTMLElement
let root: Root

// The string a volunteer sees: the `<code>` for a value, the editor's for code.
const shownValue = () => container.querySelector('code')?.textContent ?? copied.shown.at(-1)

beforeEach(() => {
  copied.values = []
  copied.shown = []
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

const render = (snippet: Snippet) => {
  act(() => {
    root.render(createElement(CopyBlock, { snippet }))
  })
}

describe('CopyBlock', () => {
  it('hands the Copy button the value, not the label', () => {
    render({ label: 'API key', value: 'abc-123', kind: 'text' })
    expect(copied.values).toEqual(['abc-123'])
  })

  it('renders the same string it offers to copy', () => {
    const value = 'line one\n  indented\nline three'
    render({ label: 'Page code', value, kind: 'javascript' })
    expect(shownValue()).toBe(value)
    expect(copied.values[0]).toBe(value)
  })

  it('shows code under its label, so a volunteer knows which box it goes in', () => {
    render({ label: 'backend/routers.js', value: 'export {}', kind: 'javascript' })
    expect(container.textContent).toContain('backend/routers.js')
  })

  it('names a single value for assistive technology, beside it on one line', () => {
    render({
      label: 'Server URL',
      value: 'https://sahajatlas.com/auto.js?key=abc-123',
      kind: 'text',
    })
    const group = container.querySelector('[role="group"]')
    expect(group?.getAttribute('aria-label')).toBe('Server URL')
    expect(group?.querySelector('code')?.nextElementSibling?.textContent).toBe('Copy')
  })
})

describe('every snippet on every track', () => {
  it('offers its own exact value to the clipboard', () => {
    // The criterion is per snippet, so this walks all of them rather than
    // trusting one representative.
    const tracks = tracksFor(VALUES)
    const snippets = Object.values(tracks)
      .flatMap((track) => [...track.steps, ...(track.more?.steps ?? [])])
      .flatMap((step) => step.actions)
      .flatMap((action) => (typeof action !== 'string' && action.snippet ? [action.snippet] : []))
    expect(snippets.length).toBeGreaterThan(0)

    for (const snippet of snippets) {
      copied.values = []
      copied.shown = []
      render(snippet)
      expect(copied.values, snippet.label).toEqual([snippet.value])
      expect(shownValue(), snippet.label).toBe(snippet.value)
    }
  })
})
