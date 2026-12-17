/** What a computed field declares about itself, under its own `custom`. */
export interface VirtualFieldCustom {
  /**
   * The stored fields this field's `afterRead` hook reads, as dotted paths from
   * the document root — the shape a `select` nests in.
   */
  virtualFieldInputs: readonly string[]
}

/**
 * Declare the stored fields this computed field's `afterRead` hook reads, so
 * `virtualFieldsPlugin` can put them back into an include-mode `select`: a field
 * is selectable on its own wherever it is mounted, and no collection restates
 * what its own fields read — which is how #1084 happened. A field in a group or
 * tab names its inputs by its own full path (`address.roomTranslations`). A
 * function, not a literal, because a misspelled key in `custom` declares nothing.
 *
 * ⚠ **The input is returned too** — no field can be selected for a hook alone.
 * Name only what the hook reads: every caller of the derived field pays for it.
 */
export function virtualFieldInputs(...inputs: string[]): VirtualFieldCustom {
  return { virtualFieldInputs: inputs }
}
