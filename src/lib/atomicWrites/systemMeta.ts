/**
 * The SQL a writer of one `systemMeta` namespace owes its siblings.
 *
 * ⚠ **A writer merges its own namespace back over the stored column, never writing
 * `system_meta` whole.** The checks and `POST /api/clients/report` write the same row from two
 * pooled connections, so a whole-column write discards whichever landed first — silently, since
 * these statements skip the column's JSON Schema validator by design.
 *
 * A namespace name is spliced into the SQL, so it is a literal this repo writes, never caller
 * input: every call site names a key `Clients.systemMeta` declares.
 */

/** The stored namespace, SQL NULL where the column or the key has never been written. */
export const namespaceValue = (name: string): string => `system_meta -> '${name}'`

/** The same, as `{}` — what an expression building on what is there needs. */
export const storedNamespace = (name: string): string =>
  `coalesce(${namespaceValue(name)}, '{}'::jsonb)`

/**
 * A `SET system_meta = …` fragment that replaces only the namespaces named, each with the SQL
 * expression the caller gives for it — `storedNamespace(name)` being how that expression reads
 * what is already there.
 */
export const mergeNamespaces = (namespaces: Record<string, string>): string =>
  `system_meta = coalesce(system_meta, '{}'::jsonb) || jsonb_build_object(\n    ${Object.entries(
    namespaces,
  )
    .map(([name, expression]) => `'${name}', ${expression}`)
    .join(',\n    ')}\n  )`
