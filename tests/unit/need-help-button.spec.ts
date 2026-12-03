/**
 * @vitest-environment jsdom
 *
 * `NeedHelpButton` — the header's support button, portalled beside the locale
 * select. A DOM is needed because the behaviour is what it does to a node it
 * does not own: it mounts into Payload's `.app-header`, publishes its width
 * there for `custom.scss`, and must take that width back on unmount, or the
 * locale select stays shifted on a header with no button.
 *
 * The stand-in for `@payloadcms/ui`'s `Button` reproduces only `onClick` on a
 * `<button>`, and `useModal` only `openModal`. `HelpModal` is stubbed out: its
 * send is `help-request.int.spec.ts`'s. jsdom has no layout and no
 * `ResizeObserver`, so `offsetWidth` and the observer are stubbed.
 */
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { openModal } = vi.hoisted(() => ({ openModal: vi.fn() }))

vi.mock('@payloadcms/ui', () => ({
  Button: ({ children, onClick }: { children: ReactNode; onClick: () => void }) =>
    createElement('button', { onClick, type: 'button' }, children),
  useModal: () => ({ openModal }),
}))

vi.mock('@/components/admin/NeedHelpButton/HelpModal', () => ({ HelpModal: () => null }))

import { NeedHelpButton } from '@/components/admin/NeedHelpButton/NeedHelpButton'

const WIDTH = 96

describe('NeedHelpButton', () => {
  let header: HTMLElement
  let root: Root

  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    )
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(WIDTH)

    header = document.createElement('header')
    header.className = 'app-header'
    const actions = document.createElement('div')
    header.appendChild(actions)
    document.body.appendChild(header)
    root = createRoot(actions)
    act(() => root.render(createElement(NeedHelpButton)))
  })

  afterEach(() => {
    header.remove()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('mounts directly in the header, and opens the help form rather than a mail app', () => {
    const help = header.querySelector(':scope > .need-help')
    expect(help?.querySelector('a')).toBeNull()
    expect(header.style.getPropertyValue('--need-help-width')).toBe(`${WIDTH}px`)

    act(() => help?.querySelector('button')?.click())
    expect(openModal).toHaveBeenCalledWith('need-help')
  })

  it('takes its width back from the header on unmount', () => {
    act(() => root.unmount())

    expect(header.querySelector('.need-help')).toBeNull()
    expect(header.style.getPropertyValue('--need-help-width')).toBe('')
  })
})
