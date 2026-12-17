'use client'

import { useEffect, useState } from 'react'

import {
  retranscribeWaitMs,
  TRANSCRIPTION_STALL_MS,
  type TranscriptPhase,
  transcriptPhase,
} from '@/lib/transcripts/bounds'
import type { Transcript } from '@/payload-types'

/**
 * Which notice the tab shows, and the one re-render that lets `stalled` reach the screen.
 *
 * ⚠ **A poll is not a render.** SWR renders nothing when a fetch matches what it
 * holds, and a run nothing will finish answers the same row every time — the one
 * case the stall notice exists for. The playhead cannot stand in: nothing plays
 * while a transcription is in flight. So without this timer the bound passes
 * unobserved, and the in-progress notice and its poll both stay up for good.
 *
 * They are one hook: a caller holding the phase without the timer is that defect.
 *
 * Only a wait has a bound ahead of it; every other phase is final until the row changes.
 */
export function useTranscriptPhase(row: Transcript | undefined): TranscriptPhase {
  const [, recheck] = useState(0)
  const phase = transcriptPhase(row)
  const waitingSince = phase === 'pending' ? row?.updatedAt : undefined

  useEffect(() => {
    if (!waitingSince) return
    const remaining = Date.parse(waitingSince) + TRANSCRIPTION_STALL_MS - Date.now()
    if (!(remaining > 0)) return
    const timer = setTimeout(() => recheck((count) => count + 1), remaining)
    return () => clearTimeout(timer)
  }, [waitingSince])

  return phase
}

/**
 * Milliseconds left before a transcript asked for at `requestedAt` may be asked
 * for again, `0` once the cooldown has passed — and the render that lets that
 * moment reach the screen.
 *
 * ⚠ **Its own timer, for the reason above.** A `failed` row never changes, so
 * every poll answers the row SWR already has and nothing renders: the instant
 * the cooldown passes is invisible without this. Beside `useTranscriptPhase`
 * because it is the same defect one bound apart, and a caller holding the
 * remaining wait without the timer is that defect.
 */
export function useRetryCooldown(requestedAt: string | undefined): number {
  const [, recheck] = useState(0)

  useEffect(() => {
    const remaining = retranscribeWaitMs(requestedAt)
    if (!(remaining > 0)) return
    const timer = setTimeout(() => recheck((count) => count + 1), remaining)
    return () => clearTimeout(timer)
  }, [requestedAt])

  return retranscribeWaitMs(requestedAt)
}
