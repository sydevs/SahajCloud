/**
 * The receiving half of a translations live preview: what a preview page needs so a translator can
 * see where the string they are editing is on screen.
 *
 * - **Key marks.** A string carries the key it was translated from, in characters a browser never
 *   draws.
 * - **The highlighter.** It outlines every place one marked key is on screen.
 * - **The focus answer.** The admin's translation row posts `{ type: TRANSLATION_FOCUS_MESSAGE, key }`
 *   to the preview frame. The preview outlines the key and answers with how many places show it.
 * - **The unsaved strings.** Payload posts the whole form, and a preview keeps only the strings it
 *   reads.
 *
 * ⚠ **One file in three repos, and SahajCloud's `src/lib/livePreview/translationPreview.ts` is the
 * source.** `contractSync` in claude-workflow's `loop-config.json` copies it byte for byte into
 * SahajAtlasWeb and WeMeditateWeb, and names each copy's path. Edit it only in SahajCloud. That is
 * why it imports nothing: an import would have to resolve the same way in all three repos. Each
 * consumer keeps its own glue, such as the i18next post-processor and Payload's handshake.
 * Whether this becomes a package is sydevs/SahajCloud#1364.
 *
 * ⚠ **Marked copy is only for a preview.** A mark makes an empty string non-empty, and adds
 * characters that a `.length`, a comparison or a `split` will see. Nothing outside a preview session
 * may ever mark.
 *
 * ⚠ **Nothing here touches the DOM at import time.** A server render imports it too.
 */

// --- The messages ---

/** The admin → preview message: highlight this key, or nothing for `null`. */
export const TRANSLATION_FOCUS_MESSAGE = 'translation-focus'

/** The preview → admin answer: how many visible places show the key. */
export const TRANSLATION_FOCUS_RESULT_MESSAGE = 'translation-focus-result'

export type TranslationFocusResult = {
  count: number
  key: null | string
  type: typeof TRANSLATION_FOCUS_RESULT_MESSAGE
}

// --- Key marks ---

// The zero-width digits `@vercel/stega` also encodes in, between default-ignorable delimiters, so
// no font draws any of them. Hand-rolled because the key alphabet is ASCII, and a codec this size
// needs no dependency.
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

/** Text with its key appended. A blank string stays as it is, so it still reads as blank. */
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
  return [...text.matchAll(MARK)].map((match) => decodeDigits(match[1]!))
}

/** The text with every mark taken out. */
export function stripMarks(text: string): string {
  return text.replace(MARK, '')
}

// --- The unsaved strings ---

/**
 * The strings in Payload's posted form that `select` names. A blank one is dropped, so the
 * fallback the fetched bundle already holds shows through.
 */
export function liveStrings(data: unknown, select: object): Record<string, unknown> {
  const out: Record<string, unknown> = {}

  if (!data || typeof data !== 'object') return out

  for (const [name, value] of Object.entries(data)) {
    const wanted = (select as Record<string, unknown>)[name]

    if (!wanted) continue
    if (typeof value === 'string') {
      if (value.trim()) out[name] = value
    } else if (value && typeof value === 'object') {
      out[name] = liveStrings(value, wanted === true ? allOf(value) : (wanted as object))
    }
  }

  return out
}

const allOf = (value: object) => Object.fromEntries(Object.keys(value).map((key) => [key, true]))

// --- The highlighter ---

/** The attributes a translated string can also sit in. */
const ATTRIBUTES = ['placeholder', 'aria-label', 'title', 'alt'] as const

/** Anything smaller is a screen-reader-only copy, which an outline cannot point at. */
const MIN_SIZE = 2

const OUTLINE = '#e5484d'

/**
 * How many frames a redraw keeps following the page after a change: long enough for a drawer or a
 * smooth scroll to land. A continuous scroll restarts it on every event, so it is a tail, not a
 * budget.
 */
const FOLLOW_FRAMES = 30

type Target = Element | Range

export type TranslationHighlighter = {
  /** Outline `key` wherever it is shown, or clear the outlines for `null`. Returns the count. */
  focus: (key: null | string) => number
}

const sized = (rect: DOMRect) => rect.width >= MIN_SIZE && rect.height >= MIN_SIZE

// Text keeps full-size rects inside a clipped 1px box, so a text target is judged by its element.
const rectsOf = (target: Target): DOMRect[] => {
  const box = target instanceof Range ? target.startContainer.parentElement : null

  if (box && !sized(box.getBoundingClientRect())) return []

  return [...target.getClientRects()].filter(sized)
}

const elementOf = (target: Target): Element | null =>
  target instanceof Range ? target.startContainer.parentElement : target

