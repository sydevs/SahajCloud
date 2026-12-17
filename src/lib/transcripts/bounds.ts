import type { Transcript } from '@/payload-types'

/**
 * The transcript's two time bounds, and the phase they decide.
 *
 * Apart from `./schema`, which builds zod at module scope: the Transcript tab is `'use client'`
 * and reads all of this, so that module would ship zod to the browser for a server-only shape.
 * `lib/meditations/framesBeyondDuration.ts` and `lib/env/logLevels.ts` sit apart for the same reason.
 */

/**
 * How long a processing transcript may stand before it counts as stalled.
 *
 * Far past any healthy run — it exists for a run lost to a restart, which leaves the row
 * `processing` with nothing to finish it. The collection passes it to `jobStage.staleAfterMs`
 * and the Transcript tab measures `updatedAt` against it, so both go stale together.
 *
 * ⚠ **It is measured from the request, not from the pick-up.** `updatedAt` is stamped when a
 * recording is asked for; the `transcription` cron that catches a lost kick can pick it up a tick
 * later, and the run then spends Lemonfox's 5-minute timeout. Below that sum a working run reads
 * `stalled` and the tab's retry deletes the row under it — `job-schedules.spec.ts` derives it.
 */
export const TRANSCRIPTION_STALL_MS = 30 * 60 * 1000

/**
 * How long after a transcript was asked for another request for the same meditation is refused.
 *
 * Eligibility bounds nothing on its own: a vendor error that returns in two seconds leaves the
 * row `failed` and the control live again, so one meditation could pay for a run as fast as an
 * editor can click (#984). `createdAt` already holds the last request, so this needs no column.
 *
 * ⚠ **It must stay at or under `TRANSCRIPTION_STALL_MS`.** A `stalled` row is by definition that
 * old, so a longer cooldown would leave the one phase nothing else can clear permanently
 * unretryable, behind a control that always refuses — `tests/unit/transcript-throttle.spec.ts`
 * holds that bound.
 */
export const RETRANSCRIBE_COOLDOWN_MS = 10 * 60 * 1000

/**
 * The row's own `status` widened by the two cases no status column holds: no
 * row at all, and a `processing` row past the stall bound. `payload-jobs`
 * carries none to borrow either — it spells a run's lifecycle as `processing`,
 * `completedAt` and `hasError`.
 */
export type TranscriptPhase = 'none' | 'pending' | 'stalled' | 'failed' | 'completed'

/**
 * How far a meditation's transcript has got: which notice the Transcript tab shows, and which
 * answer `POST /api/meditations/:id/transcribe` gives. No row means never transcribed — a
 * replaced recording takes its row with it and a fresh one is queued at once, so no out-of-date
 * transcript stays on screen.
 *
 * An unparseable `updatedAt` keeps the wait, as it does in `jobStage`.
 *
 * ⚠ **One definition for the control and the refusal** (#984). The endpoint
 * decides eligibility from this function and the tab offers the button from it,
 * so a button cannot promise a retry the server refuses.
 */
export function transcriptPhase(
  row: Pick<Transcript, 'status' | 'updatedAt'> | undefined,
  now: number = Date.now(),
): TranscriptPhase {
  if (!row) return 'none'
  if (row.status === 'failed') return 'failed'
  if (row.status === 'processing') {
    return now - Date.parse(row.updatedAt) > TRANSCRIPTION_STALL_MS ? 'stalled' : 'pending'
  }
  return 'completed'
}

/**
 * Whether a transcript in this phase may be asked for again.
 *
 * `completed` has a transcript to read, and replacing the recording is how that
 * one is redone; `pending` has a run in flight. Everything else is a failure, a
 * run nothing will finish, or a request that never landed.
 */
export const transcriptPhaseIsRetryable = (phase: TranscriptPhase): boolean =>
  phase === 'failed' || phase === 'stalled' || phase === 'none'

/**
 * Milliseconds left on the cooldown for a transcript asked for at
 * `requestedAt`, or `0` once it has passed.
 *
 * An unparseable or absent timestamp answers `0`. Refusing is the direction
 * nothing recovers from — the row would sit behind a control that never opens —
 * and the phase check still bounds what a request can cost.
 */
export function retranscribeWaitMs(
  requestedAt: string | null | undefined,
  now: number = Date.now(),
): number {
  if (!requestedAt) return 0
  const elapsed = now - Date.parse(requestedAt)
  if (!Number.isFinite(elapsed)) return 0
  return Math.max(0, RETRANSCRIBE_COOLDOWN_MS - elapsed)
}

/**
 * The remaining wait, worded for a person.
 *
 * One spelling for the refusal and the line beside the button, so the two
 * cannot name different waits for the same instant.
 */
export function retranscribeWaitLabel(waitMs: number): string {
  const seconds = Math.ceil(waitMs / 1000)
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`
  const minutes = Math.ceil(seconds / 60)
  return `${minutes} minute${minutes === 1 ? '' : 's'}`
}
