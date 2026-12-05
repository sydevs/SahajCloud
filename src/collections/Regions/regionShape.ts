import { z } from 'zod'

/**
 * A region's outline: a bare GeoJSON Polygon or MultiPolygon, WGS84 `[lon, lat]`.
 *
 * At module level rather than beside the field because the validator below reads the same
 * geometry, and splitting the two would let the column's shape drift from what that validator
 * assumes about it. Closed at both levels: the column is new, so no stored row can hold an
 * earlier shape, and both writers — the editor and `scripts/import-region-shapes.ts` — produce
 * a bare geometry.
 */
const position = z
  .array(z.number())
  .describe('`[longitude, latitude]`, with an optional third altitude value.')

const polygon = z
  .array(z.array(position))
  .describe('An outer ring, then any holes. Each ring repeats its first position as its last.')

/**
 * ⚠ No `minItems` anywhere: json-schema-to-typescript turns one into a tuple type, so a ring
 * of four would generate a four-position tuple that no built geometry can be assigned to. The
 * counts live in {@link regionShapeProblem} instead.
 */
export const regionShapeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('Polygon'), coordinates: polygon }),
  z.object({ type: z.literal('MultiPolygon'), coordinates: z.array(polygon) }),
])

const inRange = (position: unknown): boolean =>
  Array.isArray(position) &&
  position.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
  Math.abs(position[0] as number) <= 180 &&
  Math.abs(position[1] as number) <= 90

function ringProblem(ring: unknown[], at: string): string | null {
  if (ring.length < 4) return `${at} needs at least four positions.`
  if (ring.some((position) => !inRange(position))) {
    return `${at} has a position that is not [longitude, latitude] within ±180 / ±90.`
  }
  const first = ring[0] as number[]
  const last = ring[ring.length - 1] as number[]
  if (first[0] !== last[0] || first[1] !== last[1]) {
    return `${at} is not closed: its last position must repeat its first.`
  }
  return null
}

/**
 * What is wrong with a stored shape beyond its JSON Schema, as a message for the editor, or
 * null. Four rules the schema cannot usefully carry: a ring closes, a position sits within
 * ±180 / ±90 (a per-index bound needs tuple `items`, which Ajv 8 refuses here), and the two
 * counts above. The schema owns the rest, so this skips anything it has already refused.
 */
export function regionShapeProblem(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null
  const { type, coordinates } = value as { type?: unknown; coordinates?: unknown }
  if (type !== 'Polygon' && type !== 'MultiPolygon') return null
  const polygons =
    type === 'Polygon' ? [coordinates] : Array.isArray(coordinates) ? coordinates : []
  if (polygons.length === 0) return 'The geometry needs at least one polygon.'
  for (const [index, rings] of polygons.entries()) {
    if (!Array.isArray(rings)) continue
    const where = type === 'Polygon' ? 'The polygon' : `Polygon ${index + 1}`
    if (rings.length === 0) return `${where} needs at least one ring.`
    for (const [ringIndex, ring] of rings.entries()) {
      if (!Array.isArray(ring)) continue
      const problem = ringProblem(ring, `${where}, ring ${ringIndex + 1}`)
      if (problem) return problem
    }
  }
  return null
}
