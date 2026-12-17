/**
 * Payload maps four operations onto the single `read` hook operation, so a hook
 * guarding on `operation === 'read'` runs on a versions read too — where a
 * `where` naming a document field fails query validation (#745).
 * **`src/collections/AGENTS.md` carries the rule**: which hooks need this, when
 * to decline a filter rather than translate it, and what to pin.
 */
import type { CollectionBeforeOperationHook } from 'payload'

type BeforeOperationArgs = Parameters<CollectionBeforeOperationHook>[0]

/**
 * Whether a `beforeOperation` hook is running on a **versions** read, decided by
 * the **`draft` argument** (`payload/dist/collections/operations/utilities/types.js`, 3.86.0):
 *
 * | operation         | hook operation | `id` | `draft` |
 * | ----------------- | -------------- | ---- | ------- |
 * | `find`            | `read`         | ✗    | ✓       |
 * | `findByID`        | `read`         | ✓    | ✓       |
 * | `findVersions`    | `read`         | ✗    | ✗       |
 * | `findVersionByID` | `read`         | ✓    | ✗       |
 */
export function isVersionsRead(
  operation: BeforeOperationArgs['operation'],
  args: BeforeOperationArgs['args'],
): boolean {
  // `count` and `countVersions` map to their own hook operations, so a counting
  // hook never reaches the `draft` test — hence this gate rather than one at
  // each call site.
  if (operation !== 'read') {
    return false
  }

  // The four document-read call sites under `collections/{endpoints,operations/local}/`
  // name `draft` as a literal key — present even where the value is `undefined`,
  // as a REST query without `?draft=` gives — and the four versions call sites
  // never name it.
  return !('draft' in args)
}
