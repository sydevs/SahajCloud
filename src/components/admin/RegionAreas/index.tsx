'use client'

import type { UIFieldClientComponent } from 'payload'

import { useDocumentInfo, useFormFields, useLocale, useTranslation } from '@payloadcms/ui'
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
  const { id } = useDocumentInfo()
  const level = useFormFields(([fields]) => fields.level?.value)
  const { code: locale } = useLocale()
  const { t } = useTranslation()
  const { data, error, mutate } = useSWR(
    id && locale
      ? `/api/regions${qs.stringify({ ...regionAreasQuery(id), locale }, { addQueryPrefix: true })}`
      : null,
    payloadFetcher<PayloadList<Pick<Region, 'id' | 'level' | 'name' | 'parent'>>>,
    { revalidateOnFocus: false },
  )
  const { Drawer, open } = useDrawerLink('regions')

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
              // ⚠ A button, not a link: with unsaved edits on the form, Payload
              // answers a click on any link with "Leave without saving".
              cell: (row) => (
                <button className={styles.name} onClick={() => open(row.id)} type="button">
                  {row.title}
                </button>
              ),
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
