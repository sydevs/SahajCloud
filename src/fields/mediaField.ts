import type { UploadField, UploadFieldValidation, Where } from 'payload'

import { ValidationError } from 'payload'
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
   * Supplying a validator at all stops Payload installing its own, which re-judges a stored
   * id (`relationUnchanged`). It is left only `required`, meant to follow the condition.
   *
   * ⚠ `filterOptions: undefined` is load-bearing: Payload spreads the whole field into a
   * validator's options, so omitting the key would state the tag rule a second time.
   */
  const validate: UploadFieldValidation | undefined = tagName
    ? async (value, validateOptions) => {
        if (relationUnchanged(value, validateOptions.previousValue)) return true

        return upload(value, {
          ...validateOptions,
          filterOptions: undefined,
          relationTo: 'images',
          required,
        } as never)
      }
    : undefined

  /**
   * ⚠ **The tag is enforced here, not in `validate`** — a validator is skipped under a
   * false `admin.condition`, a field hook is not (`src/collections/AGENTS.md`, #1314, #1329).
   *
   * Two costs of the hook: a refusal aborts the save instead of joining Payload's error pass,
   * and a duplicate has no `previousValue`, so an image that lost the tag blocks the copy.
   */
  const hooks: UploadField['hooks'] | undefined = tagName
    ? {
        beforeValidate: [
          async (args) => {
            const { collection, path, previousValue, req, value } = args
            if (relationUnchanged(value, previousValue)) return undefined

            const refusal = await upload(value, {
              ...args,
              filterOptions,
              relationTo: 'images',
              // An absent value is `required`'s to refuse, under the caller's condition.
              required: false,
            } as never)

            if (refusal === true) return undefined

            throw new ValidationError(
              {
                collection: collection?.slug,
                errors: [{ message: refusal, path: path.join('.') }],
              },
              req.t,
            )
          },
        ],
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
    hooks,
    admin: {
      components: {
        Cell: '@/components/admin/ThumbnailCell/RelationshipThumbnailCell',
      },
      description,
      ...(admin as Record<string, unknown>),
    },
  }
}
