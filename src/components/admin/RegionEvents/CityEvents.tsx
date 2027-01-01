'use client'

import type { JoinFieldClient, PaginatedDocs, Where } from 'payload'

import { Button, useAuth, useDocumentDrawer, useLocale, useTranslation } from '@payloadcms/ui'
import * as qs from 'qs-esm'
import { useMemo, useState } from 'react'
import useSWR from 'swr'

import { fieldId } from '@/components/admin/helpers/fieldId'
import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import { payloadFetcher, type PayloadList } from '@/components/admin/helpers/payloadApi'
import { useDrawerLink } from '@/components/admin/helpers/useDrawerLink'
import { NewChildDocumentButton } from '@/components/admin/NewChildDocumentButton'
import { SubtreeTable } from '@/components/admin/TreeTable/SubtreeTable'
import { relationId } from '@/lib/utilities/relationId'
import type { Region } from '@/payload-types'

import { ImportClassesLabel } from '../EventImport/ImportClassesLabel'

/** No City / Venue column: the tree says which venue a class is at. */
const COLUMNS = ['label', 'publicStatus', 'verificationStage']

const venueRowId = (id: number) => `venue-${id}`

/** A city's Events tab: each venue with its classes under it, then the classes at no venue. */
export function CityEvents({
  cityId,
  field,
  path,
}: {
  cityId: number
  field: JoinFieldClient
  path: string
}) {
  const { code: locale } = useLocale()
  const { permissions } = useAuth()
  const { t } = useTranslation()
  const [where, setWhere] = useState(() => classesIn(cityId))
  const { Drawer: VenueDrawer, Trigger: VenueTrigger } = useDrawerLink('regions')
  const [NewClassDrawer, , { closeDrawer, openDrawer }] = useDocumentDrawer({
    collectionSlug: 'events',
  })

  const query = {
    depth: 0,
    locale,
    pagination: false,
    select: { label: true },
    sort: 'label',
    where: { and: [{ parent: { equals: cityId } }, { level: { equals: 'venue' } }] },
  }
  const {
    data: venues,
    error,
    mutate,
  } = useSWR(
    `/api/regions${qs.stringify(query, { addQueryPrefix: true })}`,
    payloadFetcher<PayloadList<Pick<Region, 'id' | 'label'>>>,
    { revalidateOnFocus: false },
  )
  const groups = useMemo(
    () =>
      venues?.docs?.map(({ id, label }) => {
        const title = label ?? `Venue ${id}`
        return {
          cell: <VenueTrigger id={id}>{title}</VenueTrigger>,
          id: venueRowId(id),
          title,
        }
      }),
    [VenueTrigger, venues],
  )

  const rereadAll = () => {
    void mutate()
    // A new object is what makes the table read again.
    setWhere(classesIn(cityId))
  }

  return (
    <div className="field-type" id={fieldId(path)} style={mergeFieldStyles(field.admin)}>
      <h4 style={{ margin: '0 0 calc(var(--base) / 2)' }}>
        <ImportClassesLabel field={field} path={path} />
      </h4>
      {/* Not before the venues: its classes would be drawn at no venue. */}
      {groups && (
        <SubtreeTable
          buttons={
            <>
              {permissions?.collections?.events?.create && (
                <Button
                  buttonStyle="secondary"
                  icon="plus"
                  iconPosition="left"
                  margin={false}
                  onClick={openDrawer}
                  size="small"
                >
                  New Class
                </Button>
              )}
              <NewChildDocumentButton
                collectionSlug="regions"
                label="New Venue"
                params={{ level: 'venue' }}
                parentId={cityId}
              />
            </>
          }
          collectionSlug="events"
          defaultColumns={COLUMNS}
          emptyLabel="No classes or venues here yet."
          groups={groups}
          parentOf={parentOf}
          path={path}
          where={where}
        />
      )}
      {(error || !groups) && <p>{error?.message ?? t('general:loading')}</p>}
      <VenueDrawer onDelete={rereadAll} onSave={rereadAll} />
      <NewClassDrawer
        initialData={{ region: cityId }}
        onSave={() => {
          closeDrawer()
          rereadAll()
        }}
      />
    </div>
  )
}

/** The classes at a city, and at the venues under it. */
function classesIn(cityId: number): Where {
  return { or: [{ region: { equals: cityId } }, { 'region.parent': { equals: cityId } }] }
}

/** A class at the city itself names the city, which is no row, so it sits at the top level. */
const parentOf = (doc: PaginatedDocs['docs'][number]): null | string => {
  const region = relationId(doc.region)
  return region === null ? null : venueRowId(region)
}