function findTargets(root: Document | ShadowRoot, mark: string, into: Target[]) {
  const doc = root instanceof Document ? root : root.ownerDocument
  const start = root instanceof Document ? root.body : root

  if (!start) return

  const walker = doc.createTreeWalker(start, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (!(node as Text).data.includes(mark)) continue

      const range = doc.createRange()

      range.selectNodeContents(node)
      into.push(range)
      continue
    }

    const element = node as Element

    if (ATTRIBUTES.some((name) => element.getAttribute(name)?.includes(mark))) into.push(element)
    if (element.shadowRoot) findTargets(element.shadowRoot, mark, into)
  }
}

const onScreen = (rect: DOMRect, win: Window) =>
  rect.bottom > 0 && rect.right > 0 && rect.top < win.innerHeight && rect.left < win.innerWidth

/**
 * The outlines sit in a fixed overlay of their own, never on the marked elements, so the page's
 * layout, its focus order and its own `outline`s are left exactly as they were.
 *
 * A mutation, a scroll and a resize each move them, and each is an event. An event cannot give the
 * frames **after** it: a drawer slides, a list scrolls smoothly, a live edit rewraps over several
 * frames, and none of those emits a second event. So each event redraws and then follows the page
 * for {@link FOLLOW_FRAMES}. A loop that never stopped would animate at 60 fps for as long as a row
 * stayed focused.
 *
 * ⚠ A shadow root is walked for marks but not watched for mutations. A consumer that re-renders
 * one calls `focus` again with the same key.
 */
export function createTranslationHighlighter(doc: Document = document): TranslationHighlighter {
  const win = doc.defaultView ?? window
  const layer = doc.createElement('div')

  layer.setAttribute('aria-hidden', 'true')
  layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647'

  let mark: null | string = null
  let targets: Target[] = []
  let stale = true
  let frame = 0
  let remaining = 0

  const scan = () => {
    targets = []
    if (mark) findTargets(doc, mark, targets)
    stale = false
  }

  const paint = () => {
    if (stale) scan()

    const rects = targets.flatMap(rectsOf)

    while (layer.childElementCount > rects.length) layer.lastElementChild!.remove()
    while (layer.childElementCount < rects.length) layer.append(doc.createElement('div'))

    rects.forEach((rect, i) => {
      const box = layer.children[i] as HTMLElement

      box.style.cssText =
        `position:absolute;left:${rect.left - 3}px;top:${rect.top - 3}px;` +
        `width:${rect.width + 6}px;height:${rect.height + 6}px;` +
        `outline:2px solid ${OUTLINE};border-radius:4px;background:${OUTLINE}1a`
    })
  }

  const draw = () => {
    paint()
    frame = mark && remaining-- > 0 ? win.requestAnimationFrame(draw) : 0
  }

  const follow = () => {
    if (!mark) return

    remaining = FOLLOW_FRAMES
    win.cancelAnimationFrame(frame)
    frame = win.requestAnimationFrame(draw)
  }

  const onMove = () => follow()

  // The overlay's own redraws are mutations too, so they are ignored rather than rescanning the
  // page for every frame they paint.
  const observer = new MutationObserver((records) => {
    if (!records.some((record) => !layer.contains(record.target))) return

    stale = true
    follow()
  })

  // Capture, because the scroller that moves a target is often not the document.
  const listen = (add: boolean) => {
    const method = add ? 'addEventListener' : 'removeEventListener'

    doc[method]('scroll', onMove, { capture: true })
    win[method]('resize', onMove)
  }

  return {
    focus(key) {
      win.cancelAnimationFrame(frame)
      frame = 0
      mark = key ? encodeKey(key) : null
      stale = true

      if (!mark) {
        observer.disconnect()
        listen(false)
        layer.replaceChildren()
        layer.remove()

        return 0
      }

      if (!layer.isConnected) doc.body.append(layer)
      observer.observe(doc.documentElement, {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true,
      })
      listen(true)
      scan()

      const visible = targets.filter((target) => rectsOf(target).length > 0)
      const first = visible[0]

      if (first && !rectsOf(first).some((rect) => onScreen(rect, win)))
        elementOf(first)?.scrollIntoView({ block: 'center', inline: 'nearest' })

      follow()

      return visible.length
    },
  }
}

// --- The focus answer ---

/**
 * Outlines the key a focus message names, and returns the answer to post back. Returns `null` for
 * any other message. The caller checks the sender's origin first, and posts the answer only to it.
 */
export function answerTranslationFocus(
  message: unknown,
  highlighter: TranslationHighlighter,
): null | TranslationFocusResult {
  const { key, type } = (message ?? {}) as { key?: unknown; type?: unknown }

  if (type !== TRANSLATION_FOCUS_MESSAGE) return null

  const focused = typeof key === 'string' ? key : null

  return {
    count: highlighter.focus(focused),
    key: focused,
    type: TRANSLATION_FOCUS_RESULT_MESSAGE,
  }
}
