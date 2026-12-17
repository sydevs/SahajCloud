import type { Endpoint } from 'payload'

import { requireManagerPermission } from '@/lib/endpoints'
import { requestTranscript, transcriptRefusal as refusal } from '@/lib/transcripts/request'
import { isOutsideWritableLocale } from '@/plugins/access/localeScopedWrites'

/**
 * POST /api/meditations/:id/transcribe — transcribe this recording again.
 *
 * The Transcript tab's Transcribe-again button is the only caller, so it is
 * manager-only and deliberately unpublished in the OpenAPI spec
 * (`tests/unit/openapi-custom-endpoints.spec.ts` holds that). Only one write
 * comes back from sydevs/SahajCloud#968: the read is still the
 * `meditations.transcript` join plus the collection the tab queries.
 *
 * Past the gate, the retry and its bounds are `requestTranscript`'s, shared
 * with `POST /api/files/:id/transcribe`.
 */
export const meditationTranscribe: Endpoint = {
  path: '/:id/transcribe',
  method: 'post',
  handler: async (req) => {
    const denied = requireManagerPermission({
      req,
      collection: 'meditations',
      operation: 'update',
      forbidden: 'You do not have permission to transcribe this meditation.',
    })
    if (denied) return denied

    const id = Number(req.routeParams?.id)
    if (!Number.isInteger(id) || id <= 0) {
      return refusal('Invalid meditation id.', 400)
    }

    // The **draft's** recording: the one the editor hears and the one
    // `TranscribeRecording` checks its run against — the published filename would
    // throw "the recording was replaced". The gate above is this read's authority,
    // carrying implicit project read; no `trash`, so a trashed row reads absent.
    const meditation = await req.payload.findByID({
      collection: 'meditations',
      id,
      depth: 0,
      draft: true,
      disableErrors: true,
      overrideAccess: true,
      select: { filename: true, locale: true },
      req,
    })
    if (!meditation) return refusal('Meditation not found.', 404)
    // ⚠ **The gate above proves a grant, never a language.** A meditation IS one
    // language, and the per-locale narrowing travels as a `Where`, so it reaches
    // none of the reads here (`src/plugins/access/localeScopedWrites.ts`, #980).
    // Without this, a `fr`-only editor deletes an `en` transcript and buys a run.
    if (isOutsideWritableLocale(req, meditation.locale)) {
      return refusal('You can only transcribe meditations in the language you are editing in.', 403)
    }
    if (!meditation.filename) {
      return refusal('This meditation has no recording to transcribe.', 409)
    }

    return requestTranscript(req, {
      source: { relationTo: 'meditations', value: id },
      audioFilename: meditation.filename,
      noun: 'meditation',
    })
  },
}
