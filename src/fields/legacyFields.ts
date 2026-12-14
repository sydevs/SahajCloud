import type { Field } from 'payload'

import { adminOnlyCondition, adminOnlyFieldAccess } from '@/plugins/access/adminOnly'

/**
 * Migration-only fields shared by the five collections carrying imported Atlas
 * rows (Clients, Events, Managers, Regions, Users), to be dropped once the
 * import is verified. `legacyId` is indexed for relationship rewiring and
 * idempotent re-runs.
 *
 * ⚠ `legacyData` is the source row verbatim — a contact's name, phone number
 * and email address among them — so it carries an admin-only `read` lock here
 * rather than per collection (#1231). Without it the published
 * `sahaj-atlas-client` key read the column off `events` and `regions`, and
 * every manager read their own. `legacyId` keeps no lock: it is the source
 * row's integer primary key and says nothing about a person.
 *
 * Fresh objects on each call, or Payload's field sanitizer would mutate one
 * config shared across collections.
 */
export function legacyMigrationFields(): Field[] {
  return [
    {
      label: 'Legacy',
      type: 'collapsible',
      admin: { initCollapsed: true, condition: adminOnlyCondition },
      fields: [
        {
          name: 'legacyId',
          type: 'number',
          index: true,
          admin: { readOnly: true },
        },
        {
          name: 'legacyData',
          type: 'json',
          access: { read: adminOnlyFieldAccess },
          // No schema on purpose: the source row verbatim, so the collections
          // sharing the field have no one shape to declare.
          admin: { readOnly: true },
        },
      ],
    },
  ]
}
