import type { CollectionBeforeChangeHook } from 'payload'

import { parseBuffer } from 'music-metadata'

interface ExtractAudioDurationOptions {
  /** Refuse audio longer than this. Omitted, any length is accepted. */
  maxMinutes?: number
}

/**
 * Factory for a `beforeChange` hook that stores an uploaded file's audio
 * duration, in whole seconds, on `data.duration`.
 *
 * Audio that cannot be parsed leaves the document unchanged and logs a warning
 * — metadata must not fail a save.
 *
 * The upload is parsed as a buffer, which carries its own size: a
 * constant-bitrate MP3 with no Xing or Info header states its length only as
 * size over bitrate, so a stream read without its size finds none (#1210).
 */
export const extractAudioDuration =
  ({ maxMinutes }: ExtractAudioDurationOptions = {}): CollectionBeforeChangeHook =>
  async ({ data, req }) => {
    if (!req.file?.data) {
      return data
    }

    let duration: number | undefined
    try {
      const { format } = await parseBuffer(
        req.file.data,
        { mimeType: req.file.mimetype },
        // Only the duration is read, so an embedded cover is parsed for nothing.
        { skipCovers: true },
      )
      // Audio stating no duration parses as a single frame, and anything under
      // half a second rounds to 0. Neither is a length to show an editor.
      duration = Math.round(format.duration ?? 0) || undefined
    } catch (error) {
      req.payload.logger.warn({
        msg: 'Failed to extract audio duration',
        filename: req.file.name,
        error: error instanceof Error ? error.message : String(error),
      })
      return data
    }

    if (duration == null) {
      return data
    }

    if (maxMinutes != null && duration > maxMinutes * 60) {
      throw new Error(
        `Audio duration (${Math.round(duration / 60)} minutes) exceeds maximum of ${maxMinutes} minutes`,
      )
    }

    data.duration = duration
    return data
  }
