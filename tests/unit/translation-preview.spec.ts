/**
 * @vitest-environment jsdom
 *
 * `@/lib/livePreview/translationPreview` is copied byte for byte into
 * SahajAtlasWeb and WeMeditateWeb, so this is the one place its behaviour is
 * pinned. Each consumer tests only its own glue.
 *
 * jsdom reports no client rects, so the highlighter paints nothing here. What
 * is worth pinning is **when** it redraws: a loop that never stops is a 60 fps
 * animation frame inside the admin panel for as long as a translator leaves a
 * row focused.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  answerTranslationFocus,
  createTranslationHighlighter,
  encodeKey,
  liveStrings,
  markText,
  readMarks,
  stripMarks,
  TRANSLATION_FOCUS_MESSAGE,
  TRANSLATION_FOCUS_RESULT_MESSAGE,
  type TranslationHighlighter,
} from '@/lib/livePreview/translationPreview'

describe('translation-key marks', () => {
  it('carry the key through, in characters with no width', () => {
    const marked = markText('Back', 'common.chrome.back')

    expect(stripMarks(marked)).toBe('Back')
    expect(readMarks(marked)).toEqual(['common.chrome.back'])
    expect(encodeKey('common.chrome.back')).toMatch(/^[⁣⁤​‌‍﻿]+$/)
  })

  it('read every key in a string built from several marked ones', () => {
    const inner = markText('Sunday', 'filters.days.label')
    const outer = markText(`Remove ${inner} (3 classes)`, 'filters.chrome.widen')

    expect(readMarks(outer)).toEqual(['filters.days.label', 'filters.chrome.widen'])
    expect(stripMarks(outer)).toBe('Remove Sunday (3 classes)')
  })

  it('leave a blank string as it is, so a blank check still reads it as blank', () => {
    expect(markText('', 'countries.place_title')).toBe('')
    expect(markText('  ', 'countries.place_title')).toBe('  ')
  })

  it('tell two keys apart that differ in one character', () => {
    expect(encodeKey('search.results.back_to')).not.toBe(encodeKey('search.results.back_ta'))
  })
})

describe('the strings a preview takes from the form', () => {
  const select = { countries: true, event: { display: true } }

  it('keeps only what the select names', () => {
    const data = {
      _status: 'draft',
      countries: { title: 'Cours gratuits' },
      emails: { confirmation_subject: 'Inscrit' },
      event: { auto_title: { morning: 'Matin' }, display: { register_now: "S'inscrire" } },
      id: 1,
    }

    expect(liveStrings(data, select)).toEqual({
      countries: { title: 'Cours gratuits' },
      event: { display: { register_now: "S'inscrire" } },
    })
  })

  it('leaves a blank field to the fallback the fetched bundle already holds', () => {
    const data = { countries: { locating: ' ', near_city: 'Près', title: '' } }

    expect(liveStrings(data, select)).toEqual({ countries: { near_city: 'Près' } })
  })
})

describe('the answer to a focus message', () => {
  const highlighter = { focus: vi.fn((key: null | string) => (key ? 2 : 0)) }

  it('outlines the key and reports how many places show it', () => {
    expect(
      answerTranslationFocus(
        { key: 'emails.when_label', type: TRANSLATION_FOCUS_MESSAGE },
        highlighter,
      ),
    ).toEqual({ count: 2, key: 'emails.when_label', type: TRANSLATION_FOCUS_RESULT_MESSAGE })
  })

  it('clears the outlines for a key that is not a string', () => {
    expect(
      answerTranslationFocus({ key: 7, type: TRANSLATION_FOCUS_MESSAGE }, highlighter),
    ).toEqual({
      count: 0,
      key: null,
      type: TRANSLATION_FOCUS_RESULT_MESSAGE,
    })
  })

  it('is nothing for any other message, which the caller handles itself', () => {
    highlighter.focus.mockClear()

    expect(answerTranslationFocus({ type: 'payload-live-preview' }, highlighter)).toBeNull()
    expect(answerTranslationFocus(null, highlighter)).toBeNull()
    expect(highlighter.focus).not.toHaveBeenCalled()
  })
})

describe('the translation outline overlay', () => {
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
