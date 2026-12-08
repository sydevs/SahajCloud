import type { RegionBbox } from '@/payload-types'

/** Whether a region at this level stores its own box. A venue's search takes its city's. */
export const levelHasBbox = (level: unknown): boolean => level !== 'venue'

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
  // Near a pole the circle takes in every longitude.
  const whole = dLng >= 180
  // shortcut: a circle over the antimeridian is cut at it, until a manual region sits there.
  const box = [
    whole ? -180 : Math.max(-180, longitude - dLng),
    Math.max(-90, latitude - dLat),
    whole ? 180 : Math.min(180, longitude + dLng),
    Math.min(90, latitude + dLat),
  ]
  return box.map((n) => Math.round(n * 1e6) / 1e6) as [number, number, number, number]
}
