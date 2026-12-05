/**
 * @vitest-environment jsdom
 *
 * The outline overlay's redraw lifecycle. jsdom reports no client rects, so
 * nothing is painted here — what is worth pinning is **when** it redraws: a
 * loop that never stops is a 60 fps animation frame inside the admin panel for
 * as long as a translator leaves a row focused.
 *
 * The highlighter is copied verbatim beside each consumer of the protocol, so
 * this is the one place that lifecycle is asserted at all.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  createTranslationHighlighter,
  type TranslationHighlighter,
} from '@/app/(frontend)/live-preview/emails/translationHighlight'
import { encodeKey } from '@/lib/livePreview/translationMarks'

const KEY = 'emails.when_label'

/** Animation frames, run by hand, so a redraw tail is countable. */
let queue: Map<number, FrameRequestCallback>
let next: number
let highlighter: TranslationHighlighter

/** Runs queued frames until none is left, or `cap` — which a never-ending loop hits. */
function drain(cap = 500): number {
  let ran = 0

  while (queue.size > 0 && ran < cap) {
    const [id, callback] = [...queue][0]!

    queue.delete(id)
    callback(ran)
    ran += 1
  }

  return ran
}

beforeEach(() => {
  queue = new Map()
  next = 1
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    queue.set(next, callback)
    return next++
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => queue.delete(id))
  document.body.innerHTML = `<p id="line">Tomorrow${encodeKey(KEY)}</p>`
  highlighter = createTranslationHighlighter(document)
})

// ⚠ `document` and `window` outlive a case, so an instance left focused keeps
// its own listeners and redraws into the next one's frame count.
afterEach(() => {
  highlighter.focus(null)
  vi.unstubAllGlobals()
})

describe('the translation outline overlay', () => {
  it('stops redrawing once the page has settled', () => {
    highlighter.focus(KEY)

    // The tail is bounded, so draining terminates well under the cap.
    expect(drain()).toBeLessThan(100)
    expect(queue.size).toBe(0)
  })

  it('redraws again when something moves under it', () => {
    highlighter.focus(KEY)
    drain()

    document.getElementById('line')!.append(document.createElement('span'))
    window.dispatchEvent(new Event('resize'))

    expect(queue.size).toBe(1)
    expect(drain()).toBeLessThan(100)
  })

  it('queues nothing once the outlines are cleared', () => {
    highlighter.focus(KEY)
    drain()
    expect(highlighter.focus(null)).toBe(0)

    window.dispatchEvent(new Event('resize'))
    document.body.append(document.createElement('div'))

    expect(queue.size).toBe(0)
  })
})
