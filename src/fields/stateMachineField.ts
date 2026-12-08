import type { FieldHook, SanitizedCollectionConfig, SelectField } from 'payload'

import { guardTransition } from '@/lib/stateMachine/guard'
import type { StateMachine } from '@/lib/stateMachine/machine'

export interface StateMachineFieldOptions<State extends string> extends Pick<
  SelectField,
  'access' | 'index' | 'label'
> {
  /** What each state is called in the admin. */
  labels: Record<State, string>
  /**
   * ⚠ **Pinned, never derived.** The Postgres enum is named by it, so a
   * derived name that changed would be a migration renaming the type under
   * every row.
   */
  enumName: string
  /** Presentation only: the column is always read-only in the admin. */
  admin?: Omit<NonNullable<SelectField['admin']>, 'readOnly'>
}

/**
 * The column a {@link StateMachine} governs, carrying the guard that refuses
 * every move the table does not hold.
 *
 * One declaration per lifecycle, so the options, the generated union in
 * `payload-types.ts` and the guard cannot name different sets — and a column
 * mounted without its guard cannot exist.
 *
 * ⚠ **`admin.readOnly` is the admin UI alone.** A field access rule admitting
 * managers admits every manager's `PATCH`; the guard is what holds the column.
 * A state moves only by a `transition` naming its writer, or by a person the
 * machine's `person` resolves — a review button's submit is one.
 */
export function stateMachineField<State extends string, Actor extends string, Doc>(
  machine: StateMachine<State, Actor, Doc>,
  options: StateMachineFieldOptions<State>,
): SelectField {
  const { labels, enumName, admin, ...rest } = options
  const lifecycle: MountedLifecycle = { field: machine.field, opensAt: machine.opensAt }
  return {
    ...rest,
    name: machine.field,
    type: 'select',
    required: true,
    // Where a row opens is the machine's, not this field's: a create is judged
    // against the same table as every later move.
    defaultValue: machine.opensAt,
    enumName,
    options: machine.states.map((value) => ({ label: labels[value], value })),
    admin: { ...admin, readOnly: true },
    hooks: { beforeChange: [Object.assign(guardTransition(machine), { lifecycle })] },
  }
}

/** What a reader needs of the machine on a column, published on its own guard. */
export interface MountedLifecycle {
  /** The column the state lives in. */
  field: string
  /** The state a document that declares none is at, which is the column's default. */
  opensAt: string
}

/**
 * The lifecycle a collection mounts, or null — read off the guard this factory
 * built, never from a list beside the caller.
 *
 * ⚠ **Derived, never declared**, as `cascadeChildPairs` is
 * (`@/lib/cascadeDeletion`). A caller free to name the column is free to name
 * one the collection does not mount: `imports` and `clients` both carry a
 * `status` of their own, which no machine governs, so matching on the name
 * alone answers for them too. Matching on the guard cannot.
 *
 * Reads the top level after flattening, which is where both mounts sit. A
 * machine mounted inside a named group or tab would read as none.
 */
export function mountedLifecycle(config: SanitizedCollectionConfig): MountedLifecycle | null {
  for (const field of config.flattenedFields) {
    for (const hook of ('hooks' in field && field.hooks?.beforeChange) || []) {
      const { lifecycle } = hook as FieldHook & { lifecycle?: MountedLifecycle }
      if (lifecycle) return lifecycle
    }
  }
  return null
}
