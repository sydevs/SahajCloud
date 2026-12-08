import type { SanitizedCollectionConfig, SelectField } from 'payload'

import { guardTransition } from '@/lib/stateMachine/guard'
import type { StateMachine } from '@/lib/stateMachine/machine'
import { isRecord } from '@/lib/utilities/isRecord'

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
    custom: { lifecycle: machine },
    hooks: { beforeChange: [guardTransition(machine)] },
  }
}

/**
 * The machine a collection mounts, or null — read off the field this factory
 * built, never from a list beside the caller.
 *
 * ⚠ **Derived, never declared**, as `cascadeChildPairs` is
 * (`@/lib/cascadeDeletion`). A caller free to name the column is free to name
 * one the collection does not mount: `imports` and `clients` both carry a
 * `status` of their own, which no machine governs, so matching on the name
 * alone answers for them too. Matching on the mount cannot.
 *
 * The table itself, not the two or three fields a caller wants: the fixture
 * loader reads `field` and `opensAt`, its coverage guard `states` and `name`,
 * and a published copy would be free to disagree with the machine.
 *
 * Reads the top level after flattening, which is where both mounts sit. A
 * machine mounted inside a named group or tab would read as none.
 *
 * ⚠ **A caller built before the config is.** `FIXTURE_CONTEXT`
 * (`@/fixture/load`) names both machines itself because it is a module
 * constant, so there is no config for it to ask.
 */
export function mountedLifecycle(
  config: SanitizedCollectionConfig,
): StateMachine<string, string, never> | null {
  for (const field of config.flattenedFields) {
    const lifecycle = isRecord(field.custom) ? field.custom.lifecycle : undefined
    if (isRecord(lifecycle)) return lifecycle as unknown as StateMachine<string, string, never>
  }
  return null
}
