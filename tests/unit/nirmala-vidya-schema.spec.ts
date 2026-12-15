/**
 * `NirmalaVidyaResponseSchema` coerces what the upstream API sends. These cases
 * were in `tests/int/lectures.int.spec.ts`, which mocks the module they test, so
 * reaching the real schema there took a `vi.importActual` no static analysis can
 * follow. The schema needs no Payload boot, so it belongs in this lane.
 */
import { describe, expect, it } from 'vitest'

import { NirmalaVidyaResponseSchema } from '@/lib/lectures/nirmalaVidyaApi'

const FILES = [{ link: 'https://example.com/stream.m3u8', quality: 'hls' }]

describe('NirmalaVidyaResponseSchema', () => {
  it('coerces subtitles: null to an empty array', () => {
    const parsed = NirmalaVidyaResponseSchema.parse({
      name: 'Older Lecture',
      files: FILES,
      thumbnail_url: 'https://example.com/thumb.jpg',
      subtitles: null,
    })

    expect(parsed.subtitles).toEqual([])
  })

  it('still accepts an omitted subtitles field', () => {
    const parsed = NirmalaVidyaResponseSchema.parse({ name: 'Lecture', files: FILES })

    expect(parsed.subtitles).toEqual([])
  })
})
