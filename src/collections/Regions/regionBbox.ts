import type { RegionBbox } from '@/payload-types'

const METRES_PER_DEGREE = 111_320

/**
 * The box round a manual region's circle, rounded to about 0.1 m. Null until the point and
 * radius are all set. Hand-rolled: four lines of arithmetic want no geodesy dependency.
 */
export function circleBbox(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
  radius: number | null | undefined,
): RegionBbox {
  if (latitude == null || longitude == null || radius == null || radius < 0) return null
  const dLat = radius / METRES_PER_DEGREE
  const dLng = radius / (METRES_PER_DEGREE * Math.cos((latitude * Math.PI) / 180))
  // Every longitude. The clamps alone answer a narrow box away from the prime
  // meridian: longitude 179.99 with dLng 180 gives west -0.01, not -180.
  const whole = dLng >= 180
  const round = (n: number) => Math.round(n * 1e6) / 1e6
  // shortcut: a circle over the antimeridian is cut at it, until a manual region sits there.
  return [
    round(whole ? -180 : Math.max(-180, longitude - dLng)),
    round(Math.max(-90, latitude - dLat)),
    round(whole ? 180 : Math.min(180, longitude + dLng)),
    round(Math.min(90, latitude + dLat)),
  ]
}
