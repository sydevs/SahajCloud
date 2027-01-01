'use client'

import type { CollectionSlug, PaginatedDocs, UIFieldClientComponent } from 'payload'

import { useConfig, useDocumentInfo, useTranslation } from '@payloadcms/ui'
import { useCallback, useMemo } from 'react'

import { fieldId } from '@/components/admin/helpers/fieldId'
import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import { NewChildDocumentButton } from '@/components/admin/NewChildDocumentButton'
import { relationId } from '@/lib/utilities/relationId'

import { subtreeWhere, type TreeListConfig, type TreeTableTab } from './config'
import { SubtreeTable } from './SubtreeTable'

/** Every descendant of this document as a tree, configured by a {@link TreeTableTab}. */
const TreeTableField: UIFieldClientComponent = ({ field, path }) => {
  const tab = field.admin?.custom as TreeTableTab
  const info = useDocumentInfo()
  const collectionSlug = info.collectionSlug as CollectionSlug
  // ⚠ The tab's own `condition` starts with `hideUntilCreated`, so the field
  // never renders on a create form: `id` is always a saved document's.
  const id = info.id!
  const { getEntityConfig } = useConfig()
  const { t } = useTranslation()
  const { parentField } = (getEntityConfig({ collectionSlug }).admin.custom as TreeListConfig).tree

  const parent = useMemo(() => ({ collectionSlug, id, joinPath: path }), [collectionSlug, id, path])
  const where = useMemo(() => subtreeWhere(tab, id), [tab, id])
  const parentOf = useCallback(
    (doc: PaginatedDocs['docs'][number]) => relationId(doc[parentField]),
    [parentField],
  )
  // ⚠ The stored level, not the form's: a new child is checked against its
  // parent's stored level, never an unsaved change to it.
  const level = info.savedDocumentData?.[tab.levelField]

  return (
    <div className="field-type" id={fieldId(path)} style={mergeFieldStyles(field.admin)}>
      <SubtreeTable
        buttons={
          <NewChildDocumentButton
            collectionSlug={collectionSlug}
            label={t('general:createNew')}
            params={tab.createParams[String(level)]}
            parentId={id}
          />
        }
        collectionSlug={collectionSlug}
        emptyLabel={tab.emptyLabel}
        parent={parent}
        parentOf={parentOf}
        sort={tab.sort}
        where={where}
      />
    </div>
  )
}

export default TreeTableField
