/**
 * Module-level store for the live-preview playback time.
 *
 * The admin renders the FrameEditor's "Frames" and "Add New" tabs as siblings in a
 * tabs field and unmounts the inactive subtree, so React state local to a tab
 * resets to 0 on every switch: a frame inserted while audio was paused would land
 * at 0:00 instead of at the playhead. The latest `PLAYBACK_TIME_UPDATE` is cached
 * here instead and fanned out to every subscriber.
 */

type Subscriber = (time: number) => void

interface Subscription {
  cb: Subscriber
  /** The live-preview iframe's origin, as of this subscription. */
  origin: string
}

let cachedPlaybackTime = 0
const subscriptions = new Set<Subscription>()
let listenerAttached = false

// ⚠ **A subscriber hears from the origin it named, and from no other.** This
// playhead is the timestamp a newly inserted frame is written at, so accepting a
// message from any origin lets any page able to reach this window decide where a
// frame lands. The permission is a mounted component's, not a flag nobody clears.
const handleMessage = (event: MessageEvent): void => {
  if (event.data?.type !== 'PLAYBACK_TIME_UPDATE') return
  const next = event.data.currentTime
  if (typeof next !== 'number' || !Number.isFinite(next)) return

  const listening = [...subscriptions].filter((entry) => entry.origin === event.origin)
  if (listening.length === 0) return

  cachedPlaybackTime = next
  listening.forEach((entry) => entry.cb(next))
}

// Attached on first subscribe and then left for the document's lifetime — a UI
// singleton, not a leak.
const ensureListener = (): void => {
  if (listenerAttached) return
  if (typeof window === 'undefined') return
  listenerAttached = true
  window.addEventListener('message', handleMessage)
}

export const getCachedPlaybackTime = (): number => cachedPlaybackTime

/**
 * Listen for the playhead, from `origin` alone. Pass the live-preview
 * iframe's origin — `originOf(iframe.src)`. Re-subscribe when it changes.
 */
export const subscribePlaybackTime = (cb: Subscriber, origin: string): (() => void) => {
  ensureListener()
  const entry: Subscription = { cb, origin }
  subscriptions.add(entry)
  return () => {
    subscriptions.delete(entry)
  }
}

/**
 * Test-only reset hook. Not exported from any barrel — accessed by
 * tests via the direct module path.
 */
export const __resetPlaybackTimeStoreForTests = (): void => {
  cachedPlaybackTime = 0
  subscriptions.clear()
  if (listenerAttached && typeof window !== 'undefined') {
    window.removeEventListener('message', handleMessage)
  }
  listenerAttached = false
}
