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
  /**
   * Refuse an empty value once the document exists, while a create may leave it
   * unset — for a field a later save fills, such as a thumbnail chosen after the
   * upload it belongs to.
   */
  requiredOnUpdate?: boolean
  admin?: Partial<UploadField['admin']>
}

/** An `images` upload field, with the shared ThumbnailCell in the list view. */
export function mediaField(options: MediaFieldOptions): UploadField {
  const {
    name,
    label,
    required = false,
    localized = false,
    tagName,
    requiredOnUpdate = false,
    admin = {},
  } = options

  const filterOptions = tagName
    ? async (): Promise<Where> => ({
        tags: {
          in: [tagName],
        },
      })
    : undefined

  /**
   * ⚠ **The `upload` tail is composed, never replaced**, and takes the same
   * `filterOptions` the field declares (`src/collections/AGENTS.md`). A caller
   * carrying neither rule supplies no `validate`, so Payload installs its own.
   */
  const validate: UploadFieldValidation | undefined =
    tagName || requiredOnUpdate
      ? async (value, validateOptions) => {
          const { id, operation, previousValue } = validateOptions

          if (relationUnchanged(value, previousValue)) return true

          return upload(value, {
            ...validateOptions,
            filterOptions,
            relationTo: 'images',
            required: required || (requiredOnUpdate && (operation === 'update' || id != null)),
          } as never)
        }
      : undefined

  // Neither refusal is visible in the picker: `required` stays false, and a
  // narrowed list reads as the whole library. A caller's own description wins.
  const description =
    [
      tagName && `Choose an image tagged “${tagName}”.`,
      requiredOnUpdate && 'Required once this document exists.',
    ]
      .filter(Boolean)
      .join(' ') || undefined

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
