'use client'

import type { UIFieldClientComponent } from 'payload'

import { useDocumentInfo } from '@payloadcms/ui'

import { type NewChildDocument, NewChildDocumentButton } from './NewChildDocumentButton'

/**
 * `NewChildDocumentButton` as a `ui` field, placed before the join it adds to
 * and configured by its own `admin.custom`.
 *
 * It replaces the "Add New" of a join whose `on` is not `parent`, since that
 * button seeds the `on` field.
 */
const NewChildDocumentButtonField: UIFieldClientComponent = ({ field }) => {
  const { id } = useDocumentInfo()
  if (!id) return null

  return (
    // Out of flow, so the table sits flush at the top of the tab. ⚠ Keep the
    // z-index: `.relationship-table` is `position: relative` and later in the
    // DOM, so its full-width header otherwise paints over the button and
    // swallows the click.
    <div style={{ position: 'absolute', zIndex: 1 }}>
      <NewChildDocumentButton {...(field.admin?.custom as NewChildDocument)} parentId={id} />
    </div>
  )
}

export default NewChildDocumentButtonField
