/**
 * The id a custom field's control carries, and what `FieldLabel` resolves `htmlFor` to.
 *
 * On the wrapper instead, the label resolves to a `<div>`: the click focuses
 * nothing and a screen reader announces the control unnamed. A composite field
 * carries it on its own root and renders no `<label>` to orphan, as Payload's
 * `Array` and `Group` do.
 *
 * ⚠ Not Payload's `generateFieldID`, which appends `-<editDepth>` above depth 1
 * while its own `TextInput` does not. Matching it would diverge from every
 * built-in field, document drawers included (#1247).
 */
export function fieldId(path: string): string {
  return `field-${path.replace(/\./g, '__')}`
}
