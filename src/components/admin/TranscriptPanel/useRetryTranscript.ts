'use client'

import type { TranscriptState } from './useTranscript'

import { toast, useAuth, useLocale } from '@payloadcms/ui'
import { useState } from 'react'

import { refusalMessage, sendJson } from '@/components/admin/helpers/payloadApi'
import type { InfoBannerAction } from '@/components/admin/InfoBanner'
import { retranscribeWaitLabel, transcriptPhaseIsRetryable } from '@/lib/transcripts/bounds'

import { mayTranscribeLocale } from './transcriptModel'
import { useRetryCooldown } from './useTranscriptPhase'

const REQUEST_FAILED = 'Could not ask for a transcript.'

/**
 * The Transcribe-again action for the notice that says why a transcript needs
 * asking for, or the sentence that stands in for it.
 *
 * `transcriptPhaseIsRetryable` owns whether a phase allows a retry at all. What
 * this adds is the refusals a phase cannot state — no recording, a meditation in
 * another language (`mayTranscribeLocale`), and the cooldown, which becomes a
 * sentence naming the wait. Each is rendered rather than offered and refused: a
 * button that can only answer 403, 409 or 429 promises what the server will not keep.
 *
 * The click posts the request and re-reads the row, which restarts the poll.
 */
export function useRetryTranscript({
  transcript,
  filename,
  recordingLocale,
}: {
  transcript: TranscriptState
  /**
   * ⚠ The **stored** filename, never the staged one: `<Upload>` writes only the
   * `file` path, so neither staging nor removing a file moves this until the save
   * — the safe order, since the endpoint reads the stored document. With none, no
   * phase offers the action, as the endpoint refuses it in every phase.
   */
  filename: string | null | undefined
  /** The recording's own language: a meditation's `locale`. A file has none. */
  recordingLocale?: unknown
}): { action?: InfoBannerAction; wait?: string } {
  const { code: locale } = useLocale()
  const { user } = useAuth()
  const { phase, reread, row, transcribeUrl } = transcript
  const cooldownMs = useRetryCooldown(row?.createdAt)
  const [requesting, setRequesting] = useState(false)

  if (!transcriptPhaseIsRetryable(phase) || !filename) return {}
  if (!mayTranscribeLocale(user, locale, recordingLocale)) return {}
  if (cooldownMs > 0) return { wait: retranscribeWaitLabel(cooldownMs) }

  const request = async () => {
    // No locale, no request: one resolves the default locale server-side and
    // reproduces the #701 403 silently — see `transcriptUrl`.
    if (!transcribeUrl) {
      toast.error(REQUEST_FAILED)
      return
    }
    setRequesting(true)
    try {
      const { body, ok, status } = await sendJson(transcribeUrl)
      if (ok) {
        toast.success('Transcribing the recording again.')
      } else {
        toast.error(refusalMessage(body) ?? REQUEST_FAILED)
        // ⚠ **A refusal can mean the row moved on.** A run slower than the stall
        // bound that then finishes reads `stalled` here and `completed` on the
        // server, and nothing polls a phase that offers a retry. A 429 is the one
        // refusal that leaves the row as it is, so only it skips the re-read.
        if (status === 429) return
      }
      reread()
    } catch {
      toast.error(REQUEST_FAILED)
    } finally {
      setRequesting(false)
    }
  }

  const label = phase === 'none' ? 'Transcribe' : 'Transcribe again'
  return {
    action: {
      disabled: requesting,
      label: requesting ? 'Asking…' : label,
      onClick: () => void request(),
    },
  }
}
