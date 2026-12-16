'use client'

import type { UIFieldClientComponent } from 'payload'
import type { MouseEvent } from 'react'

import { useConfig, useDocumentInfo, useLocale, useTranslation } from '@payloadcms/ui'
import { formatAdminURL } from 'payload/shared'
import * as qs from 'qs-esm'
import { useMemo } from 'react'
import useSWR from 'swr'

import { fieldId } from '@/components/admin/helpers/fieldId'
import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import { payloadFetcher, type PayloadList } from '@/components/admin/helpers/payloadApi'
import { TreeTable } from '@/components/admin/helpers/TreeTable'
import { useDrawerLink } from '@/components/admin/helpers/useDrawerLink'
import { regionLevelLabel } from '@/lib/atlasSidebar/sidebarModel'
import { relationId } from '@/lib/utilities/relationId'
import type { Region } from '@/payload-types'

import styles from './RegionAreas.module.css'
import { regionAreasQuery } from './regionAreasQuery'

type Area = Pick<Region, 'id' | 'level' | 'name' | 'parent'>

const areasUrl = (regionId: number | string, locale: string): string => {
  const { sort, ...query } = regionAreasQuery(regionId)
  // REST reads several sort fields as one comma-separated value.
  return `/api/regions${qs.stringify({ ...query, locale, sort: sort.join(',') }, { addQueryPrefix: true })}`
}

/**
 * The Regions & Cities tab: every region and city beneath this one, as a tree.
 *
 * Read from the browser rather than on the server, so a save or a delete in the
 * drawer redraws the tree without reloading the form around it.
 */
const RegionAreas: UIFieldClientComponent = ({ field, path }) => {
  const { id } = useDocumentInfo()
  const { code } = useLocale()
  const { t } = useTranslation()
  const { config } = useConfig()
  const { data, error, mutate } = useSWR(
    id && code ? areasUrl(id, code) : null,
    payloadFetcher<PayloadList<Area>>,
    { revalidateOnFocus: false },
  )
  const { Drawer, open } = useDrawerLink('regions')

  const areas = data?.docs
  const rows = useMemo(
    () =>
      areas?.map((area) => ({
        id: area.id,
        parentId: relationId(area.parent),
        title: area.name ?? `Region ${area.id}`,
      })),
    [areas],
  )
  const reread = () => void mutate()

  const openInDrawer = (event: MouseEvent, areaId: number) => {
    // A modified click opens the region's own page, as on any link.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    open(areaId)
  }

  return (
    <div className="field-type" id={fieldId(path)} style={mergeFieldStyles(field.admin)}>
      {areas && rows ? (
        <TreeTable
          columns={[
            {
              accessor: 'name',
              heading: 'Name',
              cells: rows.map((row) => (
                <a
                  className={styles.name}
                  href={formatAdminURL({
                    adminRoute: config.routes.admin,
                    path: `/collections/regions/${row.id}`,
                  })}
                  key={row.id}
                  onClick={(event) => openInDrawer(event, row.id)}
                >
                  {row.title}
                </a>
              )),
            },
            {
              accessor: 'level',
              heading: 'Type',
              cells: areas.map((area) => regionLevelLabel(area.level)),
            },
          ]}
          rows={rows}
        />
      ) : (
        <p className={styles.status}>
          {error instanceof Error ? error.message : t('general:loading')}
        </p>
      )}
      {areas?.length === 0 && <p>No regions or cities here yet.</p>}
      <Drawer onDelete={reread} onSave={reread} />
    </div>
  )
}

export default RegionAreas
