'use client'

import type { UIFieldClientComponent } from 'payload'

import { useDocumentInfo, useLocale, useTranslation } from '@payloadcms/ui'
import * as qs from 'qs-esm'
import { useMemo } from 'react'
import useSWR from 'swr'

import { AREA_LEVELS, canParent } from '@/collections/Regions/regionLevels'
import { fieldId } from '@/components/admin/helpers/fieldId'
import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import { payloadFetcher, type PayloadList } from '@/components/admin/helpers/payloadApi'
import { useDrawerLink } from '@/components/admin/helpers/useDrawerLink'
import { NewChildDocumentButton } from '@/components/admin/NewChildDocumentButton'
import { TreeTable } from '@/components/admin/TreeTable'
import { regionLevelLabel } from '@/lib/atlasSidebar/sidebarModel'
import { relationId } from '@/lib/utilities/relationId'
import type { Region } from '@/payload-types'

import styles from './RegionAreas.module.css'
import { regionAreasQuery } from './regionAreasQuery'

/**
 * The Regions & Cities tab: every region and city beneath this one, as a tree.
 *
 * Read from the browser rather than on the server, so a save or a delete in the
 * drawer redraws the tree without reloading the form around it.
 */
const RegionAreas: UIFieldClientComponent = ({ field, path }) => {
  const { id, savedDocumentData } = useDocumentInfo()
  // ⚠ The stored level, not the form's: a child created here names this id as
  // its `parent`, which that field's `filterOptions` admits only against the
  // level the row holds — never against an unsaved change to it.
  const level = savedDocumentData?.level
  const { code: locale } = useLocale()
  const { t } = useTranslation()
  const { data, error, mutate } = useSWR(
    id && locale
      ? `/api/regions${qs.stringify({ ...regionAreasQuery(id), locale }, { addQueryPrefix: true })}`
      : null,
    payloadFetcher<PayloadList<Pick<Region, 'id' | 'level' | 'name' | 'parent'>>>,
    { revalidateOnFocus: false },
  )
  const { Drawer, Trigger } = useDrawerLink('regions')

  const rows = useMemo(
    () =>
      data?.docs?.map((area) => ({
        id: area.id,
        level: area.level,
        parentId: relationId(area.parent),
        title: area.name ?? `Region ${area.id}`,
      })),
    [data],
  )
  const reread = () => void mutate()

  const actions = id && (
    <div className={styles.actions}>
      {AREA_LEVELS.filter((child) => canParent(level, child)).map((child) => (
        <NewChildDocumentButton
          collectionSlug="regions"
          key={child}
          label={`New ${regionLevelLabel(child)}`}
          params={{ childLevel: child }}
          parentId={id}
        />
      ))}
    </div>
  )
  const status = error instanceof Error ? error.message : t('general:loading')

  return (
    <div className="field-type" id={fieldId(path)} style={mergeFieldStyles(field.admin)}>
      {rows?.length ? (
        <TreeTable
          actions={actions}
          columns={[
            {
              accessor: 'name',
              heading: 'Name',
              cell: (row) => <Trigger id={row.id}>{row.title}</Trigger>,
            },
            { accessor: 'level', heading: 'Type', cell: (row) => regionLevelLabel(row.level) },
          ]}
          rows={rows}
        />
      ) : (
        <>
          {actions}
          <p className={styles.status}>{rows ? 'No regions or cities here yet.' : status}</p>
        </>
      )}
      <Drawer onDelete={reread} onSave={reread} />
    </div>
  )
}

export default RegionAreas
