import type { Bbox } from './feature'

/**
 * Hand-entered locations store a sentinel in `mapboxId` instead of a real Mapbox
 * feature id. Historically that was the bare string `'manual'`, shared by every
 * manual node — which can't coexist with a `unique` constraint. So every manual
 * node now gets a *unique* `manual-<suffix>` value: a random uuid in the admin
 * (`makeManualMapboxId()`), or a stable per-node key in the importer
 * (`makeManualMapboxId(seed)`). The bare legacy `'manual'` is still recognised.
 * Detection is therefore prefix-based.
 */

export const MANUAL_PREFIX = 'manual'

/** True for any hand-entered location id — the bare `'manual'` or a `manual-<suffix>`. */
export const isManualMapboxId = (value: unknown): boolean =>
  typeof value === 'string' && (value === MANUAL_PREFIX || value.startsWith(`${MANUAL_PREFIX}-`))

/**
 * A unique hand-entered location id. Pass a stable `seed` (e.g. a natural key)
 * for a deterministic, idempotent value; omit it for a random uuid.
 */
export const makeManualMapboxId = (seed?: string): string =>
  `${MANUAL_PREFIX}-${seed ?? crypto.randomUUID()}`

const METRES_PER_DEGREE = 111_320

/**
 * The box round a hand-entered location's circle — the extent a manual region has, where a
 * Mapbox-identified one takes Mapbox's own. Null until the point and radius are all set.
 */
export function circleBbox(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
  radius: number | null | undefined,
): Bbox | null {
  if (latitude == null || longitude == null || radius == null || radius < 0) return null
  const dLat = radius / METRES_PER_DEGREE
  // At a pole every longitude is inside the circle, and the cosine below reaches zero.
  const dLng = radius / (METRES_PER_DEGREE * Math.cos((latitude * Math.PI) / 180))
  const whole = !Number.isFinite(dLng) || dLng >= 180
  // shortcut: a circle over the antimeridian is cut at it, until a manual region sits there.
  return [
    whole ? -180 : Math.max(-180, longitude - dLng),
    Math.max(-90, latitude - dLat),
    whole ? 180 : Math.min(180, longitude + dLng),
    Math.min(90, latitude + dLat),
  ]
}
