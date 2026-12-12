/**
 * The seed data files the CLI uploads in its POST body.
 *
 * ⚠ **A deployed route cannot read one off disk.** `next.config.ts` drops
 * `seeds/**` from the production build trace (#471), so the CLI reads each
 * registered file locally and sends it as `inlineData`, keyed by the path
 * below; the importer consumes its own entry through
 * `loadJsonData({ localPath, inlineContent })`. Keyed differently on the two
 * sides — or left out of the registry altogether — a script works locally and
 * fails against every deployed target. So this module spells every such path,
 * and each importer takes its own from here.
 *
 * Pure data with no runtime import, so the CLI can read it without loading
 * `BaseImporter` and, through it, the whole Payload config.
 */
import type { ScriptName } from './expectedCounts'

export const SCRIPT_DATA_FILES: Partial<Record<ScriptName, string[]>> = {}
