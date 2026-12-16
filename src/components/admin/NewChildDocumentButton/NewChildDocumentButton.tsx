import type { CollectionSlug } from 'payload'

import { Button } from '@payloadcms/ui'

import { childCreateUrl } from '@/lib/utilities/childCreateUrl'

export interface NewChildDocument {
  collectionSlug: CollectionSlug
  label: string
  /** Query params for the create page, besides `parent`. */
  params?: Record<string, string>
}

/** A "New …" button that opens a collection's create page under `parentId`. */
export const NewChildDocumentButton = ({
  collectionSlug,
  label,
  params,
  parentId,
}: NewChildDocument & { parentId: number | string }) => (
  <Button
    buttonStyle="secondary"
    el="link"
    icon="plus"
    iconPosition="left"
    margin={false}
    size="small"
    to={childCreateUrl(collectionSlug, parentId, params)}
  >
    {label}
  </Button>
)
