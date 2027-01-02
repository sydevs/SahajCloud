/** What one import run knows about itself, from the job's start to its finish. */

import type { ImportTarget } from './regions'
import type { PayloadRequest, RequestContext } from 'payload'

import { EVENT_MACHINE } from '@/lib/eventVerification/machine'
import { withActor } from '@/lib/stateMachine/actor'
import type { EventImportCreatedRegions } from '@/payload-types'

/**
 * Set on every class the job creates, so `refreshFromEvent` (`index.ts`)
 * leaves the import alone until the run itself writes the outcome.
 */
export const RUN_CONTEXT_KEY = 'eventImport'

/**
 * What every class the job writes carries: the marker above, and the writer the
 * stage guard reads.
 *
 * ⚠ **One definition, because the dry validation pass has to match the create.**
 * `fieldErrors` runs Payload's own field `beforeChange` pass over a built class
 * (`validate.ts`), and the stage guard is one of those hooks — so a pass given
 * a different context refuses a class the create would have written.
 */
export const importWriteContext = (): RequestContext =>
  withActor({ [RUN_CONTEXT_KEY]: true }, EVENT_MACHINE, 'import')

/** A town the import found no city region for, as Mapbox names it. */
export interface MissingCity {
  name: string
}

/** What a skipped row repeats: a class already listed, or an earlier row of the same file. */
export interface DuplicateOf {
  eventId?: number
  title?: string
  row?: number
}

/** A row of the file: its spreadsheet line, and its values. */
export interface ImportRow {
  row: number
  values: Record<string, string>
}

export interface SkippedRow extends ImportRow {
  reasons: string[]
  /** The city region the row's town already has, where it got as far as one. */
  regionId?: number
  missingCity?: MissingCity
  duplicateOf?: DuplicateOf
}

/** Why a row was skipped: what a skipped row carries beside the row itself. */
export type Skip = Omit<SkippedRow, keyof ImportRow>

export interface CreatedRow extends ImportRow {
  eventId: number
  /** The city region the class was filed under. */
  regionId: number
}

/**
 * Record a row the run could not import. The one way a skip is written, so the
 * page and the summary email read the same shape whichever step refused it.
 */
export function skipRow(run: ImportRun, row: ImportRow, skip: Skip): void {
  run.skipped.push({ ...row, ...skip })
}

export interface ImportRun {
  importId: number
  target: ImportTarget
  /** The uploader, with their per-locale roles: every class is created as them. */
  uploader: NonNullable<PayloadRequest['user']>
  /** The admin locale at the upload, which the classes are written in. */
  locale?: string
  defaultLanguages: string[]
  /** A row's own `latitude` and `longitude` place its class instead of the address lookup. */
  trustCoordinates: boolean
  created: CreatedRow[]
  skipped: SkippedRow[]
  /** City regions under the target, by the Mapbox place id each holds. */
  cities: Map<string, number>
  /** Under a country target, its state regions by the Mapbox id each holds. */
  states: Map<string, { id: number; name: string }>
  /** The city regions this run created, in the order it created them. */
  createdRegions: EventImportCreatedRegions
}
