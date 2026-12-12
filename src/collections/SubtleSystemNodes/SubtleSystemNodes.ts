import type { CollectionConfig } from 'payload'

import { hideUntilCreated } from '@/fields/hideUntilCreated'
import { SUBTLE_SYSTEM_NODE_OPTIONS } from '@/lib/subtleSystem'

export const SubtleSystemNodes: CollectionConfig = {
  slug: 'subtle-system-nodes',
  labels: {
    singular: 'Subtle System Node',
    plural: 'Subtle System Nodes',
  },
  admin: {
    group: 'Metadata',
    useAsTitle: 'slug',
    defaultColumns: ['slug', 'name', 'page', 'lectures', 'frames'],
    pagination: {
      defaultLimit: 25,
    },
  },
  fields: [
    {
      name: 'slug',
      type: 'select',
      required: true,
      unique: true,
      index: true,
      options: [...SUBTLE_SYSTEM_NODE_OPTIONS],
      admin: {
        description: 'Identifier for this chakra or nadi. Closed enum of 12 values.',
      },
      access: {
        // A migration seeds exactly these twelve rows, keyed on this slug.
        update: () => false,
      },
    },
    {
      // Not `required`: a required localized field refuses a save in any locale
      // that has no translation yet, and every locale falls back to English.
      name: 'name',
      type: 'text',
      localized: true,
      admin: {
        description:
          'What this node is called in the current language, e.g. "Anahat" or "Right Channel". Sites name a meditation from it ("Meditation for Anahat").',
      },
    },
    {
      name: 'page',
      type: 'relationship',
      relationTo: 'pages',
      required: true,
      hasMany: false,
      admin: {
        description: 'Page describing this node. Used by app/web clients to render details.',
      },
    },
    {
      name: 'lectures',
      type: 'join',
      collection: 'lectures',
      on: 'subtleSystemNodes',
      defaultLimit: 100,
      admin: {
        condition: hideUntilCreated,
        components: {
          Cell: {
            path: '@/components/admin/RelationshipCountCell',
            serverProps: { disableLink: true },
          },
        },
      },
    },
    {
      name: 'frames',
      type: 'join',
      collection: 'frames',
      on: 'subtleSystemNode',
      defaultLimit: 100,
      admin: {
        condition: hideUntilCreated,
        components: {
          Cell: {
            path: '@/components/admin/RelationshipCountCell',
            serverProps: { disableLink: true },
          },
        },
      },
    },
  ],
}
