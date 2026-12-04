import { encodeKey } from '@/lib/livePreview/translationMarks'

/**
 * Outlines every place one marked translation key is on screen (`@/lib/livePreview/translationMarks`).
 *
 * Framework-free, and it reads only the DOM, so it is the same file in each consumer of the
 * protocol: copy it beside that consumer, as the marks module's header says.
 *
 * The outlines sit in a fixed overlay of their own, never on the marked elements, so the page's
 * layout, its focus order and its own `outline`s are left exactly as they were. They follow the
 * page each frame while a key is focused, since a drawer can open, a list can scroll or a live
 * edit can rewrap the text under them.
 */

/** The attributes a translated string can also sit in. */
const ATTRIBUTES = ['placeholder', 'aria-label', 'title', 'alt'] as const

/** Anything smaller is a screen-reader-only copy, which an outline cannot point at. */
const MIN_SIZE = 2

const OUTLINE = '#e5484d'

type Target = Element | Range

export type TranslationHighlighter = {
  /** Outline `key` wherever it is shown, or clear the outlines for `null`. Returns the count. */
  focus: (key: string | null) => number
  destroy: () => void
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

  const scan = () => {
    targets = []
    if (mark) findTargets(doc, mark, targets)
    stale = false
  }

  const draw = () => {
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

    if (mark) frame = win.requestAnimationFrame(draw)
  }

  // The overlay's own redraws are mutations too, so they are ignored rather than rescanning the
  // page for every frame they paint.
  const observer = new MutationObserver((records) => {
    if (records.some((record) => !layer.contains(record.target))) stale = true
  })

  return {
    focus(key) {
      win.cancelAnimationFrame(frame)
      mark = key ? encodeKey(key) : null
      stale = true

      if (!mark) {
        observer.disconnect()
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
      scan()

      const visible = targets.filter((target) => rectsOf(target).length > 0)
      const first = visible[0]

      if (first && !rectsOf(first).some((rect) => onScreen(rect, win)))
        elementOf(first)?.scrollIntoView({ block: 'center', inline: 'nearest' })

      draw()

      return visible.length
    },
    destroy() {
      this.focus(null)
    },
  }
}
