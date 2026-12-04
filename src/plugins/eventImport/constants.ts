/** Thresholds the bulk class import turns on, and the slug of the job behind it. */

/**
 * The import job's slug. Here rather than beside the task, so a module naming
 * the slug alone — `finish.ts`, reading it off a cancelled job row — does not
 * import the task that imports it back.
 */
export const IMPORT_TASK = 'importEvents'

/**
 * Hard cap on CSV data rows per import, which bounds the geocoder spend. A
 * region with more classes than this uploads twice.
 */
export const MAX_IMPORT_ROWS = 500

/** Rows the plugin hands our hooks at a time. */
export const IMPORT_BATCH_SIZE = 50

/**
 * Rows geocoded at once, not requests: a row whose address cannot vouch for
 * itself spends two more lookups together, so up to 8 are in flight. What
 * keeps a run inside Mapbox's 600 a minute is the per-run memo (`locate.ts`),
 * which collapses those two across every row of a town — 61 rows of one
 * Karnataka file cost 120 requests.
 */
export const GEOCODE_CONCURRENCY = 4

/**
 * How long an import is kept after its last change, whatever its status. The
 * CSV holds the contact names, addresses and phone numbers a volunteer
 * collected, and a finished import keeps them no more legitimately than a
 * failed one.
 */
export const IMPORT_RETENTION_DAYS = 30

/**
 * How long an import may sit in `pending` before its page opens again. The
 * `default` queue sweeps every five minutes and a 500-row import holds a worker
 * for a few more, so a shorter window would open the page under a healthy run.
 */
export const IMPORT_STALL_MS = 15 * 60 * 1000

/**
 * How far a trusted file point may lie from its row's town centre before the
 * row is skipped. Here rather than beside the check, because the checkbox's own
 * description names the limit it turns on (`importCollection.ts`).
 */
export const MAX_FILE_POINT_KM = 100
