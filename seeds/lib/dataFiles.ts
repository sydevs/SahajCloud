/**
 * The seed data files the CLI uploads in its POST body.
 *
 * ⚠ **A deployed route cannot read one off disk.** `next.config.ts` drops
 * `seeds/**` from the production build trace (#471), so the CLI reads each
 * registered file locally and sends it as `inlineData`, keyed by the path
 * below. Keyed differently on the two sides, or left out of the registry, a
 * script works locally and fails against every deployed target.
 *
 * Pure data with no runtime import, so the CLI can read it without loading
 * `BaseImporter` and, through it, the whole Payload config.
 */
import type { ScriptName } from './expectedCounts'

export const SCRIPT_DATA_FILES: Partial<Record<ScriptName, string[]>> = {}
