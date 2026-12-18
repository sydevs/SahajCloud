import type { PayloadRequest } from 'payload'

/** The largest id a Postgres `serial` column holds; Payload's default id type. */
const MAX_ID = 2_147_483_647

type Args = { req: Pick<PayloadRequest, 'payloadAPI' | 'query'> }

// Only the admin's own render carries the page's query. A repeated or nested param is no string.
const param = ({ req }: Args, name: string): string | undefined => {
  const raw = req.payloadAPI === 'local' ? req.query?.[name] : undefined
  return typeof raw === 'string' ? raw : undefined
}

/**
 * A field's `defaultValue`: the positive id, fitting the id column, that the admin create link
 * carries under the field's own name (`?parent=12`).
 *
 * ⚠ **A field opts in by calling this or `defaultFromQueryParam`, so a crafted link sets only what a
 * collection chose to allow.** It only seeds the form. Access and `filterOptions` judge the value
 * on save, but not for a field hidden by its `admin.condition` (`Regions.parent`), so seed a
 * conditional field only while its condition holds.
 */
export const idFromQueryParam =
  (name: string) =>
  (args: Args): number | undefined => {
    const raw = param(args, name)
    if (!raw || !/^[1-9]\d*$/.test(raw)) return undefined
    const id = Number(raw)
    return id <= MAX_ID ? id : undefined
  }

/** A field's `defaultValue`: the one of its `options` the link names (`?level=venue`), else `fallback`. */
export const defaultFromQueryParam =
  (name: string, options: ReadonlyArray<{ value: string }>, fallback: string) =>
  (args: Args): string => {
    const raw = param(args, name)
    return options.find((option) => option.value === raw)?.value ?? fallback
  }
