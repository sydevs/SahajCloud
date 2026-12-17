'use client'

import { useDocumentInfo, useLocale } from '@payloadcms/ui'
import { useEffect, useRef } from 'react'
import useSWR from 'swr'

import { type PayloadList, payloadFetcher } from '@/components/admin/helpers/payloadApi'
import { transcriptPhase, type TranscriptPhase } from '@/lib/transcripts/bounds'
import type { RecordingCollection } from '@/lib/transcripts/media'
import type { Transcript } from '@/payload-types'

import { transcribeUrl, transcriptUrl } from './transcriptModel'
import { useTranscriptPhase } from './useTranscriptPhase'

const POLL_INTERVAL_MS = 3000

type TranscriptList = PayloadList<Transcript>

const rowOf = (list: TranscriptList | undefined): Transcript | undefined => list?.docs?.[0]

/**
 * Poll while a transcription is pending; `useTranscriptPhase`'s timer is what ends a stalled one.
 *
 * ⚠ **Declared once, at module scope.** SWR lists `refreshInterval` among its
 * polling effect's dependencies, and the playhead re-renders several times a second, so
 * an inline arrow would re-arm the timer from zero on every one of those renders.
 */
const pollInterval = (latest?: TranscriptList): number =>
  transcriptPhase(rowOf(latest)) === 'pending' ? POLL_INTERVAL_MS : 0

export type TranscriptState = {
  /** `null` without a recording id or an admin locale — `transcriptUrl` says why. */
  url: string | null
  /** False until the first read answers. */
  loaded: boolean
  error: unknown
  row: Transcript | undefined
  phase: TranscriptPhase
  /** Where a retry posts, or `null` where `url` is (`transcribeUrl`). */
  transcribeUrl: string | null
  /** Read the row again, which restarts the poll. */
  reread: () => void
}

/**
 * A recording's transcript row, read off the collection: the recording's
 * `transcript` join resolves once at page load and could never show a run finish.
 *
 * ⚠ **It polls where `JobStageView` deliberately does not.** That view serves a
 * row's own Edit page; this one sits beside a player an editor is listening to.
 *
 * ⚠ **On the recording's own page, a save re-reads the row** — `lastUpdateTime`
 * is what Payload's edit view moves on every save. A save replacing the recording
 * or its language replaces the transcript (`syncTranscriptOnSave`), and nothing
 * polls a finished one, so the panel would keep the old cues until a reload.
 */
export function useTranscript(
  relationTo: RecordingCollection,
  recordingId: number | string | undefined,
): TranscriptState {
  const { code } = useLocale()
  const url = transcriptUrl(recordingId, code, relationTo)
  const { data, error, mutate } = useSWR(url, payloadFetcher<TranscriptList>, {
    refreshInterval: pollInterval,
    revalidateOnFocus: false,
  })
  const row = rowOf(data)
  const phase = useTranscriptPhase(row)

  const document = useDocumentInfo()
  const savedAt =
    document.collectionSlug === relationTo &&
    recordingId !== undefined &&
    String(document.id) === String(recordingId)
      ? document.lastUpdateTime
      : undefined
  // The value at mount is the page load, which SWR is already reading.
  const lastSave = useRef(savedAt)
  useEffect(() => {
    if (savedAt === lastSave.current) return
    lastSave.current = savedAt
    void mutate()
  }, [mutate, savedAt])

  return {
    error,
    loaded: data !== undefined,
    phase,
    // SWR's own re-read, not `router.refresh()`: this state is SWR's, not the
    // route's. It restarts the poll (`pollInterval`).
    reread: () => void mutate(),
    row,
    transcribeUrl: transcribeUrl(recordingId, code, relationTo),
    url,
  }
}
