import type { PayloadRequest } from 'payload'

/** What a translatable field's own fallback is told, when no row answers. */
export interface TranslationFallbackArgs {
  /** The whole document as read, translation rows included. */
  data: Record<string, unknown>
  /** The ISO 639-1 language asked for: the request locale's. */
  language: string
  req: PayloadRequest
  findMany?: boolean
}

/** What a translatable field declares about itself, under its own `custom`. */
export interface TranslatableCustom {
  translatable: {
    /**
     * Answer nothing from the rows for a language the document is not offered
     * in, so the fallback decides instead — a title in a language the class is
     * not given in is the auto-title, never another language's title.
     */
    onlyWhenOffered?: boolean
    /** The value when no row answers. Default `null`. */
    fallback?: (args: TranslationFallbackArgs) => Promise<unknown> | unknown
    /**
     * The stored fields `fallback` reads, as dotted paths, so a `select`
     * naming this field alone still hands them to it.
     */
    fallbackInputs?: readonly string[]
  }
}

/**
 * Store this field once per language its document is offered in, as rows of
 * `{ language, value }` (`translatableFieldsPlugin`).
 *
 * A function rather than a literal because `custom` is `Record<string, any>`:
 * a misspelled key there is a field that is silently not translatable.
 */
export function translatable(options: TranslatableCustom['translatable'] = {}): TranslatableCustom {
  return { translatable: options }
}
