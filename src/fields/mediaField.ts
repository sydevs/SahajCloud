import type { FieldHook, UploadField, UploadFieldValidation, Where } from 'payload'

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

/**
 * ⚠ **The tag is enforced here, not in `validate`.** Payload skips a field's
 * validator wherever an ancestor's `admin.condition` is false, and a create is
 * that case for any field behind `!!id` — so the validator never judged the
 * operation #1314 was filed about (#1329). A field hook runs whatever the
 * condition says, so this is the gate; `validate` keeps `required`, which is
 * meant to follow the condition.
 *
 * The `upload` tail is composed, never replaced, and takes the same
 * `filterOptions` the field declares (`src/collections/AGENTS.md`).
 */
const enforceTag =
  (filterOptions: UploadField['filterOptions']): FieldHook =>
  async ({ collection, data, overrideAccess, path, previousValue, req, siblingData, value }) => {
    if (relationUnchanged(value, previousValue)) return undefined

    const refusal = await upload(value, {
      data,
      filterOptions,
      overrideAccess,
      relationTo: 'images',
      req,
      siblingData,
      // An absent value is `required`'s to refuse, under the condition its
      // caller gave it. This hook judges only the image a save names.
      required: false,
    } as never)

    if (refusal === true) return undefined

    throw new ValidationError(
      { collection: collection?.slug, errors: [{ message: refusal, path: path.join('.') }] },
      req.t,
    )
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
   * Supplying a validator at all is what stops Payload installing its own,
   * which re-judges a stored id (`relationUnchanged`).
   *
   * ⚠ `filterOptions: undefined` is load-bearing: Payload spreads the whole
   * field into the validator's options, so omitting the key would pass the
   * field's own. `enforceTag` has already refused a changed value by the time
   * any validator runs, and a second copy of that rule could only disagree.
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
    ...(tagName ? { hooks: { beforeValidate: [enforceTag(filterOptions)] } } : {}),
    admin: {
      components: {
        Cell: '@/components/admin/ThumbnailCell/RelationshipThumbnailCell',
      },
      description,
      ...(admin as Record<string, unknown>),
    },
  }
}
