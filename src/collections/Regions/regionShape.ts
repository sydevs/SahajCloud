import { z } from 'zod'

/**
 * A region's outline: a bare GeoJSON Polygon or MultiPolygon, WGS84 `[lon, lat]`. The virtual
 * `shape` field reads it from the files `scripts/build-region-shapes.ts` writes, so the schema
 * types the field rather than vouching for anyone's input.
 */
const position = z
  .array(z.number())
  .describe('`[longitude, latitude]`, with an optional third altitude value.')

const polygon = z
  .array(z.array(position))
  .describe('An outer ring, then any holes. Each ring repeats its first position as its last.')

/**
 * ⚠ No `minItems` anywhere: json-schema-to-typescript turns one into a tuple type, so a ring
 * of four would generate a four-position tuple that no built geometry can be assigned to.
 */
export const regionShapeSchema = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('Polygon'), coordinates: polygon }),
    z.object({ type: z.literal('MultiPolygon'), coordinates: z.array(polygon) }),
  ])
