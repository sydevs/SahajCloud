import type { CollectionConfig } from 'payload'

import type { JobStageConfig } from '@/components/admin/JobStageView/stages'
import type { PillCellProps } from '@/components/admin/PillCell'
import { jsonField } from '@/fields/jsonField'
import { TRANSCRIPTION_STALL_MS } from '@/lib/transcripts/bounds'
import {
  TRANSCRIPT_PROVIDERS,
  TRANSCRIPT_STATUSES,
  transcriptSegmentsSchema,
  type TranscriptStatus,
} from '@/lib/transcripts/schema'
import { virtualFieldInputs } from '@/plugins/virtualFields'

import { applyGlossaryToSegments } from './hooks/applyGlossaryToSegments'
import { queueTranscription } from './hooks/queueTranscription'
import { stampSegmentCount } from './hooks/stampSegmentCount'
import { deriveTranscriptStatus, loadTranscriptJob, transcriptJobError } from './status'

/**
 * The timestamped cues of one recording, one row per source.
 *
 * Kept off the source itself: Meditations carries drafts and keeps three versions, so a job
 * writing there would push out the versions an editor restores from. It sits in the projects
 * carrying `meditations` (`config/projects.ts`), so a recording's readers read its transcript
 * too, and holds no language column to disagree with the recording's own (#1016). It grants
 * no write — `POST /api/meditations/:id/transcribe` (#984) gates on `meditations: update`.
 *
 * `deleteChildren` on `meditations` and on `files` takes a row before its parent goes, so no
 * source-less row can exist. Trashing a parent is an `update`, so it keeps its transcript.
 */
export const Transcripts: CollectionConfig = {
  slug: 'transcripts',
  admin: {
    components: {
      views: {
        edit: { default: { Component: '@/components/admin/JobStageView/JobStageView' } },
      },
    },
    // `processing` is every wait: a row waiting on a worker and one held by it are
    // indistinguishable to a reader, so `status` spells neither separately. `staleAfterMs`
    // releases the gate on a run lost to a restart, which would otherwise hold the row behind
    // the waiting view for good — its job row stays incomplete with nothing to finish it.
    custom: {
      jobStage: {
        runningStages: ['processing'],
        staleAfterMs: TRANSCRIPTION_STALL_MS,
      } satisfies JobStageConfig,
    },
    hidden: true,
    useAsTitle: 'audioFilename',
  },
  hooks: {
    afterChange: [queueTranscription],
    beforeChange: [applyGlossaryToSegments, stampSegmentCount],
  },
  fields: [
    {
      // ⚠ **Query it as `{ source: { equals: { relationTo, value } } }`, the one spelling
      // Payload resolves.** `Where` is loosely typed, so two wrong ones compile and fail only
      // at run time: a bare `source` throws `APIError('Not supported')`, and `source.value`
      // ORs one raw id column per target, matching meditation 5 **or** file 5.
      name: 'source',
      type: 'relationship',
      relationTo: ['meditations', 'files'],
      // Polymorphic, so one value states exactly-one-of and `required` is that rule: there is
      // no second column for "both" to fill, and no `NOT NULL` either — the value lives in
      // `transcripts_rels`. `unique` becomes one `UNIQUE(<target>_id, path)` per target there,
      // so one transcript per meditation and per file both hold.
      required: true,
      unique: true,
    },
    {
      // The recording this transcript was requested for. A meditation whose
      // `filename` differs has had its audio replaced since.
      name: 'audioFilename',
      type: 'text',
    },
    {
      name: 'provider',
      type: 'select',
      options: [...TRANSCRIPT_PROVIDERS],
    },
    jsonField({
      // Null until the run completes, so the generated type has to carry it.
      // There is no second state to tell apart: a replaced recording takes its
      // row with it, so cues on a row are always this recording's.
      name: 'segments',
      schemaTitle: 'TranscriptSegments',
      schema: transcriptSegmentsSchema.nullable(),
    }),
    {
      // How many cues `segments` holds, written by `stampSegmentCount` on every
      // write that names the column. It exists so `status` can be derived
      // without co-selecting the cues — see that hook, and `status.ts`.
      name: 'segmentCount',
      type: 'number',
      admin: { hidden: true, readOnly: true },
    },
    {
      // The run, kept so a reader can see what happened to it; `deleteJobOnComplete` is off
      // for this reason (`payload.config.ts`). `maxDepth: 0` never populates it: `payload-jobs`
      // is admin-only and a client reading a recording reads its transcript, so the row carries
      // the id alone. The two virtual fields below read the job with `overrideAccess`.
      name: 'job',
      type: 'relationship',
      relationTo: 'payload-jobs',
      maxDepth: 0,
      admin: { hidden: true },
    },
    {
      name: 'status',
      type: 'select',
      virtual: true,
      // Derived on read, so a `select` naming it without these made every
      // finished transcript read `failed` (#1084). It reads the stored count
      // rather than the cues, so a reader asking whether a transcript is ready
      // is not served the whole `segments` column to hear it.
      custom: virtualFieldInputs('segmentCount', 'job'),
      options: [...TRANSCRIPT_STATUSES],
      admin: {
        readOnly: true,
        components: {
          Cell: {
            path: '@/components/admin/PillCell',
            clientProps: {
              pills: {
                processing: 'light-gray',
                completed: 'success',
                failed: 'error',
              },
            } satisfies PillCellProps<TranscriptStatus>,
          },
        },
      },
      hooks: {
        afterRead: [
          async ({ data, req }) =>
            deriveTranscriptStatus(data?.segmentCount, await loadTranscriptJob(req, data?.job)),
        ],
      },
    },
    {
      // The run's own message. Read off the job rather than copied onto the
      // row: a copy is a second statement of the same failure, and the one that
      // goes stale.
      name: 'error',
      type: 'textarea',
      virtual: true,
      custom: virtualFieldInputs('job'),
      admin: { readOnly: true },
      hooks: {
        afterRead: [
          async ({ data, req }) => transcriptJobError(await loadTranscriptJob(req, data?.job)),
        ],
      },
    },
  ],
}
