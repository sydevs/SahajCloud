import type { UploadField, UploadFieldValidation, Where } from 'payload'

import { upload } from 'payload/shared'

import { relationUnchanged } from '@/lib/utilities/relationId'

export type MediaFieldOptions = {
  name: string
  label?: string
  required?: boolean
  localized?: boolean
  /** Constrain selection to images carrying this tag, e.g. `thumbnail`. */
  tagName?: string
  admin?: Partial<UploadField['admin']>
}

/** An `images` upload field, with the shared ThumbnailCell in the list view. */
export function mediaField(options: MediaFieldOptions): UploadField {
  const { name, label, required = false, localized = false, tagName, admin = {} } = options

  const filterOptions = tagName
    ? async (): Promise<Where> => ({
        tags: {
          in: [tagName],
        },
      })
    : undefined

  /**
   * ⚠ **The `upload` tail is composed, never replaced**, and takes the same
   * `filterOptions` the field declares (`src/collections/AGENTS.md`).
   */
  const validate: UploadFieldValidation | undefined = tagName
    ? async (value, validateOptions) => {
        if (relationUnchanged(value, validateOptions.previousValue)) return true

        return upload(value, {
          ...validateOptions,
          filterOptions,
          relationTo: 'images',
          required,
        } as never)
      }
    : undefined

  // A narrowed picker reads as the whole library, so nothing else tells an
  // editor which tag it demands. A caller's own description wins.
  const description = tagName ? `Choose an image tagged “${tagName}”.` : undefined

  return {
    name,
    label,
    required,
    localized,
    type: 'upload',
    relationTo: 'images',
    filterOptions,
    validate,
    admin: {
      components: {
        Cell: '@/components/admin/ThumbnailCell/RelationshipThumbnailCell',
      },
      description,
      ...(admin as Record<string, unknown>),
    },
  }
}
