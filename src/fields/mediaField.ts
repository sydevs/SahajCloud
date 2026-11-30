import type { UploadField, UploadFieldValidation, Where } from 'payload'

import { upload } from 'payload/shared'

import { relationId } from '@/lib/utilities/relationId'

export type MediaFieldOptions = {
  name: string
  label?: string
  required?: boolean
  localized?: boolean
  /** Constrain selection to images carrying this tag, e.g. `thumbnail`. */
  tagName?: string
  /** Refuse an empty value once the document exists, while a create may leave it unset. */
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
          contains: tagName,
        },
      })
    : undefined

  /**
   * ⚠ **The `upload` tail is composed, never replaced.** Payload installs its
   * own validator only for a field that declares none, and that validator is
   * what applies `filterOptions` on save — so a field declaring both would
   * narrow the picker and enforce nothing, and an API `PATCH` naming any image
   * id would be accepted (`src/collections/AGENTS.md`). A caller needing neither
   * rule gets no `validate`, and Payload's own stays in place.
   */
  const validate: UploadFieldValidation | undefined =
    tagName || requiredOnUpdate
      ? async (value, validateOptions) => {
          const { id, operation, previousValue, req } = validateOptions

          if (requiredOnUpdate && !value && (operation === 'update' || id != null)) {
            return req.t('validation:required')
          }

          // ⚠ **An unchanged image is not this save's decision.** Payload re-runs
          // every validator on every save, and `validateFilterOptions`' own read
          // passes no `trash: true` — so re-judging a stored value would make a
          // document unsaveable once its image is trashed or re-tagged. The
          // stored value was judged when it was written.
          const imageId = relationId(value)
          if (imageId !== null && imageId === relationId(previousValue)) return true

          return upload(value, {
            ...validateOptions,
            filterOptions,
            relationTo: 'images',
            required,
          } as never)
        }
      : undefined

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
      ...(admin as Record<string, unknown>),
    },
  }
}
