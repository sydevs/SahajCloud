import type { CollectionConfig, Field, Plugin, SelectField } from 'payload'

import { pillCell } from '@/fields/pillCell'

const hasDrafts = (collection: CollectionConfig): boolean =>
  typeof collection.versions === 'object' && Boolean(collection.versions.drafts)

const isStatus = (field: Field): field is SelectField => 'name' in field && field.name === '_status'

/**
 * `_status` as a pill. Payload generates the field, so this declares one for Payload to merge into
 * its own, keeping Payload's options and localization. The label is restated: Payload labels a
 * declared field after its name before it merges. A collection that declares `_status` itself
 * keeps its own `admin`.
 */
function withStatusPill(collection: CollectionConfig): CollectionConfig {
  const declared = collection.fields.find(isStatus)
  const status: SelectField = {
    label: ({ t }) => t('version:status'),
    options: [],
    ...declared,
    name: '_status',
    type: 'select',
    admin: {
      ...declared?.admin,
      components: { Cell: pillCell(), ...declared?.admin?.components },
    },
  }
  // Last, never first: `seoPlugin` looks for the tabs at `fields[0]`.
  return { ...collection, fields: [...collection.fields.filter((f) => f !== declared), status] }
}

/** Draws `_status` as a pill in the lists of every collection with drafts. */
export const draftStatusPlugin: Plugin = (config) => ({
  ...config,
  collections: config.collections?.map((c) => (hasDrafts(c) ? withStatusPill(c) : c)),
})
