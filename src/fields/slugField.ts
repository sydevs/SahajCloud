import type { CollectionSlug, FieldHook, FieldHookArgs, RowField, TextField } from 'payload'

import { slugField as payloadSlugField, ValidationError } from 'payload'
import { hasDraftsEnabled } from 'payload/shared'

import { isPublished } from '@/fields/publicUrlFields'
import { slugify } from '@/fields/slugify'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'
import { adminOnlyCondition, adminOnlyFieldAccess } from '@/plugins/access/adminOnly'

export type SlugFieldOptions = {
  /** The field the slug is generated from. Default `title`. */
  useAsSlug?: string
  localized?: TextField['localized']
  /**
   * Whether the slug is required (defaults to Payload's `true`). Pass `false`
   * to keep the column nullable — e.g. when an existing table is backfilled
   * after the field is added, so the migration needn't enforce NOT NULL.
   */
  required?: TextField['required']
  /** Default `slug`. */
  name?: string
  /** Default `generateSlug`. */
  checkboxName?: string
  /** Default `sidebar`. */
  position?: 'sidebar'
  overrides?: (field: RowField) => RowField
  /**
   * Words a slug may not be, such as a route word that would shadow a document. Refused on
   * the save that brings one, typed or generated. ⚠ On a draft save too: with a status per
   * locale, a later write in another locale puts a draft's slug on the live page. A slug
   * already stored is left alone, so a row that predates a word still saves.
   */
  reservedSlugs?: ReadonlySet<string>
  /** The documents allowed a blank slug, stored as `''`. */
  blankAllowed?: (args: FieldHookArgs) => boolean | Promise<boolean>
} & {
  /**
   * `{sourceField}` in it is replaced with the `useAsSlug` value.
   * @example 'URL-friendly identifier (auto-generated from {sourceField})'
   */
  description?: string
}

const isBlank = (value: unknown): boolean => typeof value !== 'string' || value.trim() === ''

/**
 * Settles a blank slug (#1038, #1040), whether a caller posted it — the admin Generate
 * button posts `''` for a blank title — or the generator produced it.
 *
 * The two hooks sit either side of Payload's own `generateSlug`, so they judge the slug it
 * leaves rather than predict it.
 */
function blankSlugHooks(options: {
  blankAllowed?: SlugFieldOptions['blankAllowed']
  slugFieldName: string
  sourceField: string
}) {
  const { blankAllowed, slugFieldName, sourceField } = options

  // Nulled before the generator too, or the autosave branch reads a posted `''` against a
  // stored NULL as a deliberate override and never regenerates.
  const nullOnDrafts: FieldHook = ({ collection, data }) => {
    if (data && isBlank(data[slugFieldName]) && collection && hasDraftsEnabled(collection)) {
      data[slugFieldName] = null
    }
    return undefined
  }

  /**
   * Whether the page is live in any locale — the slug is not localized. Read from the
   * published row (`draft: false`): on a drafts update `siblingDocWithLocales` is the latest
   * version, which a draft over a live page makes look unpublished. In the write's
   * transaction, on a copy of `req` so `locale: 'all'` does not repoint the write.
   */
  const isLive = async ({ collection, operation, originalDoc, req }: FieldHookArgs) => {
    if (operation !== 'update' || !collection || originalDoc?.id == null) return false
    const live = await req.payload.findByID({
      collection: collection.slug as CollectionSlug,
      id: originalDoc.id,
      draft: false,
      locale: 'all',
      depth: 0,
      select: { _status: true },
      overrideAccess: true,
      disableErrors: true,
      trash: true,
      req: localeIsolatedReq(req),
    })
    return isPublished((live as { _status?: unknown } | null)?._status, 'all')
  }

  const settleBlank: FieldHook = async (args) => {
    const { collection, data, req } = args
    if (!data || !isBlank(data[slugFieldName])) return undefined
    if (await blankAllowed?.(args)) {
      data[slugFieldName] = ''
      return undefined
    }
    // A page not yet live is filled from a usable source, whatever the checkbox says:
    // Payload's generator stores `generateSlug: false` on a publish, on a posted slug and
    // once a draft passes two versions, and a non-admin can reset neither it nor the slug —
    // so an untitled draft titled later could otherwise never publish.
    if (collection && hasDraftsEnabled(collection) && !(await isLive(args))) {
      const generated = slugify(data[sourceField] as string | undefined)
      if (generated) {
        data[slugFieldName] = generated
        return undefined
      }
      // Only a collection with drafts can store NULL (Payload drops NOT NULL there), and
      // Postgres admits many NULLs under a unique index but one `''` — which made every
      // untitled draft after the first unsaveable.
      if (!isPublished(data._status, req.locale ?? undefined)) {
        data[slugFieldName] = null
        return undefined
      }
    }
    // A live page's slug is its public URL, and a NOT NULL column has nothing else to hold.
    throw new ValidationError(
      {
        collection: collection?.slug,
        errors: [{ message: 'A slug is required here. Set one directly.', path: slugFieldName }],
      },
      req.t,
    )
  }

  return { before: nullOnDrafts, after: settleBlank }
}

/**
 * Composes a posted slug to NFC — the first step of the slug recipe every repo shares
 * (#1269). Payload composes only what it generates, on create and on a regenerate, and
 * Postgres compares text bytewise, so a second spelling of `regions.slug` leaves the sitemap
 * advertising a row no atlas route reaches (`src/endpoints/atlas/seo/atlasRoute.ts`).
 */
