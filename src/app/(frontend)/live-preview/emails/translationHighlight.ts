import { encodeKey } from '@/lib/livePreview/translationMarks'

/**
 * Outlines every place one marked translation key is on screen (`@/lib/livePreview/translationMarks`).
 *
 * Framework-free, and it reads only the DOM, so it is the same file in each consumer of the
 * protocol: copy it beside that consumer, as the marks module's header says.
 *
 * The outlines sit in a fixed overlay of their own, never on the marked elements, so the page's
 * layout, its focus order and its own `outline`s are left exactly as they were.
 *
 * Three things move them — a mutation, a scroll, a resize — and each is an event. What an event
 * cannot give is the frames **after** it: a drawer slides, a list scrolls smoothly, a live edit
 * rewraps over several frames, and none of those emits a second event. So each one redraws and
 * then follows the page for {@link FOLLOW_FRAMES}, rather than a loop that never stops while a
 * key is focused.
 */

/** The attributes a translated string can also sit in. */
const ATTRIBUTES = ['placeholder', 'aria-label', 'title', 'alt'] as const

/** Anything smaller is a screen-reader-only copy, which an outline cannot point at. */
const MIN_SIZE = 2

const OUTLINE = '#e5484d'

/**
 * Frames a redraw keeps following the page after a change — long enough for a drawer or a smooth
 * scroll to land. A continuous scroll restarts it on every event, so it is a tail, not a budget.
 */
const FOLLOW_FRAMES = 30

type Target = Element | Range

export type TranslationHighlighter = {
  /** Outline `key` wherever it is shown, or clear the outlines for `null`. Returns the count. */
  focus: (key: string | null) => number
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

export function createTranslationHighlighter(doc: Document = document): TranslationHighlighter {
  const win = doc.defaultView ?? window
  const layer = doc.createElement('div')

  layer.setAttribute('aria-hidden', 'true')
  layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647'

  let mark: string | null = null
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

  /** Redraw now, then follow the page while whatever moved it settles. */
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
