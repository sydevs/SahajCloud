import type { CollectionConfig } from 'payload'

import { hideUntilCreated, mediaField } from '@/fields'
import { deleteChildren } from '@/lib/cascadeDeletion'

export const Albums: CollectionConfig = {
  slug: 'albums',
  labels: {
    singular: 'Album',
    plural: 'Music Albums',
  },
  trash: true,
  disableDuplicate: true,
  admin: {
    group: 'Content',
    useAsTitle: 'title',
    defaultColumns: ['title', 'artist', 'artwork'],
  },
  hooks: {
    // Songs.album is `required: true` → orphaned rows without cascade.
    // See src/lib/cascadeDeletion/index.ts for the rationale.
    beforeDelete: [deleteChildren({ collection: 'songs', field: 'album' })],
  },
  fields: [
    // `artwork_id` stays nullable in the DB despite `required: true`: migration
    // 20260413_171042 keeps it so because D1 cannot recreate `albums` while
    // `songs.album_id` is NOT NULL with `ON DELETE SET NULL`. Never ship a NOT NULL
    // ALTER for it without making `songs.album_id` nullable first.
    mediaField({ name: 'artwork', label: 'Album Artwork', required: true }),
    {
      name: 'title',
      type: 'text',
      required: true,
      localized: true,
    },
    {
      name: 'artist',
      type: 'text',
      required: true,
      localized: true,
    },
    {
      name: 'artistUrl',
      type: 'text',
      admin: {
        description: 'Artist website or profile URL',
      },
    },
    {
      name: 'songs',
      type: 'join',
      collection: 'songs',
      on: 'album',
      defaultLimit: 100,
      admin: {
        condition: hideUntilCreated,
        description: 'Music tracks in this album',
        components: {
          Cell: '@/components/admin/RelationshipCountCell',
        },
      },
    },
  ],
}
