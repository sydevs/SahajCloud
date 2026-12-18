import type { PayloadRequest } from 'payload'

type Kind =
  { kind: 'relationship' } | { kind: 'select'; options: ReadonlyArray<string | { value: string }> }

type DefaultArgs = { req: Pick<PayloadRequest, 'payloadAPI' | 'query'> }

/**
 * A field's `defaultValue`, filled from the query of the admin create link that
 * opened the form (`?parent=12&level=venue`) and from nothing else.
 *
 * The param is the field's own name. A relationship takes a positive integer id and
 * a select a listed option; anything else, and a REST create (where a query
 * param means something other than a prefill), gets `fallback`.
 *
 * ⚠ **A field opts in by calling this, so a crafted link sets only what a
 * collection chose to allow.** It only seeds the form: access, `filterOptions` and
 * validators judge the value on save as they would one typed in.
 */
export const createLinkDefault = (
  name: string,
  field: Kind,
  fallback?: string,
): ((args: DefaultArgs) => string | number | undefined) => {
  const listed =
    field.kind === 'select' ? field.options.map((o) => (typeof o === 'string' ? o : o.value)) : []

  return ({ req }) => {
    if (req.payloadAPI === 'REST') return fallback
    // A repeated param arrives as an array, which `Number` would read as its one element.
    const raw = req.query?.[name]
    if (typeof raw !== 'string') return fallback

    if (field.kind === 'select') return listed.includes(raw) ? raw : fallback

    const id = /^[1-9]\d{0,14}$/.test(raw) ? Number(raw) : NaN
    return Number.isSafeInteger(id) ? id : fallback
  }
}