const composeSlugHook =
  (slugFieldName: string): FieldHook =>
  ({ data }) => {
    // An admin save posts the stored slug back, so an uncomposed slug is respelled, and its
    // URL moves, on its row's next save. `regions` was backfilled
    // (`20261201_180000_compose_region_slugs_nfc`); the other four held none in production on
    // 2026-12-02 (#1330). A slug written underneath this hook, by SQL or a restore, still moves.
    const value = data?.[slugFieldName]
    if (data && typeof value === 'string') data[slugFieldName] = value.normalize('NFC')
    return undefined
  }

/**
 * Refuses a slug a save may not bring: a reserved word, or one another document holds.
 *
 * ⚠ **A hook after the generator, not the field's `validate`.** Payload runs sibling fields side
 * by side, so the slug's `validate` reads it before the generator writes it, and a draft save
 * skips `validate`. The unique index still stands behind this, with Payload's generic message.
 */
const judgeSlug =
  (options: {
    reservedSlugs?: ReadonlySet<string>
    slugFieldName: string
    sourceField: string
  }): FieldHook =>
  async ({ collection, data, operation, originalDoc, req }) => {
    const { reservedSlugs, slugFieldName, sourceField } = options
    const slug: unknown = data?.[slugFieldName]
    if (!collection || typeof slug !== 'string' || !slug) return undefined

    const refuse = (reason: string) =>
      new ValidationError(
        {
          collection: collection.slug,
          errors: [
            {
              message: `"${slug}" ${reason}. Change the ${sourceField}, or set a different slug.`,
              path: slugFieldName,
            },
          ],
        },
        req.t,
      )

    // On a duplicate, `originalDoc` is the document copied, which the copy must differ from.
    const stored = operation === 'update' ? originalDoc : undefined
    const unchanged = slug === stored?.[slugFieldName]
    if (!unchanged && reservedSlugs?.has(slug.toLowerCase())) {
      throw refuse('is reserved and cannot be the slug')
    }

    // A draft already holding another page's slug stays editable. Its publish is refused.
    if (unchanged && !isPublished(data?._status, req.locale ?? undefined)) return undefined
    const { totalDocs } = await req.payload.count({
      collection: collection.slug as CollectionSlug,
      where: {
        and: [
          { [slugFieldName]: { equals: slug } },
          ...(stored?.id != null ? [{ id: { not_equals: stored.id } }] : []),
        ],
      },
      overrideAccess: true,
      // The unique index counts a trashed row too.
      trash: true,
      req: localeIsolatedReq(req),
    })
    if (totalDocs > 0) throw refuse('is already in use')
    return undefined
  }

/** Payload's own `slugField`, plus a description placeholder and the locks below. */
export function slugField(options: SlugFieldOptions = {}): RowField {
  const {
    blankAllowed,
    description,
    overrides: userOverrides,
    reservedSlugs,
    ...payloadOptions
  } = options
  const sourceField = options.useAsSlug || 'title'
  const resolvedDescription = description?.replace('{sourceField}', sourceField)
  const slugFieldName = options.name ?? 'slug'

  return payloadSlugField({
    // Default for every slugField: native letters in any script, where
    // Payload's ASCII-only default would collapse a non-Latin title to empty.
    slugify: ({ valueToSlugify }) => slugify(valueToSlugify),
    ...payloadOptions,
    overrides: (field) => {
      if (resolvedDescription && field.fields[1].type === 'text') {
        field.fields[1].admin = {
          ...field.fields[1].admin,
          description: resolvedDescription,
        }
      }

      // `create` stays open so a non-admin editor can choose whether to
      // auto-generate on the first save.
      if (field.fields[0].type === 'checkbox') {
        field.fields[0].access = { ...field.fields[0].access, update: adminOnlyFieldAccess }
        field.fields[0].admin = { ...field.fields[0].admin, condition: adminOnlyCondition }
        const blank = blankSlugHooks({ blankAllowed, slugFieldName, sourceField })
        field.fields[0].hooks = {
          ...field.fields[0].hooks,
          beforeValidate: [
            ...(field.fields[0].hooks?.beforeValidate ?? []),
            composeSlugHook(slugFieldName),
          ],
          beforeChange: [
            blank.before,
            ...(field.fields[0].hooks?.beforeChange ?? []),
            blank.after,
            judgeSlug({ reservedSlugs, slugFieldName, sourceField }),
          ],
        }
      }

      // `create` stays open so a non-admin editor can set the slug on the
      // first save.
      if (field.fields[1].type === 'text') {
        field.fields[1].access = { ...field.fields[1].access, update: adminOnlyFieldAccess }
        field.fields[1].admin = {
          ...field.fields[1].admin,
          custom: {
            ...((field.fields[1].admin?.custom as Record<string, unknown>) ?? {}),
            useAsSlug: sourceField,
          },
          components: {
            ...(field.fields[1].admin?.components ?? {}),
            Field: '@/components/admin/LockedSlugField',
          },
        }

        // Payload's own validator would refuse a `required` slug the generator beside it has yet
        // to write. `settleBlank` and `judgeSlug` answer for both rules, once it has.
        field.fields[1].validate = () => true as const
      }

      return userOverrides ? userOverrides(field) : field
    },
  })
}
