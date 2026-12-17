import type { CollectionConfig, Config } from 'payload'

import { describe, expect, it } from 'vitest'

import { collections } from '@/collections'
import { UPLOAD_NOTICE, withUploadNotice } from '@/plugins/storage/uploadNotice'

/**
 * Every upload collection gets the uploading notice, with no per-collection wiring
 * (#888); `upload-notice-storage.spec.ts` covers `storagePlugin`'s three paths.
 * It runs over the **real** collection array because a fixture would assume the
 * very thing under test — which collections declare `upload`.
 */

const apply = (input: CollectionConfig[]): CollectionConfig[] =>
  withUploadNotice({ collections: input } as Config).collections ?? []

const noticesOf = (collection: CollectionConfig) =>
  collection.admin?.components?.edit?.beforeDocumentControls ?? []

describe('withUploadNotice', () => {
  it('leaves every upload collection in the repo carrying the notice', () => {
    const uploads = apply(collections as CollectionConfig[]).filter((c) => c.upload)

    expect(uploads.length).toBeGreaterThan(0)
    expect(uploads.filter((c) => !noticesOf(c).includes(UPLOAD_NOTICE)).map((c) => c.slug)).toEqual(
      [],
    )
  })

  it('returns the same object for a collection it does not change', () => {
    const before = collections as CollectionConfig[]
    const after = apply(before)

    expect(after.filter((c, i) => c !== before[i]).every((c) => c.upload)).toBe(true)
  })

  it('wires a new upload collection that asked for nothing', () => {
    const [covered] = apply([{ slug: 'new-media', upload: true, fields: [] }])

    expect(noticesOf(covered!)).toEqual([UPLOAD_NOTICE])
  })

  /**
   * The reason for this slot over `edit.Upload`: an additive array has nothing
   * to collide with, so no collection is skipped and none is overridden.
   */
  it('appends beside a component the collection already put in the slot', () => {
    const own = '@/components/admin/SomeBanner'
    const [kept] = apply([
      {
        slug: 'podcasts',
        upload: true,
        fields: [],
        admin: { components: { edit: { beforeDocumentControls: [own] } } },
      },
    ])

    expect(noticesOf(kept!)).toEqual([own, UPLOAD_NOTICE])
  })

  it('keeps a collection’s own Upload component and still adds the notice', () => {
    const audio = '@/components/admin/AudioUpload'
    const [kept] = apply([
      {
        slug: 'podcasts',
        upload: true,
        fields: [],
        admin: { components: { edit: { Upload: audio } } },
      },
    ])

    expect(kept!.admin?.components?.edit?.Upload).toBe(audio)
    expect(noticesOf(kept!)).toEqual([UPLOAD_NOTICE])
  })
})
