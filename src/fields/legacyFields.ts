import type { Field } from 'payload'

import { adminOnlyCondition, adminOnlyFieldAccess } from '@/plugins/access/adminOnly'

/**
 * Migration-only fields shared by the five collections carrying imported Atlas
 * rows (Clients, Events, Managers, Regions, Users), dropped once the import is
 * verified. `legacyId` is indexed for relationship rewiring.
 *
 * ⚠ `legacyId` has a reader outside this repo: the Atlas widget resolves a link to the retired
 * `<syatlas-map>` atlas by it (sydevs/SahajAtlasWeb#707), so dropping the field ends those links.
 *
 * Fresh objects on each call, or Payload's field sanitizer would mutate one
 * config shared across collections.
 *
 * `ownFields` joins the section, first, for a collection with an identifier of its
 * own to show there.
 */
export function legacyMigrationFields(ownFields: Field[] = []): Field[] {
  return [
    {
      label: 'Legacy',
      type: 'collapsible',
      // ⚠ Wider than the lock below on purpose: it takes `legacyId` off a
      // non-admin's form too, rather than leaving a section holding one field.
      admin: { initCollapsed: true, condition: adminOnlyCondition },
      fields: [
        ...ownFields,
        {
          // No lock of its own: the source row's integer key says nothing about
          // a person, and relationship rewiring and idempotent seed re-runs read
          // it (`seeds/lib/BaseImporter.ts`). `managers` still locks it through
          // `lockManagerFieldReads`.
          name: 'legacyId',
          type: 'number',
          index: true,
          admin: { readOnly: true },
        },
        {
          name: 'legacyData',
          type: 'json',
          // ⚠ The source row verbatim, personal data included, so every
          // collection spreading these fields inherits an admin-only read and
          // no write at all (#1231): the import writes with `overrideAccess`,
          // and a planted row would be unreadable and uncorrectable.
          access: { read: adminOnlyFieldAccess, create: () => false, update: () => false },
          // No schema on purpose: the source row verbatim, so the collections
          // sharing the field have no one shape to declare.
          admin: { readOnly: true },
        },
      ],
    },
  ]
}
